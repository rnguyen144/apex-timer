import test from 'node:test';
import assert from 'node:assert/strict';
import { autoSectors, bestLap, compareLaps, LapTimer, lapSamples, nearestTrack, RefLap, retime, rollingBest, theoreticalBest, type LapEvent } from '../src/core/laps.ts';
import { simLaps } from '../src/core/sim.ts';
import { crossGate, distM, fromLocal, makeGate, toLocal, worldPx, fromWorldPx } from '../src/core/geo.ts';

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, true ${b}, off ${(a - b).toFixed(4)}`);

test('geometry round trips; gates only count in the right direction', () => {
  const [la, lo] = fromLocal(120, -340, 36.58, -121.75), [e, n] = toLocal(la, lo, 36.58, -121.75);
  near(e, 120, 1e-3, 'e'); near(n, -340, 1e-3, 'n');
  const [x, y] = worldPx(36.58, -121.75, 17), [a, b] = fromWorldPx(x, y, 17); near(a, 36.58, 1e-9, 'lat'); near(b, -121.75, 1e-9, 'lon');
  near(distM([36, -121], [37, -121]), 110976, 60, 'one degree of latitude');
  for (const dir of [0, 45, 90, 137, 180, 270, 333]) {
    const g = makeGate(36.58, -121.75, dir, 20), r = (dir * Math.PI) / 180;
    const pt = (f: number, side = 0) => fromLocal(f * Math.sin(r) + side * Math.cos(r), f * Math.cos(r) - side * Math.sin(r), 36.58, -121.75);
    near(crossGate(pt(-3), pt(1), g)!, 0.75, 1e-3, `fraction ${dir}`);
    assert.equal(crossGate(pt(1), pt(-3), g), null, 'backwards');
    assert.equal(crossGate(pt(-3, 14), pt(1, 14), g), null, 'beside the line');
    assert.notEqual(crossGate(pt(-3, 9), pt(1, 9), g), null, 'near its end');
  }
});

test('lap times match the simulation', () => {
  for (const [noisePos, tol] of [[0, 0.004], [0.3, 0.06]] as const) {
    let worst = 0;
    for (let k = 0; k < 6; k++) {
      const { samples, track, cross } = simLaps({ noisePos, noiseV: noisePos ? 0.04 : 0, seed: k + 1, phase: k / 6 });
      const lt = new LapTimer(track); samples.forEach((s) => lt.feed(s));
      assert.equal(lt.laps.length, 3);
      lt.laps.forEach((l, i) => { worst = Math.max(worst, Math.abs(l.time - (cross[i + 1] - cross[i]))); near(l.time, cross[i + 1] - cross[i], tol, `lap ${i + 1}`); near(l.sectors.reduce((a, b) => a + b, 0), l.time, 1e-6, 'sectors add up'); assert.equal(l.sectors.length, 3); assert.ok(l.valid); });
      assert.equal(lt.best!.n, 2);
    }
    console.log(`   position noise ${noisePos} m: worst lap error ${(worst * 1000).toFixed(1)} ms`);
  }
});

test('live delta and prediction', () => {
  const { samples, track, cross } = simLaps({ pace: [1, 0.95, 1.02] });
  const lt = new LapTimer(track), T = cross.slice(1).map((c, i) => c - cross[i]);
  let last = NaN, mid = NaN;
  for (const s of samples) { lt.feed(s); if (s.t > cross[1] + 1 && s.t < cross[2] - 0.1) last = lt.predicted; if (Math.abs(s.t - (cross[1] + T[1] / 2)) < 0.03) mid = lt.predicted; }
  near(last, T[1], 0.05, 'prediction at the end of the lap');
  near(mid, T[0] + (T[1] - T[0]) / 2, 0.15, 'half the loss by half way');
});

test('compare, theoretical best, rolling best, retime, auto sectors', () => {
  const { samples, track, cross } = simLaps({ pace: [0.96, 1, 0.98] });
  const lt = retime(samples, track), [a, b] = lt.laps, seg = (l: typeof a) => ({ s: lapSamples(samples, l.t0, l.t1), t0: l.t0, t1: l.t1 });
  const c = compareLaps(seg(b), seg(a));
  near(c.delta[c.delta.length - 1], a.time - b.time, 0.03, 'final delta'); near(c.delta[0], 0, 0.02, 'first delta');
  assert.ok(c.d.every((d, i) => !i || d > c.d[i - 1]));
  near(theoreticalBest(lt.laps)!.time, b.time, 0.02, 'theoretical');
  assert.ok(rollingBest(lt.laps, true)! <= b.time + 1e-9);
  const t4 = { ...track, sectors: autoSectors(seg(b).s, 4) }, again = retime(samples, t4);
  assert.equal(again.laps[1].sectors.length, 4); near(again.laps[1].time, cross[2] - cross[1], 0.004, 'same lap time');
  assert.equal(nearestTrack([track], [samples[0].lat, samples[0].lon])!.id, 'demo'); assert.equal(nearestTrack([track], [40, -100]), null);
});

test('point to point, fixed reference, dropouts', () => {
  const { samples, track } = simLaps();
  const p2p = { ...track, closed: false, finish: track.sectors[1], sectors: [track.sectors[0]] };
  const lt = retime(samples, p2p);
  assert.equal(lt.laps.length, 3); assert.equal(lt.laps[0].sectors.length, 2);
  const circ = retime(samples, track);
  near(lt.laps[1].time, circ.laps[1].sectors[0] + circ.laps[1].sectors[1], 0.005, 'p2p time');
  const ev: LapEvent[] = [], fixed = new LapTimer(track, (e) => ev.push(e)), l = circ.laps[0];
  fixed.setRef(new RefLap(lapSamples(samples, l.t0, l.t1), l.t0, l.t1));
  samples.forEach((s) => fixed.feed(s));
  near(fixed.ref!.time, l.time, 1e-9, 'chosen reference kept');
  assert.deepEqual(ev.filter((e) => e.type === 'lap').map((e) => e.best), [true, true, false]);
  const hole = samples.filter((s) => s.t < l.t0 + 10 || s.t > l.t0 + 13), h = retime(hole, track);
  assert.equal(h.laps[0].valid, false); assert.equal(bestLap(h.laps)!.n, 2);
});