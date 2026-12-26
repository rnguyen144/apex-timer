import test from 'node:test';
import assert from 'node:assert/strict';
import { StillFilter } from '../src/core/still.ts';
import { Trail } from '../src/core/trail.ts';
import { distM, fromLocal } from '../src/core/geo.ts';
import type { LatLon, Sample } from '../src/core/types.ts';

const LA0 = 34.42, LO0 = -119.86, HZ = 18;
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const at = (t: number, e: number, n: number, v: number, o: Partial<Sample> = {}): Sample => {
  const [lat, lon] = fromLocal(e, n, LA0, LO0);
  return { t, lat, lon, alt: 10, v, hdg: 0, vd: 0, hacc: 0.3, sacc: 0.2, sats: 12, fix: 3, ...o };
};
/** A parked receiver beside a building: the position slowly wanders some 9 m (30 ft) either way, and it claims 0.3 m. */
const parked = (t0: number, secs: number): Sample[] => Array.from({ length: secs * HZ }, (_, i) => {
  const t = i / HZ;
  return at(t0 + t, 9 * Math.sin(t / 40) + gauss() * 0.1, 5 * Math.sin(t / 27), Math.abs(gauss()) * 0.12 + 0.2, { hdg: rnd() * 360 });
});
const run = (s: Sample[], f = new StillFilter(), tr = new Trail()) => { const seen: LatLon[] = []; for (const x of s) { f.feed(x); if (f.at) { tr.add(f.at, f.still ? 0 : x.v); seen.push(f.at); } } return { f, tr, seen }; };

test('a parked car stays put on the map, and the real error shows', () => {
  const s = parked(1000, 1200), { f, tr, seen } = run(s), held = seen.slice(3 * HZ);
  const raw = Math.max(...s.map((x) => distM([s[0].lat, s[0].lon], [x.lat, x.lon])));
  assert.ok(raw > 9, `the raw position has to wander for this to mean anything: ${raw}`);
  assert.equal(Math.max(...held.map((p) => distM(held[0], p))), 0);
  assert.ok(f.still && f.wander > 1.5, `wander ${f.wander}`);
  assert.ok(tr.tail.pts.length <= 3 && !tr.chunks.length, `${tr.tail.pts.length} trail points from 20 parked minutes`);
});

test('driving off is followed within a second, stopping holds again', () => {
  const f = new StillFilter(), tr = new Trail();
  run(parked(1000, 60), f, tr);
  const from = f.at!;
  let t = 1060, n = 0;
  const go: Sample[] = [];
  for (let i = 0; i < 20 * HZ; i++) { t += 1 / HZ; const v = Math.min(20, (i / HZ) * 4); n += v / HZ; go.push(at(t, 0, n, v)); }
  run(go.slice(0, Math.round(1.2 * HZ)), f, tr);
  assert.ok(!f.still, 'moving after 1.2 s');
  const r = run(go.slice(Math.round(1.2 * HZ)), f, tr);
  assert.ok(distM(r.f.at!, [go.at(-1)!.lat, go.at(-1)!.lon]) < 0.5, 'back on the GPS place after 20 s of driving');
  // on the way there it never jumps: every step is what the speed says, plus a pull too small to notice
  for (let i = 1; i < r.seen.length; i++) { const v = go[Math.round(1.2 * HZ) + i].v; assert.ok(distM(r.seen[i - 1], r.seen[i]) < (v * 1.35 + 0.3) / HZ, `step ${i}`); }
  assert.ok(distM(from, f.at!) > 200);
  run(Array.from({ length: 5 * HZ }, (_, i) => at(t + (i + 1) / HZ, 0, n + gauss(), 0.1)), f, tr);
  assert.ok(f.still);
});

