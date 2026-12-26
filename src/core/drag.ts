// Acceleration and braking timing.
//
// Speed comes from the receiver's Doppler solution and is treated as linear between
// samples; distance is its integral. A standing start is extrapolated back to zero
// speed, so the clock starts between samples rather than at the next one.
import type { Result, Sample, Test } from './types.ts';
import { cumDist, timeAtDist } from './trace.ts';
import { FT, KMH, MILE, MPH } from './units.ts';

const sp = (id: string, from: number, to: number, u: number, un: string): Test => ({ id, kind: 'speed', from: from * u, to: to * u, label: `${from}-${to} ${un}` });
const di = (id: string, dist: number, label: string): Test => ({ id, kind: 'dist', from: 0, dist, label });
export const STANDARD_TESTS: Test[] = [
  di('60ft', 60 * FT, '60 ft'), di('330ft', 330 * FT, '330 ft'), di('eighth', MILE / 8, '1/8 mile'), di('1000ft', 1000 * FT, '1000 ft'),
  di('quarter', MILE / 4, '1/4 mile'), di('half', MILE / 2, '1/2 mile'), di('mile', MILE, '1 mile'),
  sp('0-30', 0, 30, MPH, 'mph'), sp('0-60', 0, 60, MPH, 'mph'), sp('0-100', 0, 100, MPH, 'mph'), sp('0-130', 0, 130, MPH, 'mph'),
  sp('30-70', 30, 70, MPH, 'mph'), sp('40-100', 40, 100, MPH, 'mph'), sp('60-130', 60, 130, MPH, 'mph'), sp('100-150', 100, 150, MPH, 'mph'),
  sp('0-100k', 0, 100, KMH, 'km/h'), sp('0-200k', 0, 200, KMH, 'km/h'), sp('80-120k', 80, 120, KMH, 'km/h'), sp('100-200k', 100, 200, KMH, 'km/h'), sp('200-300k', 200, 300, KMH, 'km/h'),
  sp('60-0', 60, 0, MPH, 'mph'), sp('100-0', 100, 0, MPH, 'mph'), sp('100-0k', 100, 0, KMH, 'km/h'), sp('200-0k', 200, 0, KMH, 'km/h'),
];
export const isBrake = (t: Test) => t.kind === 'speed' && t.from > t.to;
export const isRoll = (t: Test) => !isBrake(t) && t.from > 0;

export const STILL = 0.4;            // m/s: below this the car counts as stopped
const MAX_GAP = 0.35;                // s without data that spoils a result (older 10 Hz mode is 0.1)
const MAX_SACC = 0.5;                // m/s
export const MAX_DOWNHILL = -1;      // % slope

export interface Opts { rollout: boolean; minHz?: number }

/**
 * When the car started moving. "Still" ends at the first sample clearly above the receiver's own
 * standstill noise; the next two are extended back to zero along v ~ t^1.5, between an instant
 * launch (v ~ t) and torque building up steadily (v ~ t^2). tools/launch-study.ts compares choices.
 */
function launchTime(s: readonly Sample[], still: number): { i: number; t0: number } {
  const calm: number[] = [];
  for (let i = still; i >= 0 && s[still].t - s[i].t < 1.5; i--) if (s[i].v < STILL) calm.push(s[i].v);
  calm.sort((a, b) => a - b);
  // with the motion sensor the trace is fine and exactly zero until the car moves: nothing to guess
  if (still && s[still].t - s[still - 1].t < 0.03) { let i = still; while (i > 0 && s[i].v > 0.02) i--; return { i, t0: s[i].t }; }
  const thr = Math.max(0.15, Math.min(STILL, 3 * calm[calm.length >> 1]));
  let i = still;
  while (i > 0 && s[i].v >= thr) i--;
  const a = s[i + 1], b = s[i + 2], half = a ? (a.t - s[i].t) / 2 : 0;
  if (!a || !b || b.v <= a.v) return { i, t0: s[i].t };
  return { i, t0: Math.max(s[i].t - half, a.t - (b.t - a.t) / ((b.v / Math.max(a.v, 0.01)) ** (1 / 1.5) - 1)) };
}

