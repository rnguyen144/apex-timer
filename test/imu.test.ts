import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { StillFilter } from '../src/core/still.ts';
import { GpsParser, parseImu } from '../src/core/stream.ts';
import { analyze, RunDetector, STANDARD_TESTS, type Pull } from '../src/core/drag.ts';
import { distM } from '../src/core/geo.ts';
import { Mount, type Imu, type M3 } from '../src/core/mount.ts';
import { Clock, LATENCY, Nav, refine } from '../src/core/nav.ts';
import { mounting, Rng, simDrag, simImu, simTown } from '../src/core/sim.ts';
import type { Sample } from '../src/core/types.ts';
import { MILE, MPH } from '../src/core/units.ts';

const deg = (a: M3, b: M3) => { let tr = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) tr += a[i][j] * b[i][j]; return (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI; };
/** Sensor and GPS in the order the board sends them: a GPS line comes `late` s after its moment. */
function play(nav: Nav, gps: Sample[], imu: Imu[], late: number, each: (s: Sample) => void = () => {}, eachImu: (x: Imu) => void = () => {}) {
  let i = 0;
  for (const s of gps) { while (i < imu.length && imu[i].t <= s.t + late) { eachImu(imu[i]); nav.feedImu(imu[i++]); } nav.feedGps(s); each(s); }
}
const rms = (e: number[]) => Math.sqrt(e.reduce((a, b) => a + b * b, 0) / e.length), ms = (x: number) => (x * 1000).toFixed(1);

test('learns any mounting from a few minutes of town driving, and notices when the board is moved', () => {
  const rng = new Rng(5);
  let worst = 0, slow = 0;
  for (let k = 0; k < 12; k++) {
    const R = mounting(rng.next() * 360, rng.next() * 120 - 60, rng.next() * 360), town = simTown(360, { seed: k + 1, hz: k % 2 ? 18 : 10 });
    const nav = new Nav(new Mount()), imu = simImu(town.v, town.h, 2000, 2360, { R, seed: k + 1, slope: k % 3 - 1 });
    let at = NaN;
    play(nav, town.samples, imu, 0.05, (s) => { if (nav.ready && Number.isNaN(at)) at = s.t - 2000; });
    assert.ok(nav.mount.ready, `mount ${k}: ${nav.mount.yawStd} deg, ${nav.mount.state.pairs} pairs`);
    worst = Math.max(worst, deg(R, nav.mount.R)); slow = Math.max(slow, at);
    assert.ok(deg(R, nav.mount.R) < 5, `mount ${k} off by ${deg(R, nav.mount.R)}`);
    // kept after a restart
    const again = new Mount(JSON.parse(JSON.stringify(nav.mount.state)));
    assert.ok(again.ready && deg(again.R, nav.mount.R) < 0.01);
    // turned over by hand, then standing still: starts again
    let reset = false; again.onReset = () => { reset = true; };
    simImu(() => 0, () => 0, 3000, 3020, { R: mounting(10, 40, 90 + (k * 30) % 180) }).forEach((x) => again.feedImu(x));
    assert.ok(reset || deg(R, mounting(10, 40, 90)) < 10, 'moved');
  }
  console.log(`   worst mounting error ${worst.toFixed(1)} deg, ready after at most ${slow.toFixed(0)} s`);
});

