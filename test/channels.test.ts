import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenOf, channelsOf, dynoPulls, findGears, gearOf, range } from '../src/core/channels.ts';
import { pageOf, stretch } from '../src/core/plot.ts';
import { CarData, type Channels } from '../src/core/cardata.ts';
import { chosen, plan, pollText, sum } from '../src/core/obd.ts';
import { SimObd } from '../src/core/simcar.ts';
import { simDrag, simTown } from '../src/core/sim.ts';

const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, want ${b}`);
/** Drive the virtual car along a known speed curve and record its values. */
function drive(v: (t: number) => number, a: number, b: number): Channels {
  const d = new CarData(), o = new SimObd(), defs = chosen({}), p = plan(defs), text = pollText(p);
  d.keep(a - 9); d.setDefs(defs, p); o.command(`P${sum(text)};${text}`);
  for (let t = a; t < b; t += 0.05) for (const l of o.tick(t, v(t), (v(t + 0.1) - v(t - 0.1)) / 0.2)) if (l[0] === 'O') d.line(l, (us) => us / 1e6);
  return d.slice(a, b)!;
}
const car = { weightKg: 1500 };

test('power from the simulated run is the power it was made with', () => {
  const r = simDrag({ power: 180, noiseV: 0.03, vmax: 50 }), ch = channelsOf(r.samples, undefined, car), p = ch.find((c) => c.id === 'power')!;
  // the simulation has no air drag, so the app's drag and rolling part comes on top
  const i = p.t.findIndex((t) => r.vAt(t) > 35), v = r.vAt(p.t[i]);
  near(p.v[i], 1500 * 180 + 0.5 * 1.2 * 0.68 * v ** 3 + 0.013 * 1500 * 9.81 * v, 14000);
});

test('gears are found from a drive, and named', () => {
  const r = simDrag({ power: 180, vmax: 58, noiseV: 0.03 }), c = drive(r.vAt, r.samples[0].t, r.end), g = findGears(c.rpm, r.samples)!;
  assert.ok(g && g.length >= 4, String(g)); near(g[0], 7.55, 0.15); near(g[1], 5, 0.1); near(g[2], 3.62, 0.08);
  assert.equal(gearOf(5 * 60 * 20, 20, g), 2); assert.equal(gearOf(800, 20, g), 0);
  const town = simTown(200, { hz: 10 }), ct = drive(town.v, 2000, 2200), gt = findGears(ct.rpm, town.samples);
  if (gt) { near(gt[0], 7.55, 0.2); near(gt[1], 5, 0.15); }
  // cruising in high gears must not be called 1st, 2nd, 3rd
  assert.equal(findGears({ t: [0, 99], v: [3000, 3000] }, r.samples.map((s) => ({ ...s, v: 30 }))), null);
});

test('dyno pulls: right gear, plausible peak', () => {
  const r = simDrag({ power: 180, vmax: 58, noiseV: 0.03 }), c = drive(r.vAt, r.samples[0].t, r.end), g = findGears(c.rpm, r.samples)!, p = dynoPulls(r.samples, c, { ...car, gears: g });
  assert.ok(p.length >= 1, 'found ' + p.length); assert.ok(p.every((x) => x.gear >= 1 && x.t1 > x.t0)); near(p[0].peakP / 1000, 290, 60);
  near(p[0].torque[3] * (p[0].rpm[3] / 60) * 2 * Math.PI, p[0].power[3], 1);
  assert.deepEqual(dynoPulls(r.samples, undefined, car), []);
});

test('derived channels', () => {
  const r = simDrag({ power: 180 }), c = drive(r.vAt, r.samples[0].t, r.end), ids = channelsOf(r.samples, c, { ...car, gears: [7.55, 5, 3.62] }).map((x) => x.id);
  for (const id of ['speed', 'glon', 'power', 'rpm', 'gear', 'torque', 'afr', 'economy', 'coolant']) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length);
  // boost only for cars that have it
  assert.ok(!ids.includes('boost'));
  const blown = { ...c, map: { ...c.map, v: c.map.v.map((x) => x * 1.6) } }, b = channelsOf(r.samples, blown, car).find((x) => x.id === 'boost')!; assert.ok(Math.max(...b.v) > 50);
});

test('range of a part', () => {
  const c = { t: [0, 1, 2, 3], v: [0, 10, NaN, 4] };
  assert.deepEqual(range(c, 0, 1), { min: 0, max: 10, mean: 5 });
  near(range(c, 0.5, 1)!.min, 5, 1e-9); assert.equal(range({ t: [], v: [] }, 0, 1), null); assert.equal(range(c, 10, 11), null);
});

test('charts to begin with: always something from the car when there is anything', () => {
  const c = (id: string, car?: boolean) => ({ id, label: id, unit: '', digits: 0, group: '', t: [0], v: [0], car }), gps = ['speed', 'glon', 'glat', 'power', 'alt'].map((x) => c(x));
  assert.deepEqual(chosenOf('replay', [...gps, c('rpm', true), c('throttle', true), c('x', true)]), ['speed', 'rpm', 'throttle']);
  assert.deepEqual(chosenOf('replay', [...gps, c('a', true), c('b', true), c('c', true), c('d', true)]), ['speed', 'glon', 'glat', 'power', 'a', 'b', 'c']);
  assert.deepEqual(chosenOf('replay', gps), ['speed', 'glon', 'glat', 'power']);
  assert.deepEqual(chosenOf('replay', [...gps, c('a', true)], ['a', 'gone']), ['a']);
});

test('replay charts turn over like pages', () => {
  assert.deepEqual(pageOf(7, 40, 0), [0, 40]); assert.deepEqual(pageOf(7, 10, 15), [0, 10]);
  assert.deepEqual(pageOf(14.9, 40, 15), [0, 15]); assert.deepEqual(pageOf(15, 40, 15), [15, 30]);
  assert.deepEqual(pageOf(40, 40, 15), [30, 45]); assert.deepEqual(pageOf(30, 30, 15), [15, 30]);
});

test('several signals in one graph: each from its own lowest to highest, and back', () => {
  const s = stretch([1000, NaN, 7000], 1000, 7000); assert.deepEqual(s.y, [0, NaN, 1]); assert.equal(s.back(0.5), 4000);
  const f = stretch([90, NaN], 90, 90); assert.deepEqual(f.y, [0.5, NaN]); assert.equal(f.back(0.5), 90);
});