/** When the car stopped: a line through the last moving samples (braking is steady), up to the first still one. */
function stopTime(s: readonly Sample[], still: number): number {
  const ts: number[] = [], vs: number[] = [];
  // with the motion sensor there are 47 readings a second, and the speed really reaches zero
  const fine = still > 0 && s[still].t - s[still - 1].t < 0.03;
  for (let i = still - 1; i >= 0 && (fine ? s[i].v < 1.5 : ts.length < 5); i--) { ts.push(s[i].t); vs.push(s[i].v); }
  const n = ts.length;
  if (n < 2) return s[still].t;
  const mt = ts.reduce((a, b) => a + b) / n, mv = vs.reduce((a, b) => a + b) / n;
  let tt = 0, tv = 0;
  for (let i = 0; i < n; i++) { tt += (ts[i] - mt) ** 2; tv += (ts[i] - mt) * (vs[i] - mv); }
  if (tv >= 0) return s[still].t;
  let z = still;
  if (fine) while (z < s.length - 1 && s[z].v > 0.02) z++;
  return Math.max(ts[0], Math.min(fine ? s[z].t : s[still].t + (s[still].t - ts[0]), mt - mv / (tv / tt)));
}

interface Prep { s: Sample[]; d: number[]; t0: number | null; rolloutT: number }

/** Trim to the launch: a zero-speed point is put exactly where the car started moving. */
export function prepareAccel(raw: readonly Sample[]): Prep {
  let still = -1, peak = 0;
  for (let i = 1; i < raw.length; i++) if (raw[i].v > raw[peak].v) peak = i;
  for (let i = 0; i < peak; i++) if (raw[i].v < STILL) still = i;
  if (still < 0) { const s = [...raw]; return { s, d: cumDist(s), t0: null, rolloutT: 0 }; }
  const { i: from, t0 } = launchTime(raw, still);
  const s: Sample[] = [{ ...raw[from], t: t0, v: 0 }];
  for (let i = from + 1; i < raw.length; i++) if (raw[i].t > t0 + 1e-6) s.push(raw[i]);
  const d = cumDist(s);
  const r = atDist(s, d, 1 * FT);
  return { s, d, t0, rolloutT: r ? r.t - t0 : 0 };
}

function atDist(s: readonly Sample[], d: readonly number[], x: number): { t: number; v: number } | null {
  for (let i = 1; i < s.length; i++) {
    if (d[i] < x) continue;
    const dt = s[i].t - s[i - 1].t, u = timeAtDist(s[i - 1].v, s[i].v, dt, x - d[i - 1]);
    return { t: s[i - 1].t + u, v: s[i - 1].v + ((s[i].v - s[i - 1].v) * u) / dt };
  }
  return null;
}
/** First upward crossing of v at or after index i. */
function up(s: readonly Sample[], v: number, i = 1): { t: number; i: number } | null {
  for (; i < s.length; i++) if (s[i - 1].v < v && s[i].v >= v) return { t: s[i - 1].t + ((v - s[i - 1].v) / (s[i].v - s[i - 1].v)) * (s[i].t - s[i - 1].t), i };
  return null;
}
function distAt(s: readonly Sample[], d: readonly number[], t: number): number {
  for (let i = 1; i < s.length; i++) if (s[i].t >= t) {
    const dt = s[i].t - s[i - 1].t, u = Math.max(0, t - s[i - 1].t), v = s[i - 1].v;
    return d[i - 1] + v * u + (0.5 * (s[i].v - v) * u * u) / dt;
  }
  return d[d.length - 1];
}

/** Average slope in % between two times. Vertical Doppler speed when there is any, else a line through the altitudes. */
export function slopeOf(s: readonly Sample[], d: readonly number[], ta: number, tb: number): number {
  const len = distAt(s, d, tb) - distAt(s, d, ta);
  if (len < 5) return 0;
  let climb = 0, ok = true, n = 0, md = 0, mz = 0;
  for (let i = 0; i < s.length; i++) {
    if (i && s[i].t > ta && s[i - 1].t < tb) {
      if (Number.isNaN(s[i].vd) || Number.isNaN(s[i - 1].vd)) ok = false;
      climb -= ((s[i].vd + s[i - 1].vd) / 2) * (Math.min(tb, s[i].t) - Math.max(ta, s[i - 1].t));
    }
    if (s[i].t >= ta && s[i].t <= tb) { n++; md += d[i]; mz += s[i].alt; }
  }
  if (ok) return (100 * climb) / len;
  if (n < 3) return 0;
  md /= n; mz /= n;
  let dd = 0, dz = 0;
  for (let i = 0; i < s.length; i++) if (s[i].t >= ta && s[i].t <= tb) { dd += (d[i] - md) ** 2; dz += (d[i] - md) * (s[i].alt - mz); }
  return dd > 0 ? (100 * dz) / dd : 0;
}