test('poor GPS headings and hills: still learns, the percentage never falls, and old sums are dropped', () => {
  const rng = new Rng(8);
  for (let k = 0; k < 6; k++) {
    const R = mounting(rng.next() * 360, rng.next() * 80 - 40, rng.next() * 360), town = simTown(600, { seed: k + 20, hz: 10 });
    const imu = simImu(town.v, town.h, 2000, 2600, { R, seed: k + 20, road: (t) => 4 * Math.sin((t - 2000) / 25 + k) });
    let wander = 0;
    const gps = town.samples.map((s) => { wander = 0.8 * wander + 12 * rng.gauss(); return { ...s, hdg: (s.hdg + wander + 360) % 360 }; });      // jumps about by 20 deg
    const nav = new Nav(new Mount()); let prev = 0, at = NaN;
    play(nav, gps, imu, 0.05, (s) => { const q = nav.mount.progress; assert.ok(q >= prev - 1e-9, `fell from ${prev} to ${q}`); prev = q; if (nav.ready && Number.isNaN(at)) at = s.t - 2000; });
    assert.ok(nav.mount.ready && deg(R, nav.mount.R) < 5, `${k}: ${deg(R, nav.mount.R)} deg off, +-${nav.mount.yawStd}`);
    assert.ok(at < 300, `took ${at} s`);
    // what version 1 saved: the tilt stays, the rest is learned again
    const s = nav.mount.state, old = new Mount({ g: s.g, n: s.n, y: [9, 9, 9, 9, 9, 9, 9, 9, 500], pairs: 500 });
    assert.ok(old.levelled && !old.ready && old.progress <= 0.11);
  }
});

test('opened again while driving: goes on learning without a stop', () => {
  const R = mounting(200, 30, 10), town = simTown(600, { seed: 31, hz: 10 }), imu = simImu(town.v, town.h, 2000, 2600, { R, seed: 31 });
  const first = new Nav(new Mount()); simImu(() => 0, () => 0, 1900, 1910, { R, seed: 3 }).forEach((x) => first.feedImu(x));
  const saved = JSON.parse(JSON.stringify(first.mount.state));
  assert.ok(first.mount.levelled && !first.ready && saved.bias.every(Number.isFinite));
  // only the stretches in which the car drives, so it never gets to see a stop
  const learn = (state: any) => { const nav = new Nav(new Mount(state)); play(nav, town.samples.filter((s) => town.v(s.t) > 2.5), imu.filter((x) => town.v(x.t) > 2.5), 0.05); return nav.mount; };
  const m = learn(saved);
  assert.ok(m.ready && deg(R, m.R) < 5, `${deg(R, m.R)} deg off, +-${m.yawStd}`);
  assert.equal(learn({ ...saved, bias: undefined }).state.pairs, 0);
  // an offset that changed since is replaced at the first stop
  const warm = new Mount({ ...saved, bias: [1, 1, 1] }); simImu(() => 0, () => 0, 3000, 3002, { R, seed: 3 }).forEach((x) => warm.feedImu(x));
  assert.ok(warm.bias.every((b, i) => Math.abs(b - saved.bias[i]) < 0.1));
});

test('steep streets: up is right, hills are not taken for a moved board, a moved board is noticed', () => {
  const up = (a: M3, b: M3) => (Math.acos(Math.min(1, a[2].reduce((q, x, i) => q + x * b[2][i], 0))) * 180) / Math.PI;
  let worst = 0;
  for (let k = 0; k < 5; k++) {
    const rng = new Rng(k + 40), R = mounting(rng.next() * 360, rng.next() * 80 - 40, rng.next() * 60), town = simTown(700, { seed: k + 40 });
    const steep = Array.from({ length: 60 }, () => (rng.next() * 2 - 1) * 17), road = (t: number) => { const u = (t - 2000) / 22, i = Math.floor(u), f = Math.min(1, (u - i) * 4); return steep[i] * f + (steep[i - 1] ?? steep[i]) * (1 - f); };
    const nav = new Nav(new Mount()); let resets = 0; nav.mount.onReset = () => resets++;
    play(nav, town.samples, simImu(town.v, town.h, 2000, 2700, { R, seed: k, road }), 0.05);
    assert.equal(resets, 0); assert.ok(nav.mount.ready); worst = Math.max(worst, up(R, nav.mount.R));
    // version 3 kept no `up`: what it learned stays in use
    const { up: _, ...v3 } = nav.mount.state; assert.ok(new Mount(v3).ready);
    // turned by 15 degrees, then driven on
    const moved = R.map((r, i) => r.map((_, j) => mounting(0, 15, 0)[i].reduce((q, x, l) => q + x * R[l][j], 0))) as M3;
    simImu(town.v, town.h, 2701, 2900, { R: moved, seed: k }).forEach((x, i) => { if (i % 9 === 0) nav.mount.feedGps({ t: x.t, ok: true, v: town.v(x.t), hdg: 0, sacc: 0.1 }); nav.feedImu(x); });
    assert.ok(resets > 0, `${k}: move noticed`);
  }
  console.log(`   up off by at most ${worst.toFixed(1)} deg`); assert.ok(worst < 1.6);
});

