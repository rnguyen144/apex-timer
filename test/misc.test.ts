import test from 'node:test';
import assert from 'node:assert/strict';
import { GpsParser, LineSplitter, newStatus, parseStatus } from '../src/core/stream.ts';
import { simDrag, simLaps, toLine } from '../src/core/sim.ts';
import { airDensity, correctedTime, makeWeather, trapHp } from '../src/core/weather.ts';
import { analyze, STANDARD_TESTS } from '../src/core/drag.ts';
import { retime } from '../src/core/laps.ts';
import { overlayAt, pack, toAss, toCsv, toGpx, toVbo, unpack } from '../src/core/export.ts';
import { lapTime, signed } from '../src/core/units.ts';
import type { DragRec, LapRec } from '../src/core/types.ts';

const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, want ${b}`);
const when = Date.UTC(2026, 11, 24, 18, 5, 9);
const base = { id: 'x', date: when, wallOff: when / 1000 - 1000, carId: 'c', carName: 'Cayman <S>', driver: 'R', note: '', source: 'test', mine: true, weather: null };

test('both firmware formats parse', () => {
  const p = new GpsParser();
  const old = p.parse('GPS,1235012,345678900,3,14,36.5843210,-121.7534560,245.30,12.345,87.12,1.20,1.85,0.120,1.31')!;
  assert.deepEqual([old.lat, old.lon, old.v, old.hacc, old.sacc, old.sats, old.t], [36.584321, -121.753456, 12.345, 1.2, 0.12, 14, 345678.9]);
  assert.ok(Number.isNaN(old.vd));
  const neu = p.parse('G,1,345679000,3,14,36.5843210,-121.7534560,245.30,12.345,87.12,-0.250,1.20,1.85,0.120,1.31,1798135509000')!;
  assert.deepEqual([neu.vd, neu.hacc, neu.sacc, p.utcMs], [-0.25, 1.2, 0.12, 1798135509000]);
  for (const bad of ['', '# x', 'IMU,1,2,3', 'G,1,2', 'GPS,1,345679100,3,14,abc,-121,1,1,1,1,1,1,1', 'G,1,345679100,3,14,136.5,-121,1,1,1,1,1,1,1,1,0'])
    assert.equal(p.parse(bad), null, bad);
});

test('week rollover, repeats and a receiver restart', () => {
  const l = (ms: number) => `GPS,1,${ms},3,14,36,-121,1,1,1,1,1,1,1`, p = new GpsParser();
  const a = p.parse(l(604799900))!.t, b = p.parse(l(0))!.t;
  near(b - a, 0.1, 1e-6, 'rollover');
  assert.equal(p.parse(l(0)), null, 'repeat');
  const q = new GpsParser();
  q.parse(l(200000000));
  assert.equal(q.parse(l(100000000))!.t, 100000);
});

test('chunks split anywhere give the same lines; status lines', () => {
  const s = new LineSplitter(), out: string[] = [];
  for (const c of 'a,1\r\nbb,2\nccc,3\n') s.feed(c, (x) => out.push(x));
  assert.deepEqual(out, ['a,1', 'bb,2', 'ccc,3']);
  const st = newStatus();
  parseStatus('# cfg fw=apex-1.0.0 gps_hz=18 gnss=gps_only gps=ok', st);
  parseStatus('# stat gps_hz=17 loop_max_us=900', st);
  assert.deepEqual([st.fw, st.gpsHz, st.gnss, st.measuredHz], ['apex-1.0.0', 18, 'gps_only', 17]);
  parseStatus('# sky seen=4 used=3 top=G13:41*,G12:38* noise=83 agc=5022 jam=8 ant=2', st);
  assert.deepEqual([st.sky!.seen, st.sky!.used, st.sky!.best], [4, 3, 41]);
  parseStatus('# sky seen=0 used=0 top=', st);
  assert.deepEqual([st.sky!.seen, st.sky!.best, st.messages.length], [0, 0, st.messages.filter((m) => !m.startsWith('# sky')).length]);
});

test('a run survives the wire format', () => {
  const { samples } = simDrag(), p = new GpsParser(), back = samples.map((s) => p.parse(toLine(s))!);
  const q = (s: typeof samples) => analyze(s, STANDARD_TESTS, { rollout: true }).find((r) => r.testId === '0-60')!.time;
  near(q(back), q(samples), 0.003, '0-60');
});

test('weather', () => {
  near(airDensity(15, 0, 1013.25), 1.225, 0.0005, 'standard air');
  near(makeWeather(15, 0, 1013.25, '').daM, 0, 5, 'DA at standard');
  near(makeWeather(35, 40, 1013.25, '').daM / 0.3048, 2700, 300, 'hot day DA, ft');
  assert.ok(airDensity(30, 100, 1000) < airDensity(30, 0, 1000));
  assert.ok(correctedTime(12, makeWeather(35, 40, 950, '')) < 12);
  near(trapHp(3200 * 0.45359237, 110 * 0.44704), 332, 1, 'hp');
});

test('time formats', () => {
  assert.equal(lapTime(83.4567), '1:23.457');
  assert.equal(lapTime(59.9996), '1:00.000');
  assert.equal(lapTime(5.1), '0:05.100');
  assert.equal(lapTime(NaN), '--:--.---');
  assert.equal(lapTime(65.4, 0), '1:05');
  assert.equal(signed(-0.126), '-0.13');
});

test('save and load, and every export', () => {
  const d = simDrag();
  const drag: DragRec = { ...base, kind: 'drag', brake: false, standing: true, tests: STANDARD_TESTS, results: analyze(d.samples, STANDARD_TESTS, { rollout: true }), samples: d.samples };
  const b = unpack(pack(drag)) as DragRec;
  near(analyze(b.samples, STANDARD_TESTS, { rollout: true })[0].time, drag.results[0].time, 0.002, 'same after saving');
  assert.equal(b.carName, 'Cayman <S>');
  for (const bad of ['{}', '{"apex":1,"kind":"drag","results":[],"samples":{"t":[1]}}', 'nope']) assert.throws(() => unpack(bad));

  const L = simLaps();
  const lap: LapRec = { ...base, wallOff: when / 1000 - 5000, kind: 'lap', track: L.track, laps: retime(L.samples, L.track).laps, samples: L.samples };
  const csv = toCsv(lap).trim().split('\n');
  assert.equal(csv.length, L.samples.length + 1);
  assert.ok(csv.every((r) => r.split(',').length === 14));
  const vbo = toVbo(lap);
  assert.ok(vbo.includes('[laptiming]\r\nStart +07'), 'west is positive');
  const row = vbo.split('[data]\r\n')[1].split('\r\n')[0].split(' ');
  assert.equal(row.length, 7);
  assert.deepEqual([row[0], row[1]], ['016', '180509.000']);
  near(Number(row[2]) / 60, L.samples[0].lat, 1e-6, 'lat');
  near(-Number(row[3]) / 60, L.samples[0].lon, 1e-6, 'lon');
  assert.match(toGpx(drag), /Cayman &lt;S&gt;/);
  const ass = toAss(drag, 'imperial', 1000, 10);
  assert.equal(ass.split('\nDialogue').length - 1, 300);
  assert.ok(ass.split('\n').filter((x) => x.startsWith('Style:')).every((x) => x.split(',').length === 23), 'ASS style columns');
  const o = overlayAt(drag, d.truth.t0 + 5, 'imperial');
  assert.ok(Number(o.speed) > 60);
  assert.match(o.line, /mph|mile/);
  assert.ok(o.gLon > 0.2);
  assert.match(overlayAt(lap, lap.laps[1].t0 + 5, 'metric').line, /Lap 2 +Last/);
});
test('engine data survives saving, with its holes, and lands in the CSV', () => {
  const s = simDrag({ power: 180, vmax: 40 }).samples, drag = { ...base, kind: 'drag', brake: false, standing: true, tests: STANDARD_TESTS, results: [], samples: s } as unknown as DragRec, t0 = s[0].t, rec = { ...drag, ch: { rpm: { label: 'Engine speed', unit: 'rpm', digits: 0, t: [t0, t0 + 1, t0 + 1.01, t0 + 60], v: [900, 3000, NaN, 5000] } } } as DragRec, back = unpack(pack(rec));
  assert.deepEqual(back.ch, rec.ch);
  const csv = toCsv(back).split('\n'); assert.match(csv[0], /"Engine speed \(rpm\)"$/); assert.match(csv[1], /,900\.0$/);
  assert.equal(unpack(pack(drag)).ch, undefined);           // older recordings have none
});
