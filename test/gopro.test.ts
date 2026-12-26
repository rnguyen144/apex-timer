import test from 'node:test';
import assert from 'node:assert/strict';
import { match, telemetry, type Telemetry } from '../src/core/gopro.ts';
import { mounting, simDrag, simImu, simTown } from '../src/core/sim.ts';

const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, want ${b}`);
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
/** What a camera glued on askew would have recorded from GPS time a to b. */
function film(vAt: (t: number) => number, imu: { t: number; a: readonly number[]; g: readonly number[] }[], a: number, b: number, gps: boolean, utc = 0): Telemetry {
  const m: Telemetry = { dur: b - a, gps: [], acc: [], gyr: [] };
  if (gps) for (let t = a; t < b; t += 1 / 18) m.gps.push({ t: t - a, v: Math.max(0, vAt(t) + rnd() * 0.3), utc: t + utc });
  for (const x of imu) if (x.t >= a && x.t < b) { m.acc.push({ t: x.t - a, x: x.a.map((q) => q + rnd() * 3) }); m.gyr.push({ t: x.t - a, x: [...x.g] }); }
  return m;
}
const town = simTown(400, { hz: 10 }), imu = simImu(town.v, town.h, town.samples[0].t, town.samples[0].t + 400, { R: mounting(200, 25, 15), noise: 0.6 });

test('a video with GPS finds its place, with and without a clock', () => {
  const T0 = town.samples[0].t;
  for (const utc of [1e9, NaN]) { const r = match(film(town.v, [], T0 + 111.37, T0 + 230, true, utc), town.samples, 1e9)!; assert.equal(r.by, 'gps'); near(r.at, T0 + 111.37, 0.05); }
  // begins before the recording does
  const r = match(film(town.v, [], T0 - 40.2, T0 + 90, true, NaN), town.samples, 1e9)!; near(r.at, T0 - 40.2, 0.06);
});
test('a camera without GPS (HERO12) is lined up by how the car moves', () => {
  const T0 = town.samples[0].t, r = match(film(town.v, imu, T0 + 60.81, T0 + 260, false), town.samples, 0)!;
  assert.equal(r?.by, 'motion'); near(r.at, T0 + 60.81, 0.12);
});
test('a video of something else is not forced onto a recording', () => {
  const d = simDrag({ power: 180, vmax: 58 }), T0 = town.samples[0].t;
  assert.equal(match(film(d.vAt, [], d.samples[0].t, d.end, true, NaN), town.samples, 0), null);
  const still: Telemetry = { dur: 60, gps: [], acc: [], gyr: [] }; for (let t = 0; t < 60; t += 0.02) { still.acc.push({ t, x: [rnd(), 9.8 + rnd(), rnd()] }); still.gyr.push({ t, x: [rnd() * 0.02, rnd() * 0.02, rnd() * 0.02] }); }
  assert.equal(match(still, town.samples, 0), null); assert.ok(T0 > 0);
});

// a tiny MP4 with one telemetry track, in GoPro's format
const n32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], s4 = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (id: string, ...b: number[][]) => { const f = b.flat(); return [...n32(f.length + 8), ...s4(id), ...f]; };
const klv = (key: string, type: string, size: number, d: number[]) => { const o = [...s4(key), type ? type.charCodeAt(0) : 0, size, ((d.length / size) >> 8) & 255, (d.length / size) & 255, ...d]; while (o.length % 4) o.push(0); return o; };
const nest = (key: string, ...b: number[][]) => klv(key, '', 1, b.flat());
test('telemetry comes out of an MP4', async () => {
  const pay = (v: number) => nest('DEVC', nest('STRM', klv('SCAL', 's', 2, [0, 100]), klv('ACCL', 's', 6, [0, 0, 981 >> 8, 981 & 255, 255, 156])),
    nest('STRM', klv('GPSF', 'L', 4, n32(3)), klv('GPSU', 'U', 16, s4('260102030405.500')), klv('GPSP', 'S', 2, [0, 200]), klv('SCAL', 'l', 4, [1e7, 1e7, 1000, 1000, 100].flatMap(n32)), klv('GPS5', 'l', 20, [350000000, 10, 2000, v * 1000, v * 100].flatMap(n32))));
  const a = pay(12), b = pay(15), data = [...a, ...b], ftyp = box('ftyp', s4('mp41'), n32(0)), z = [0, 0, 0, 0], at = ftyp.length + 8;
  const stbl = box('stbl', box('stsd', z, n32(1), box('gpmd', z, z)), box('stts', z, n32(1), n32(2), n32(1000)), box('stsz', z, n32(0), n32(2), n32(a.length), n32(b.length)), box('stsc', z, n32(1), n32(1), n32(2), n32(1)), box('stco', z, n32(1), n32(at)));
  const file = Uint8Array.from([...ftyp, ...box('mdat', data), ...box('moov', box('mvhd', z, z, z, n32(1000), n32(2000)), box('trak', box('mdia', box('mdhd', z, z, z, n32(1000), n32(2000)), box('minf', stbl))))]);
  const t = (await telemetry(async (p, n) => file.slice(p, p + n), file.length))!;
  assert.equal(t.dur, 2); assert.deepEqual(t.gps.map((x) => [x.t, x.v]), [[0, 12], [1, 15]]); near(t.gps[0].utc, Date.UTC(2026, 0, 2, 3, 4, 5) / 1000 + 0.5, 1e-6);
  assert.deepEqual(t.acc[0].x, [0, 9.81, -1]);
  assert.equal(await telemetry(async (p, n) => Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]).slice(p, p + n), 8), null);
});