test('runs: closer to the truth than GPS alone', () => {
  for (const hz of [18, 10]) {
    const eG: Record<string, number[]> = {}, eF: Record<string, number[]> = {}, lat: number[] = [];
    let used = 0;
    for (let k = 0; k < 60; k++) {
      const rng = new Rng(k + 1), late = 0.03 + rng.next() * 0.06, slope = rng.next() * 2 - 0.8, ramp = 0.05 + rng.next() * 0.5;
      const sim = simDrag({ hz, seed: k + 1, phase: rng.next(), noiseV: 0.04, noisePos: 0.4, vmax: 62, slope, ramp, grip: 0.4 + rng.next() * 0.6 });
      const R = mounting(rng.next() * 360, rng.next() * 60 - 30, rng.next() * 60 - 30), off = mounting(rng.gauss() * 1.5, rng.gauss(), rng.gauss());     // learned with some error
      const Rl = off.map((r) => [0, 1, 2].map((j) => r[0] * R[0][j] + r[1] * R[1][j] + r[2] * R[2][j])) as M3;
      // the sensor's clock is off by what we don't know about the delay
      const imu = simImu(sim.vAt, () => 0, 1000, sim.end, { R, seed: k + 1, slope }).map((x) => ({ ...x, t: x.t - late + LATENCY }));
      const pulls: Pull[] = [], det = new RunDetector((p) => pulls.push(p)); sim.samples.forEach((s) => det.feed(s)); det.finish();
      const p = pulls.find((x) => !x.brake)!, r = refine(p.samples, imu, Rl, LATENCY);
      if (r) { used++; lat.push(r.latency - late); }
      const g = analyze(p.samples, STANDARD_TESTS, { rollout: false }), f = r ? analyze(r.samples, STANDARD_TESTS, { rollout: false }) : g;
      const T = sim.truth, tv = (a: number) => T.timeAtV(a * MPH);
      for (const [id, tr] of [['0-60', tv(60)], ['60-130', tv(130) - tv(60)], ['0-30', tv(30)], ['quarter', T.timeAtD(MILE / 4)]] as const) {
        const a = g.find((x) => x.testId === id), b = f.find((x) => x.testId === id);
        if (!a || !b) continue;
        (eG[id] ??= []).push(a.time - tr); (eF[id] ??= []).push(b.time - tr);
        assert.equal(b.valid, a.valid, `${id} ${k}: ${b.why} / ${a.why}`);
      }
    }
    for (const id of Object.keys(eG)) console.log(`   ${hz} Hz ${id}: GPS ${ms(rms(eG[id]))} ms, with sensor ${ms(rms(eF[id]))} ms mean ${ms(eF[id].reduce((a, b) => a + b, 0) / eF[id].length)} (worst ${ms(Math.max(...eG[id].map(Math.abs)))} / ${ms(Math.max(...eF[id].map(Math.abs)))}), n ${eG[id].length}`);
    console.log(`   used ${used}/60, delay found within ${ms(rms(lat))} ms rms, mean ${ms(lat.reduce((a, b) => a + b, 0) / lat.length)}`);
    assert.ok(used >= 57);
    for (const id of ['0-30', '0-60', 'quarter']) assert.ok(rms(eF[id]) < rms(eG[id]), id);
    assert.ok(rms(eF['0-60']) < 0.02);
  }
});

