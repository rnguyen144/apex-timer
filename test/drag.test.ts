import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, RunDetector, STANDARD_TESTS, type Pull } from '../src/core/drag.ts';
import { simDrag } from '../src/core/sim.ts';
import { FT, MILE, MPH } from '../src/core/units.ts';

const by = (r: ReturnType<typeof analyze>, id: string) => r.find((x) => x.testId === id)!;
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, true ${b}, off ${(a - b).toFixed(4)}`);
const detect = (s: ReturnType<typeof simDrag>['samples']) => { const p: Pull[] = []; const d = new RunDetector((x) => p.push(x)); s.forEach((x) => d.feed(x)); d.finish(); return p; };

test('clean 18 Hz pull matches the physics, at every sampling phase', () => {
  let worst = 0;
  for (let k = 0; k < 10; k++) {
    const { samples, truth } = simDrag({ phase: k / 10 });
    const r = analyze(samples, STANDARD_TESTS, { rollout: false });
    for (const [id, tr] of [['0-60', truth.timeAtV(60 * MPH)], ['0-100', truth.timeAtV(100 * MPH)], ['60ft', truth.timeAtD(60 * FT)], ['eighth', truth.timeAtD(MILE / 8)], ['quarter', truth.timeAtD(MILE / 4)]] as const) {
      worst = Math.max(worst, Math.abs(by(r, id).time - tr));
      near(by(r, id).time, tr, 0.05, `${id} phase ${k}`);
    }
    near(by(r, 'quarter').endSpeed, truth.vAtD(MILE / 4), 0.05, 'trap');
    assert.ok(by(r, '0-60').valid, by(r, '0-60').why.join());
  }
  console.log(`   worst clean error ${(worst * 1000).toFixed(1)} ms`);
});

test('realistic noise: errors stay small at 18 and 10 Hz', () => {
  for (const [hz, tol] of [[18, 0.035], [10, 0.05]] as const) {
    const err: Record<string, number[]> = { '0-60': [], '60-130': [], quarter: [] };
    for (let k = 0; k < 100; k++) {
      const { samples, truth } = simDrag({ hz, seed: k + 1, phase: (k % 10) / 10, noiseV: 0.04, noisePos: 0.4, vmax: 70 });
      const p = detect(samples).find((x) => !x.brake)!;
      const r = analyze(p.samples, STANDARD_TESTS, { rollout: false });
      err['0-60'].push(by(r, '0-60').time - truth.timeAtV(60 * MPH));
      err['60-130'].push(by(r, '60-130').time - truth.timeAtV(130 * MPH) + truth.timeAtV(60 * MPH));
      err.quarter.push(by(r, 'quarter').time - truth.timeAtD(MILE / 4));
    }
    for (const [id, e] of Object.entries(err)) {
      const rms = Math.sqrt(e.reduce((a, b) => a + b * b, 0) / e.length), mean = e.reduce((a, b) => a + b, 0) / e.length;
      console.log(`   ${hz} Hz ${id}: rms ${(rms * 1000).toFixed(1)} ms, mean ${(mean * 1000).toFixed(1)} ms`);
      assert.ok(rms < tol, `${hz} Hz ${id} rms ${rms}`);
    }
  }
});

test('1 ft rollout takes off the time to cover the first foot', () => {
  const { samples, truth } = simDrag();
  const off = by(analyze(samples, STANDARD_TESTS, { rollout: false }), '0-60'), on = by(analyze(samples, STANDARD_TESTS, { rollout: true }), '0-60');
  near(off.time - on.time, truth.timeAtD(FT), 0.04, 'rollout');
  assert.ok(on.rollout && !off.rollout);
  assert.equal(by(analyze(samples, STANDARD_TESTS, { rollout: true }), '60-130').rollout, false);
});

test('braking time and distance', () => {
  for (let k = 0; k < 10; k++) {
    const { samples, truth } = simDrag({ phase: k / 10, noiseV: 0.03, seed: k + 5 });
    const p = detect(samples).find((x) => x.brake)!;
    assert.ok(p, 'brake run found');
    const r = by(analyze(p.samples, STANDARD_TESTS, { rollout: true }), '60-0'), tr = truth.brakeFrom(60 * MPH);
    near(r.time, tr.time, 0.05, '60-0 time'); near(r.dist, tr.dist, 0.6, '60-0 dist');
  }
});

test('slope: downhill beyond 1% is not valid, with and without vertical speed', () => {
  for (const vd of [true, false]) {
    const go = (slope: number) => by(analyze(simDrag({ slope, vd }).samples, STANDARD_TESTS, { rollout: false }), 'quarter');
    near(go(-1.6).slope, -1.6, 0.1, 'slope');
    assert.equal(go(-1.6).valid, false); assert.match(go(-1.6).why[0], /downhill/);
    assert.equal(go(-0.6).valid, true); assert.equal(go(2).valid, true);
  }
});

test('one launch gives exactly one pull and one stop, however it is sampled', () => {
  for (let k = 0; k < 20; k++) {
    const p = detect(simDrag({ phase: k / 20, noiseV: 0.05, seed: k + 1 }).samples);
    assert.deepEqual(p.map((x) => [x.brake, x.standing]), [[false, true], [true, false]]);
  }
});

test('rolling pull: from the last time it passed the start speed', () => {
  const { samples, truth } = simDrag();
  const cut = samples.filter((s) => s.t > truth.t0 + 1.2);          // never standing
  const p = detect(cut).find((x) => !x.brake)!;
  assert.equal(p.standing, false);
  const r = analyze(p.samples, STANDARD_TESTS, { rollout: true });
  near(by(r, '60-130').time, truth.timeAtV(130 * MPH) - truth.timeAtV(60 * MPH), 0.02, '60-130');
  assert.equal(by(r, '0-60'), undefined);
});

test('creeping forward and stopping before the launch does not start the clock', () => {
  const { samples, truth } = simDrag({ hold: 8 });
  const creep = samples.map((s) => (s.t > 1003 && s.t < 1004.5 ? { ...s, v: 1.6 * Math.sin(((s.t - 1003) / 1.5) * Math.PI) } : s));
  const p = detect(creep).filter((x) => !x.brake);
  const r = p.map((x) => by(analyze(x.samples, STANDARD_TESTS, { rollout: false }), '0-60')).filter(Boolean);
  assert.equal(r.length, 1);
  near(r[0].time, truth.timeAtV(60 * MPH), 0.05, '0-60');
});

test('gear-change dips do not split a run; dropouts and weak GPS invalidate', () => {
  const { samples } = simDrag();
  const dip = samples.map((s) => (s.t > 1007 && s.t < 1007.3 ? { ...s, v: s.v - 0.8 } : s));
  assert.equal(detect(dip).filter((x) => !x.brake).length, 1);
  const gap = samples.filter((s) => s.t < 1005 || s.t > 1005.6);
  assert.match(by(analyze(gap, STANDARD_TESTS, { rollout: false }), 'quarter').why.join(), /gap/);
  const weak = samples.map((s) => ({ ...s, sacc: 0.9 }));
  assert.equal(by(analyze(weak, STANDARD_TESTS, { rollout: false }), '0-60').valid, false);
  assert.match(by(analyze(samples.filter((_, i) => i % 18 === 0), STANDARD_TESTS, { rollout: false }), 'quarter').why.join(), /slow/);
});

test('custom tests, including a distance from a rolling start and a partial stop', () => {
  const { samples, truth } = simDrag();
  const mine = [{ id: 'c1', kind: 'dist', from: 50 * MPH, dist: 201.168, label: 'roll 1/8' }, { id: 'c2', kind: 'speed', from: 80 * MPH, to: 40 * MPH, label: '80-40' }, { id: 'c3', kind: 'speed', from: 45 * MPH, to: 85 * MPH, label: '45-85' }] as const;
  const p = detect(samples), r = p.flatMap((x) => analyze(x.samples, mine.filter((m) => (m.id === 'c2') === x.brake), { rollout: false }));
  assert.equal(r.length, 3);
  near(by(r, 'c3').time, truth.timeAtV(85 * MPH) - truth.timeAtV(45 * MPH), 0.02, '45-85');
  near(by(r, 'c2').time, (40 * MPH) / 9.80665, 0.03, '80-40');
  near(by(r, 'c1').dist, 201.168, 0.2, 'dist');
});
test('with 1 ft rollout the result hardly depends on how the car launches', () => {
  for (const hz of [18, 10]) for (const ramp of [0, 0.12, 0.25, 0.4]) {
    const on: number[] = [], off: number[] = [];
    for (let k = 0; k < 60; k++) {
      const { samples, truth } = simDrag({ hz, ramp, grip: [0.4, 0.7, 1.1][k % 3], phase: (k % 20) / 20, seed: k + 1, noiseV: 0.03, vmax: 32 });
      const T = truth.timeAtV(60 * MPH);
      on.push(by(analyze(samples, STANDARD_TESTS, { rollout: true }), '0-60').time - (T - truth.timeAtD(FT)));
      off.push(by(analyze(samples, STANDARD_TESTS, { rollout: false }), '0-60').time - T);
    }
    const rms = (e: number[]) => Math.sqrt(e.reduce((a, b) => a + b * b, 0) / e.length);
    console.log(`   ${hz} Hz ramp ${ramp}: 0-60 rms with rollout ${(rms(on) * 1000).toFixed(1)} ms, without ${(rms(off) * 1000).toFixed(1)} ms`);
    assert.ok(rms(on) < 0.02, `rollout rms ${rms(on)}`); assert.ok(rms(off) < 0.08);
  }
});