function quality(raw: readonly Sample[], ta: number, tb: number, minHz: number): string[] {
  const why: string[] = [];
  let gap = 0, acc = 0, fix = 3, n = 0;
  for (let i = 0; i < raw.length; i++) {
    if (i && raw[i].t > ta && raw[i - 1].t < tb) gap = Math.max(gap, raw[i].t - raw[i - 1].t);
    if (raw[i].t < ta || raw[i].t > tb) continue;
    n++; fix = Math.min(fix, raw[i].fix); acc = Math.max(acc, raw[i].sacc);
  }
  if (fix < 3) why.push('no 3D GPS fix');
  if (acc > MAX_SACC) why.push(`weak GPS (speed +-${acc.toFixed(1)} m/s)`);
  if (tb > ta && n / (tb - ta) < minHz * 0.6 && tb - ta > 1) why.push(`GPS too slow (${(n / (tb - ta)).toFixed(0)} Hz)`);
  else if (gap > MAX_GAP) why.push(`data gap ${gap.toFixed(2)} s`);
  return why;
}

/** Everything measurable in one pull (or stop). */
export function analyze(raw: readonly Sample[], tests: readonly Test[], o: Opts): Result[] {
  if (raw.length < 3) return [];
  const out: Result[] = [], minHz = o.minHz ?? 8;
  const A = prepareAccel(raw);
  for (const test of tests) {
    const r = isBrake(test) ? brake(raw, test as Test & { kind: 'speed' }) : accel(A, test, o.rollout);
    if (!r) continue;
    const why = quality(raw, r.tStart, r.tEnd, minHz);
    if (r.slope < MAX_DOWNHILL) why.push(`downhill ${r.slope.toFixed(1)}%`);
    out.push({ testId: test.id, label: test.label, kind: test.kind, ...r, valid: !why.length, why });
  }
  return out;
}

type Core = Omit<Result, 'testId' | 'label' | 'kind' | 'valid' | 'why'>;

function accel(p: Prep, test: Test, rollout: boolean): Core | null {
  const { s, d, t0 } = p;
  let ts: number, te: number, ve: number, off = 0;
  if (test.from <= 0) {
    if (t0 === null) return null;
    ts = t0; off = rollout ? p.rolloutT : 0;
    if (test.kind === 'dist') { const e = atDist(s, d, test.dist); if (!e) return null; te = e.t; ve = e.v; }
    else { const e = up(s, test.to); if (!e) return null; te = e.t; ve = test.to; }
  } else if (test.kind === 'speed') {
    const e = up(s, test.to);
    if (!e) return null;
    let b: { t: number; i: number } | null = null;           // the last time it passed `from` on the way up
    for (let c = up(s, test.from); c && c.t <= e.t; c = up(s, test.from, c.i + 1)) b = c;
    if (!b) return null;
    ts = b.t; te = e.t; ve = test.to;
  } else {
    const b = up(s, test.from);
    if (!b) return null;
    const e = atDist(s, d, distAt(s, d, b.t) + test.dist);
    if (!e) return null;
    ts = b.t; te = e.t; ve = e.v;
  }
  return { time: te - ts - off, dist: distAt(s, d, te) - distAt(s, d, ts), startSpeed: Math.max(0, test.from), endSpeed: ve,
           slope: slopeOf(s, d, ts, te), tStart: ts, tEnd: te, rollout: off > 0 };
}

function brake(raw: readonly Sample[], test: Test & { kind: 'speed' }): Core | null {
  let peak = 0;
  for (let i = 1; i < raw.length; i++) if (raw[i].v >= raw[peak].v) peak = i;
  let end = -1;
  const goal = test.to <= 0 ? STILL : test.to;
  for (let i = peak + 1; i < raw.length; i++) if (raw[i].v <= goal) { end = i; break; }
  if (end < 0 || raw[peak].v < test.from) return null;
  let s: Sample[] = raw.slice(peak, end + 1) as Sample[];
  let te: number;
  if (test.to <= 0) {
    te = stopTime(raw, end);
    s = s.filter((x) => x.t < te - 1e-6);
    s.push({ ...raw[end], t: te, v: 0 });
  } else {
    const a = raw[end - 1], b = raw[end];
    te = a.t + ((a.v - test.to) / (a.v - b.v || 1)) * (b.t - a.t);
  }
  let ts = -1;
  for (let i = 1; i < s.length; i++)
    if (s[i - 1].v >= test.from && s[i].v < test.from) ts = s[i - 1].t + ((s[i - 1].v - test.from) / (s[i - 1].v - s[i].v)) * (s[i].t - s[i - 1].t);
  if (ts < 0) return null;
  const d = cumDist(s);
  // a stop is judged for grade both ways: uphill shortens it
  return { time: te - ts, dist: distAt(s, d, te) - distAt(s, d, ts), startSpeed: test.from, endSpeed: Math.max(0, test.to),
           slope: -Math.abs(slopeOf(s, d, ts, te)) || 0, tStart: ts, tEnd: te, rollout: false };
}