test('with errors like a real receiver\'s: lingering speed error, squat, hills, a sensor that reads 1 % high', () => {
  for (const [name, o, lim] of [['flat road', {}, 0.012], ['hills', { hill: 1.5 }, 0.025], ['soft springs', { squat: 0.006 }, 0.012], ['weak GPS', { c: 0.12 }, 0.016], ['1 % too much', { scale: 1.01 }, 0.012]] as [string, { hill?: number; squat?: number; c?: number; scale?: number }, number][]) {
    const e0: number[] = [], e1: number[] = [], r0: number[] = [], r1: number[] = [];
    for (let k = 0; k < 30; k++) {
      const rng = new Rng(k + 1), late = 0.03 + rng.next() * 0.06, c = o.c ?? 0.06, sim = simDrag({ hz: 10, seed: k + 1, phase: rng.next(), noiseV: 0.03, noiseC: c, noisePos: 0.4, vmax: 30, slope: rng.next() * 2 - 0.8, ramp: 0.05 + rng.next() * 0.5, grip: 0.4 + rng.next() * 0.6 });
      sim.samples.forEach((s) => { s.sacc = c * 1.8; });
      const R = mounting(rng.next() * 360, rng.next() * 60 - 30, rng.next() * 60 - 30), imu = simImu(sim.vAt, () => 0, 1000, sim.end, { R, seed: k + 1, ...(o.squat ? { squat: o.squat } : {}), scale: o.scale, road: o.hill ? (t) => o.hill! * Math.sin((t - 1000) / 3 + k) : undefined }).map((x) => ({ ...x, t: x.t - late + LATENCY }));
      const pulls: Pull[] = [], det = new RunDetector((p) => pulls.push(p)); sim.samples.forEach((s) => det.feed(s)); det.finish();
      const p = pulls.find((x) => !x.brake)!, r = refine(p.samples, imu, R, LATENCY); assert.ok(r, `${name} ${k} used`);
      const of = (s: Sample[], rollout: boolean) => analyze(s, STANDARD_TESTS, { rollout }).find((x) => x.testId === '0-60')!.time, tr = sim.truth.timeAtV(60 * MPH), ft = sim.truth.timeAtD(0.3048);
      e0.push(of(p.samples, false) - tr); e1.push(of(r!.samples, false) - tr); r0.push(of(p.samples, true) - tr + ft); r1.push(of(r!.samples, true) - tr + ft);
    }
    console.log(`   ${name}: 0-60 GPS ${ms(rms(e0))} ms, with sensor ${ms(rms(e1))} ms; with rollout ${ms(rms(r0))} / ${ms(rms(r1))} ms`);
    assert.ok(rms(e1) < lim, name); assert.ok(rms(r1) < 0.012 && rms(r1) < 0.75 * rms(r0), name);
  }
});

test('braking runs', () => {
  const eg: number[] = [], ef: number[] = [];
  for (let k = 0; k < 30; k++) {
    const sim = simDrag({ hz: 18, seed: k + 1, phase: k / 30, noiseV: 0.04, noisePos: 0.4, vmax: 40 }), imu = simImu(sim.vAt, () => 0, 1000, sim.end, { seed: k + 1 });
    const pulls: Pull[] = [], det = new RunDetector((p) => pulls.push(p)); sim.samples.forEach((s) => det.feed(s)); det.finish();
    const p = pulls.find((x) => x.brake)!, r = refine(p.samples, imu, mounting(0, 0, 0), LATENCY);
    assert.ok(r, 'used');
    const t = sim.truth.brakeFrom(60 * MPH), of = (s: Sample[]) => analyze(s, STANDARD_TESTS, { rollout: false }).find((x) => x.testId === '60-0')!;
    eg.push(of(p.samples).time - t.time); ef.push(of(r!.samples).time - t.time);
  }
  console.log(`   60-0: GPS ${ms(rms(eg))} ms, with sensor ${ms(rms(ef))} ms`);
  assert.ok(rms(ef) < 0.03);
});

test('a wrong mounting is caught: the GPS alone is used', () => {
  const sim = simDrag({ hz: 18, noiseV: 0.04 }), imu = simImu(sim.vAt, () => 0, 1000, sim.end);
  for (const yaw of [60, 90, 180]) assert.equal(refine(sim.samples, imu, mounting(yaw, 0, 0), LATENCY), null, `yaw ${yaw}`);
  assert.equal(refine(sim.samples, imu.filter((x) => x.t < 1005 || x.t > 1005.3), mounting(0, 0, 0), LATENCY), null, 'sensor gap');
  assert.equal(refine(sim.samples.filter((s) => s.t < 1006 || s.t > 1007.5), imu, mounting(0, 0, 0), LATENCY), null, 'GPS gap');
});