test('walking shows within a couple of feet, though the GPS wanders and its speed is noisy', () => {
  // error sizes measured on the board by a window: speed 0.1 m/s lasting 0.6 s, place 2 m lasting a minute
  const far: number[] = [], back: number[] = [], raw: number[] = []; let stirred = 0;
  for (let k = 0; k < 40; k++) for (const sensor of [true, false]) {
    seed = 1000 + k * 77;
    const f = new StillFilter(), x = [0, 0], off = [0, 0], e = [0, 0], a = Math.exp(-0.1 / 0.6), b = Math.exp(-0.1 / 60);
    let from: LatLon | null = null, first = NaN, r0: LatLon | null = null;
    for (let i = 0; i < 900; i++) {
      const t = i / 10, walks = t >= 50, tv = walks ? [[0, 1.3], [1.3, 0], [0, -1.3], [-1.3, 0]][Math.floor((t - 50) / 10)] : [0, 0];
      for (const j of [0, 1]) { x[j] += tv[j] / 10; e[j] = e[j] * a + gauss() * 0.1 * Math.sqrt(1 - a * a); off[j] = off[j] * b + gauss() * 2 * Math.sqrt(1 - b * b); }
      const ve = tv[0] + e[0], vn = tv[1] + e[1], s = at(5000 + t, x[0] + off[0], x[1] + off[1], Math.hypot(ve, vn), { ve, vn, sacc: 0.18 });
      const was = f.at; f.feed(s, sensor && !walks, sensor && walks);
      if (!walks && sensor && i > 20) assert.equal(distM(was!, f.at!), 0, 'held while standing');
      if (!walks && t > 5 && !f.still) { stirred++; }
      if (walks) { from ??= was; r0 ??= [s.lat, s.lon]; if (sensor && Number.isNaN(first) && distM(from!, f.at!) > 0.05) first = x[1]; }
      if (i === 899 && sensor) { back.push(distM(from!, f.at!)); raw.push(distM(r0!, [s.lat, s.lon])); }
    }
    if (sensor) far.push(first);
  }
  const med = (q: number[]) => q.sort((p, y) => p - y)[q.length >> 1];
  console.log(`   first shown after ${med(far).toFixed(2)} m, at worst ${Math.max(...far).toFixed(2)} m; a 52 m round trip ends ${med(back).toFixed(1)} m from its start (GPS place alone ${med(raw).toFixed(1)} m)`);
  assert.ok(Math.max(...far) < 1); assert.ok(med(back) < med(raw)); assert.ok(stirred / (80 * 450) < 0.03, `${stirred}`);
});

test('a held place that turns out wrong is given up', () => {
  const f = new StillFilter();
  run(Array.from({ length: 10 * HZ }, (_, i) => at(100 + i / HZ, 0, 0, 0.1)), f);
  run(Array.from({ length: 10 * HZ }, (_, i) => at(110 + i / HZ, 80, 0, 0.1)), f);
  const [lat, lon] = fromLocal(80, 0, LA0, LO0);
  assert.ok(distM(f.at!, [lat, lon]) < 1);
});

test('no fix gives no position, and a long gap starts over', () => {
  const f = new StillFilter();
  f.feed(at(1, 0, 0, 0, { fix: 0 }));
  assert.equal(f.at, null);
  run(Array.from({ length: 5 * HZ }, (_, i) => at(10 + i / HZ, 0, 0, 0.1)), f);
  f.feed(at(100, 10, 0, 0.1));
  const [lat, lon] = fromLocal(10, 0, LA0, LO0);
  assert.ok(!f.still && distM(f.at!, [lat, lon]) < 0.01);
});

test('the trail stays small, joined and unchanged where finished', () => {
  const tr = new Trail();
  let n = 0;
  for (let i = 0; i < 40; i++) { n += 1; tr.add(fromLocal(0, n * 2, LA0, LO0), 10); }
  tr.gap();
  for (let i = 0; i < 3600 * HZ; i++) { n += 30 / HZ; tr.add(fromLocal(500 * Math.sin(n / 300), n, LA0, LO0), 30); }     // an hour at 67 mph
  const total = tr.chunks.reduce((a, c) => a + c.pts.length, tr.tail.pts.length);
  assert.ok(total <= 3750, `${total} points`);
  for (let i = 1; i < tr.chunks.length; i++) assert.deepEqual(tr.chunks[i].pts[0], tr.chunks[i - 1].pts.at(-1));
  const c = tr.chunks.at(-1)!, len = c.pts.length;
  for (let i = 0; i < 50; i++) { n += 10; tr.add(fromLocal(0, n, LA0, LO0), 30); }
  assert.ok(tr.chunks.includes(c) && c.pts.length === len);
});