// ---------------------------------------------------------------------------
// Live detection: cuts the sample stream into pulls and stops
// ---------------------------------------------------------------------------
export type DragState = 'nofix' | 'moving' | 'ready' | 'accel' | 'brake';
export interface Pull { brake: boolean; standing: boolean; samples: Sample[] }

const PRE = 1.5, READY_S = 1, MAX_LEN = 180;

export class RunDetector {
  state: DragState = 'nofix';
  /** Samples of the pull in progress (from just before it began). */
  cur: Sample[] = [];
  standing = false;
  private pre: Sample[] = [];
  private stillSince = NaN;
  private low!: Sample; private high!: Sample;     // slowest / fastest point of the current phase
  private dec: Sample[] = [];                       // since the fastest point, for braking
  private onPull: (p: Pull) => void;
  constructor(onPull: (p: Pull) => void) { this.onPull = onPull; }

  reset() { this.state = 'nofix'; this.cur = []; this.pre = []; this.dec = []; this.stillSince = NaN; }

  feed(x: Sample) {
    if (x.fix < 3 || (this.pre.length && x.t - this.pre[this.pre.length - 1].t > 1.5)) {
      this.finish();
      this.reset();
      if (x.fix < 3) return;
    }
    this.pre.push(x);
    while (x.t - this.pre[0].t > PRE) this.pre.shift();
    if (this.state === 'nofix') { this.state = 'moving'; this.low = this.high = x; this.cur = [x]; this.dec = [x]; }

    if (x.v < STILL) { if (Number.isNaN(this.stillSince)) this.stillSince = x.t; } else this.stillSince = NaN;

    if (this.state === 'accel') {
      this.cur.push(x);
      if (x.v >= this.high.v) { this.high = x; this.dec = [x]; } else this.dec.push(x);
      const fell = x.v < this.high.v - Math.max(2, 0.06 * this.high.v);
      if (fell || x.t - this.high.t > 5 || x.t - this.cur[0].t > MAX_LEN) { this.finish(); this.state = 'moving'; this.low = x; this.cur = [...this.pre]; }
      else return;
    }

    if (this.state === 'moving' || this.state === 'brake') {
      if (this.dec[this.dec.length - 1] !== x) this.dec.push(x);
      if (x.v >= this.high.v) { this.high = x; this.dec = [x]; }
      while (this.dec.length > 2 && x.t - this.dec[0].t > 60) this.dec.shift();
      if (x.v < this.low.v) { this.low = x; this.cur = [...this.pre]; }
      else if (x.t - this.cur[0].t > MAX_LEN) { this.low = x; this.cur = [...this.pre]; }
      else if (this.cur[this.cur.length - 1] !== x) this.cur.push(x);
      if (this.state === 'moving' && this.high.v - x.v > 4) this.state = 'brake';
    }

    // stopped: that ends a braking run, and arms a standing start
    if (x.t - this.stillSince >= 0.3 && this.dec.length > 3 && this.high.v > 5) {
      this.onPull({ brake: true, standing: false, samples: this.dec });
      this.high = x; this.dec = [x];
    }
    if (x.t - this.stillSince >= READY_S || (this.state === 'ready' && x.v < STILL)) {
      this.state = 'ready'; this.low = x; this.high = x; this.dec = [x]; this.cur = [...this.pre];
      return;
    }
    // pulling away
    if (this.state === 'ready' && this.cur[this.cur.length - 1] !== x) this.cur.push(x);
    if (x.v > this.low.v + (this.state === 'ready' ? 1 : 2)) {
      if (this.dec.length > 5 && this.high.v - this.low.v > 5)            // slowed to a rolling speed: may hold a custom brake test
        this.onPull({ brake: true, standing: false, samples: this.dec });
      this.standing = this.low.v < STILL;
      this.state = 'accel'; this.high = x; this.dec = [x];
    }
  }

  /** Close the pull in progress (stream ended, or timing switched off). */
  finish() {
    if (this.state === 'accel' && this.cur.length > 5) this.onPull({ brake: false, standing: this.standing, samples: this.cur });
    if (this.state === 'accel') this.cur = [];
  }
}