test('live speed runs ahead of the GPS, and a short GPS gap is filled', () => {
  const town = simTown(700, { seed: 9 }), imu = simImu(town.v, town.h, 2000, 2700, { seed: 9 }), nav = new Nav(new Mount());
  const lost = (t: number) => t > 2300 && t % 40 < 5, ev: number[] = [], eg: number[] = [], drift: number[] = [];
  let last: Sample | null = null;
  const seen = town.samples.map((s) => (lost(s.t) ? { ...s, fix: 0, lat: 0, lon: 0, v: 0, sacc: 9 } : s)), clean = new Map(simTown(700, { seed: 9, noisePos: 0, noiseV: 0 }).samples.map((s) => [s.t.toFixed(1), s]));
  play(nav, seen, imu, 0.05, (s) => {
    if (s.fix >= 3) last = s;
    if (s.t > 2300 && lost(s.t)) { const b = nav.bridge(s); assert.ok(b && b.fix === 1); const c = clean.get(s.t.toFixed(1))!; drift.push(distM([b!.lat, b!.lon], [c.lat, c.lon])); }
  }, (x) => { if (x.t > 2300 && !lost(x.t) && last) { ev.push(nav.speed - town.v(x.t)); eg.push(last.v - town.v(x.t)); } });
  console.log(`   live speed off by ${rms(ev).toFixed(3)} m/s (last GPS reading ${rms(eg).toFixed(3)}); 5 s gaps: ${rms(drift).toFixed(1)} m rms, worst ${Math.max(...drift).toFixed(1)} m`);
  assert.ok(rms(ev) < rms(eg)); assert.ok(Math.max(...drift) < 12);
});

test('board clock: wraps, jitter and a new start', () => {
  const c = new Clock(), rng = new Rng(4);
  for (let k = 0; k < 3000; k++) {
    const t = 100 + k / 10, us = (4294967296 - 60e6 + k * 1e5 + Math.floor(40000 + rng.next() * 9000)) % 4294967296;
    assert.equal(c.feed(us, t), false);
    if (k > 20) assert.ok(Math.abs(c.at(us, 0.04) - t - 0.0445) < 0.005, `${k} ${c.at(us, 0.04) - t}`);
  }
  assert.equal(c.feed(1000, 5000), true);
});

test('a real recording: the board lay still by a window while the GPS wandered', () => {
  const p = new GpsParser(), clock = new Clock(), nav = new Nav(new Mount()), hold = new StillFilter(), raw: Sample[] = [], at: [number, number][] = [], v: number[] = [];
  for (const l of readFileSync(new URL('./still-real.txt', import.meta.url), 'utf8').split('\n')) {
    const i = parseImu(l);
    if (i) { if (clock.ok) nav.feedImu({ t: clock.at(i.us, nav.latency), a: i.a, g: i.g }); continue; }
    const s = p.parse(l);
    if (!s) continue;
    clock.feed(p.us, s.t); nav.feedGps(s); hold.feed(s, nav.still);
    raw.push(s);
    if (s.t - raw[0].t > 3) { v.push(nav.speed); at.push([hold.at![0], hold.at![1]]); }
  }
  const far = (q: [number, number][]) => Math.max(...q.map((x) => distM(q[0], x)));
  console.log(`   GPS alone: wandered ${far(raw.map((s) => [s.lat, s.lon])).toFixed(0)} m, up to ${Math.max(...raw.map((s) => s.v)).toFixed(1)} m/s, claiming +-${raw[0].hacc} m. With the sensor: ${far(at).toFixed(1)} m, ${Math.max(...v).toFixed(1)} m/s`);
  assert.ok(raw.length > 500);
  assert.equal(Math.max(...v), 0); assert.equal(far(at), 0);
  assert.ok(nav.mount.levelled && !nav.mount.ready);
});
