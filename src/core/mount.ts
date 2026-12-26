// How the board sits in the car, learned while driving. After MountLearner in XIAO-C6-GPS-IMU's viewer.
//  1. Down: in a still second the sensor feels only gravity. That gives the tilt.
//  2. Forward: speeding up, braking and turning seen by the GPS are matched with what the sensor felt.
// Vehicle axes: x forward, y left, z up. It relearns when the board has been moved.
export type V3 = [number, number, number];
export type M3 = [V3, V3, V3];
/** One reading of the motion sensor: m/s2 and deg/s, sensor axes; t in GPS seconds. */
export interface Imu { t: number; a: V3; g: V3 }
export interface GpsV { t: number; ok: boolean; v: number; hdg: number; sacc: number }
export interface MountState { g: V3; n: number; y: number[]; pairs: number }

const D2R = Math.PI / 180;
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const mul = (m: M3, v: V3): V3 => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
const I3: M3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const mm = (a: M3, b: M3): M3 => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j])) as M3;
const rotZ = (y: number): M3 => [[Math.cos(y), -Math.sin(y), 0], [Math.sin(y), Math.cos(y), 0], [0, 0, 1]];
/** Smallest rotation that turns u to straight up. */
export function levelling(u: V3): M3 {
  const n = Math.sqrt(dot(u, u));
  if (!(n > 0)) return I3;
  const x = u[0] / n, y = u[1] / n, c = u[2] / n;
  if (c < -0.999999) return [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  const k = 1 / (1 + c);
  return [[1 - x * x * k, -x * y * k, -x], [-x * y * k, 1 - y * y * k, -y], [x, y, c]];
}

const ZERO_S = 5;                      // still seconds before the tilt counts
const MOVED_DEG = 6, MOVED_S = 5;      // tilt this far off for this many still seconds: the board was moved
const MIN_V = 4, MIN_ACC = 0.6;        // m/s, m/s2: below these GPS says too little about direction
const PER_S = 10, CORR_S = 6;          // comparisons a second; their errors are shared over about 6 s
const YAW_OK = 3, MIN_PAIRS = 100;     // deg (one sigma)
const MAX_N = 600;                     // seconds of gravity remembered

export class Mount {
  R: M3 = I3;
  /** Gyro offset, deg/s, sensor axes. NaN until the first still second. */
  bias: V3 = [NaN, NaN, NaN];
  /** Nothing moves: the sensor says so by itself, without GPS. */
  still = false;
  yawStd = NaN;                        // deg
  /** How much the last second shook, m/s2: walking with the board gives 1 or more, a parked car 0.5 at most. */
  shake = 0;
  onReset: () => void = () => {};
  private s: MountState = { g: [0, 0, 0], n: 0, y: new Array(9).fill(0), pairs: 0 };
  private rest: V3 = [0, 0, 0];         // what it felt while still
  private block: Imu[] = [];
  private buf: Imu[] = [];
  private gps: GpsV[] = [];
  private jolt = 0.3;
  private evalAt = -Infinity;
  private off = 0;
  private rolling = false;             // GPS last said the car was driving
  private lev: M3 = I3;

  constructor(state?: MountState | null) { if (state && valid(state)) { this.s = { ...state, g: [...state.g], y: [...state.y] }; this.solve(); } }
  get state(): MountState { return this.s; }
  get levelled() { return this.s.n >= ZERO_S; }
  get ready() { return this.levelled && this.s.pairs >= MIN_PAIRS && this.yawStd < YAW_OK; }
  /** 0 to 1, for showing how far the learning is. */
  get progress() { return this.ready ? 1 : Math.min(0.99, 0.1 * Math.min(1, this.s.n / ZERO_S) + 0.9 * Math.min(this.s.pairs / MIN_PAIRS, Number.isFinite(this.yawStd) ? (YAW_OK / this.yawStd) ** 2 : 0)); }
  forget() { this.s = { g: [0, 0, 0], n: 0, y: new Array(9).fill(0), pairs: 0 }; this.off = 0; this.solve(); this.onReset(); }
  /** The clock jumped: what is stored of the last second is no use. */
  restart() { this.block = []; this.buf = []; this.gps = []; this.evalAt = -Infinity; this.still = false; this.shake = 0; }

  feedImu(x: Imu) {
    const last = this.buf[this.buf.length - 1];
    if (last && (x.t <= last.t || x.t - last.t > 0.5)) this.restart();
    this.buf.push(x);
    if (this.buf.length > 200) this.buf.splice(0, 50);
    this.block.push(x);
    // a launch must end "still" at once, not at the next half second
    if (this.still && this.buf.length > 5) {
      const q = this.buf.slice(-5);
      if (Math.hypot(...[0, 1, 2].map((i) => q.reduce((s, y) => s + y.a[i], 0) / 5 - this.rest[i])) > this.jolt) { this.still = false; this.block = [x]; return; }
    }
    // judged every half second over the last second
    if (x.t - this.block[0].t < 1) return;
    this.endBlock();
    const cut = x.t - 0.5;
    this.block = this.block.filter((q) => q.t > cut);
  }

  private endBlock() {
    const b = this.block, n = b.length;
    if (n < 40) return;
    const m: V3 = [0, 0, 0], w: V3 = [0, 0, 0];
    for (const q of b) for (let i = 0; i < 3; i++) { m[i] += q.a[i] / n; w[i] += q.g[i] / n; }
    let sa = 0, sw = 0;
    for (let i = 0; i < 3; i++) {
      let va = 0, vw = 0;
      for (const q of b) { va += (q.a[i] - m[i]) ** 2; vw += (q.g[i] - w[i]) ** 2; }
      sa = Math.max(sa, Math.sqrt(va / n)); sw = Math.max(sw, Math.sqrt(vw / n));
    }
    this.shake = sa;
    const gps = this.gps[this.gps.length - 1], t = b[n - 1].t, known = gps && gps.ok && t - gps.t < 2;
    // The engine shakes a stopped car, so a GPS that says "stopped" allows more. A GPS that says "moving" is
    // believed when it is sure: beside a building it reports a metre a second for a parked car, but unsure.
    // Without GPS a smooth cruise can feel like standing, so then a car that was driving counts as driving.
    // Dead quiet is something no rolling car manages: that beats a GPS claiming several m/s.
    const fast = known && gps.v > Math.min(2.5, Math.max(0.5, 3 * gps.sacc)), stopped = known && gps.v < 0.3;
    const dead = sa < 0.03 && sw < 0.12 && !(known && gps.v > 5);
    if (fast) this.rolling = true; else if (known) this.rolling = false;
    const slow = dead || !(fast || this.rolling);
    const turning = Math.max(...w.map((x, i) => Math.abs(x - (this.bias[i] || 0)))) > 2.5;
    this.still = slow && !turning && (stopped ? sa < 0.6 && sw < 1.5 : sa < 0.12 && sw < 0.3) && Math.abs(Math.sqrt(dot(m, m)) - 9.8) < 0.5;
    if (!this.still) { this.off = 0; return; }
    this.rolling = false;
    this.rest = m; this.jolt = Math.max(0.3, 3 * sa);
    const k = Number.isNaN(this.bias[0]) ? 1 : 0.1;
    this.bias = w.map((x, i) => (k === 1 ? x : this.bias[i] + k * (x - this.bias[i]))) as V3;
    if (this.levelled) {
      const c = dot(m, this.s.g) / Math.sqrt(dot(m, m) * dot(this.s.g, this.s.g));
      if (Math.acos(Math.max(-1, Math.min(1, c))) > MOVED_DEG * D2R) {       // steeper than any normal stop
        if (++this.off >= MOVED_S * 2) this.forget();
        return;
      }
    }
    this.off = 0;
    if (this.s.n >= MAX_N) { this.s.n /= 2; for (let i = 0; i < 3; i++) this.s.g[i] /= 2; }
    this.s.n += 0.5;
    for (let i = 0; i < 3; i++) this.s.g[i] += m[i] * 0.5;
    this.solve();
  }

  feedGps(x: GpsV) {
    const p = this.gps[this.gps.length - 1];
    if (p && x.t <= p.t) this.gps = [];
    this.gps.push(x);
    if (this.gps.length > 40) this.gps.shift();
    if (x.t - this.evalAt < 0.9 / PER_S || !this.levelled || Number.isNaN(this.bias[0])) return;
    let j = this.gps.length - 1;
    while (j >= 0 && x.t - this.gps[j].t < 0.95) j--;
    if (j < 0) return;
    const g = this.gps.slice(j), a = g[0], dt = x.t - a.t;
    this.evalAt = x.t;
    if (dt > 1.3 || g.some((q) => !q.ok || q.v < MIN_V)) return;
    // the sensor's newest reading arrives with the GPS message, so it covers this window
    let n = 0; const m: V3 = [0, 0, 0];
    for (const q of this.buf) if (q.t >= a.t && q.t <= x.t) { n++; for (let i = 0; i < 3; i++) m[i] += q.a[i]; }
    if (n < 60 * dt) return;
    const mid = g.reduce((b, q) => (Math.abs(q.t - (a.t + x.t) / 2) < Math.abs(b.t - (a.t + x.t) / 2) ? q : b));
    const h0 = a.hdg * D2R, h1 = x.hdg * D2R, hc = mid.hdg * D2R;
    const an = (x.v * Math.cos(h1) - a.v * Math.cos(h0)) / dt, ae = (x.v * Math.sin(h1) - a.v * Math.sin(h0)) / dt;
    const gx = an * Math.cos(hc) + ae * Math.sin(hc), gy = an * Math.sin(hc) - ae * Math.cos(hc);      // forward, left
    const f = mul(this.lev, [m[0] / n, m[1] / n, m[2] / n]);
    const zg = Math.hypot(gx, gy), zi = Math.hypot(f[0], f[1]);
    if (zg < MIN_ACC || zi < MIN_ACC / 2) return;
    // sums for a rotation fitted with an offset: a slope or a sensor offset must not turn the result
    const add = [gx * f[0] + gy * f[1], gy * f[0] - gx * f[1], gx, gy, f[0], f[1], zg * zg, zi * zi, 1];
    const y = this.s.y, old = y[8] > 6000 ? 0.5 : 1;
    for (let i = 0; i < 9; i++) y[i] = y[i] * old + add[i];
    this.s.pairs++;
    this.solve();
  }

  private solve() {
    this.lev = levelling(this.s.g);
    const [cr, ci, gr, gi, ir, ii, gg, ii2, n] = this.s.y;
    this.yawStd = NaN; this.R = this.lev;
    if (n < 20) return;
    const re = cr - (gr * ir + gi * ii) / n, im = ci - (gi * ir - gr * ii) / n;
    const G = gg - (gr * gr + gi * gi) / n, I = ii2 - (ir * ir + ii * ii) / n;
    if (!(G > 0 && I > 0)) return;
    const rho = Math.min(0.999999, Math.hypot(re, im) / Math.sqrt(G * I));
    if (!(rho > 0)) return;
    this.yawStd = Math.sqrt((1 - rho * rho) / (2 * rho * rho * Math.max(1, n / (PER_S * CORR_S)))) / D2R;
    this.R = mm(rotZ(Math.atan2(im, re)), this.lev);
  }
}

function valid(s: MountState) {
  return Array.isArray(s.g) && s.g.length === 3 && Array.isArray(s.y) && s.y.length === 9 && [...s.g, ...s.y, s.n, s.pairs].every(Number.isFinite);
}
