// How the board sits in the car, learned while driving. After MountLearner in XIAO-C6-GPS-IMU's viewer.
//  1. Up: at a stop the sensor feels only gravity, but the road there may be steep. So stops only make the start. Then
//     driving counts more: hills average out over a drive, and the car turns about its own upright whatever the road does.
//     This matters: with "up" 5 degrees off, a 90 degree turn looks like the nose rising by up to 8.
//  2. Forward: speeding up and braking as GPS sees them, and turning as the gyro sees it (GPS speed times turn rate),
//     are matched with what the sensor felt. Not the GPS heading: in town it jumps about, and shows turns nobody made.
// Vehicle axes: x forward, y left, z up. It relearns when the board has been moved.
export type V3 = [number, number, number];
export type M3 = [V3, V3, V3];
/** One reading of the motion sensor: m/s2 and deg/s, sensor axes; t in GPS seconds. */
export interface Imu { t: number; a: V3; g: V3 }
export interface GpsV { t: number; ok: boolean; v: number; hdg: number; sacc: number }
/** `g`: sum of the readings of gravity, `n`: their weight; `up`: 1 when they come from driving too, not only from stops. `y`: the five sums the forward direction comes from. `best`: the most it ever showed as learned. `bias`: the gyro's offset. */
export interface MountState { g: V3; n: number; y: number[]; pairs: number; best?: number; bias?: V3; up?: number }

const D2R = Math.PI / 180;
const fresh = (): MountState => ({ g: [0, 0, 0], n: 0, y: [0, 0, 0, 0, 0], pairs: 0, best: 0, up: 1 });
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

const ZERO_S = 5;                      // still seconds before the tilt counts, and the most that one stop counts for
// Weights against a stop's, from how far each was off in real drives on hills: a stop 4 deg, 20 s of driving 3.5, a 90 deg turn 2.5
const DRIVE_W = 0.33, TURN_W = 13 / 90, TURN_MIN = 40;      // per second, per degree; degrees turned
const STEEP_DEG = 13, MOVED_S = 5;     // no road is steeper: tilt this far off for this many still seconds, the board was moved
const MOVED_DEG = 6, MEAN_S = 60;      // the same from the average over about this long a drive
const MIN_V = 2, MIN_ACC = 0.6;        // m/s, m/s2: below these there is too little to compare
const PER_S = 10, CORR_S = 6;          // comparisons a second; their errors are shared over about 6 s
const YAW_OK = 3, YAW_LOST = 5;        // deg (one sigma): sure enough to use, and too unsure to go on using
const MIN_PAIRS = 100;
const SLOW_S = 10;                     // s: changes slower than this count as hill, not as driving
const MAX_N = 600;                     // weight remembered: about 20 minutes of driving

export class Mount {
  R: M3 = I3;
  /** Gyro offset, deg/s, sensor axes. From last time, until the first still second measures it anew. NaN when never measured. */
  bias: V3 = [NaN, NaN, NaN];
  private biasNow = false;             // measured since the app opened
  /** Nothing moves: the sensor says so by itself, without GPS. */
  still = false;
  yawStd = NaN;                        // deg
  /** How much the last second shook, m/s2: walking with the board gives 1 or more, a parked car 0.5 at most. */
  shake = 0;
  onReset: () => void = () => {};
  private s: MountState = fresh();
  private sure = false;
  private slow = [0, 0, 0, 0];         // forward and left as GPS and gyro have it, and the sensor's two level axes: lately
  private slowT = NaN;
  private rest: V3 = [0, 0, 0];         // what it felt while still
  private block: Imu[] = [];
  private buf: Imu[] = [];
  private gps: GpsV[] = [];
  private jolt = 0.3;
  private evalAt = -Infinity;
  private off = 0;
  private stop = 0;                    // still seconds counted at this stop
  private turn: V3 = [0, 0, 0];        // degrees turned about each axis in this bend
  private mean: V3 = [0, 0, 0];        // gravity felt on the last stretch driven, and for how many seconds
  private meanS = 0;
  private rolling = false;             // GPS last said the car was driving
  private lev: M3 = I3;

  constructor(state?: MountState | null) {
    if (!state || !valid(state)) return;
    const few = state.up ? 1 : Math.min(1, (2 * ZERO_S) / Math.max(1e-9, state.n));      // from stops only: soon outweighed
    this.s = { ...fresh(), g: state.g.map((q) => q * few) as V3, n: state.n * few };      // nine sums: from version 1, spoiled by GPS headings; its tilt is good
    if (state.y.length === 5) Object.assign(this.s, { y: [...state.y], pairs: state.pairs, best: state.best || 0 });
    if (state.bias?.length === 3 && state.bias.every(Number.isFinite)) this.bias = [...state.bias];
    this.sure = this.s.best === 1;                                         // was in use: goes on unless it is really lost
    this.solve();
  }
  get state(): MountState { return Number.isNaN(this.bias[0]) ? this.s : { ...this.s, bias: this.bias }; }
  get levelled() { return this.s.n >= ZERO_S; }
  get ready() { return this.levelled && this.sure; }
  /** 0 to 1, for showing how far the learning is. Doesn't fall in a stretch of poor GPS; starts over when the board was moved. */
  get progress() { return this.ready ? 1 : Math.max(this.s.best || 0, this.now()); }
  private now() { return Math.min(0.99, 0.1 * Math.min(1, this.s.n / ZERO_S) + 0.9 * Math.min(this.s.pairs / MIN_PAIRS, Number.isFinite(this.yawStd) ? (YAW_OK / this.yawStd) ** 2 : 0)); }
  private judge() {
    const was = this.sure;
    this.sure = this.levelled && this.s.pairs >= MIN_PAIRS && this.yawStd < (was ? YAW_LOST : YAW_OK);
    this.s.best = this.sure ? 1 : was ? this.now() : Math.max(this.s.best || 0, this.now());
  }
  forget() { this.s = fresh(); this.sure = false; this.off = this.stop = this.meanS = 0; this.mean = [0, 0, 0]; this.turn = [0, 0, 0]; this.solve(); this.onReset(); }
  /** The clock jumped: what is stored of the last second is no use. */
  restart() { this.block = []; this.buf = []; this.gps = []; this.evalAt = -Infinity; this.slowT = NaN; this.turn = [0, 0, 0]; this.still = false; this.shake = 0; }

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
    if (!this.still) { this.off = 0; if (fast) this.drive(m, w, gps.v); return; }
    this.rolling = false;
    this.rest = m; this.jolt = Math.max(0.3, 3 * sa);
    const k = this.biasNow ? 0.1 : 1; this.biasNow = true;
    this.bias = w.map((x, i) => (k === 1 ? x : this.bias[i] + k * (x - this.bias[i]))) as V3;
    if (this.levelled && this.tilt(m) > STEEP_DEG) {
      if (++this.off >= MOVED_S * 2) this.forget();
      return;
    }
    this.off = 0;
    if (this.stop < ZERO_S) { this.stop += 0.5; this.up(m, 0.5); }
  }

  /** Degrees between a reading and what counts as up. */
  private tilt(m: V3) { return Math.acos(Math.max(-1, Math.min(1, dot(m, this.s.g) / Math.sqrt(dot(m, m) * dot(this.s.g, this.s.g))))) / D2R; }
  private up(m: V3, weight: number) {
    if (this.s.n >= MAX_N) { this.s.n /= 2; for (let i = 0; i < 3; i++) this.s.g[i] /= 2; }
    this.s.n += weight;
    for (let i = 0; i < 3; i++) this.s.g[i] += m[i] * weight;
    this.solve();
  }

  /** Half a second of driving: `m` and `w` are what the last second felt like. */
  private drive(m: V3, w: V3, v: number) {
    if (v > 3) this.stop = 0;
    if (!this.levelled || Number.isNaN(this.bias[0])) return;
    if (v > MIN_V * 2) {                                                   // speeding up and braking between equal speeds cancel out
      this.meanS += 0.5;
      const k = 0.5 / Math.min(MEAN_S, this.meanS);
      for (let i = 0; i < 3; i++) this.mean[i] += k * (m[i] - this.mean[i]);
      if (this.meanS >= MEAN_S && this.tilt(this.mean) > MOVED_DEG) { this.forget(); return; }
      this.up(m, DRIVE_W * 0.5);
    }
    const q = w.map((x, i) => x - this.bias[i]) as V3, T = this.turn;
    if (Math.sqrt(dot(q, q)) > 4 && dot(q, T) >= 0) { for (let i = 0; i < 3; i++) T[i] += q[i] * 0.5; return; }
    const deg = Math.sqrt(dot(T, T));
    if (deg > TURN_MIN) {
      const k = ((dot(T, this.s.g) < 0 ? -1 : 1) * 9.80665) / deg, u = T.map((x) => x * k) as V3;
      if (this.tilt(u) < STEEP_DEG) this.up(u, TURN_W * Math.min(120, deg));
    }
    this.turn = [0, 0, 0];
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
    let n = 0; const m: V3 = [0, 0, 0], w: V3 = [0, 0, 0];
    for (const q of this.buf) if (q.t >= a.t && q.t <= x.t) { n++; for (let i = 0; i < 3; i++) { m[i] += q.a[i]; w[i] += q.g[i] - this.bias[i]; } }
    if (n < 60 * dt) return;
    const gx = (x.v - a.v) / dt, gy = (g.reduce((b, q) => b + q.v, 0) / g.length) * (dot(this.lev[2], w) / n) * D2R;      // forward, left
    const f = mul(this.lev, [m[0] / n, m[1] / n, m[2] / n]);
    // A hill pulls on the sensor for as long as it lasts and GPS speed doesn't show it: only changes against the last while count.
    // Both sides go through the same filter, so what is left still differs by nothing but the rotation.
    const now = [gx, gy, f[0], f[1]], gap = x.t - this.slowT, k = 1 - Math.exp(-gap / SLOW_S);
    this.slowT = x.t;
    if (!(gap < 3)) { this.slow = now; return; }
    const [px, py, qx, qy] = now.map((v, i) => v - this.slow[i]);
    this.slow = this.slow.map((v, i) => v + k * (now[i] - v));
    const zg = Math.hypot(px, py), zi = Math.hypot(qx, qy);
    if (zg < MIN_ACC || zi < MIN_ACC / 2) return;
    const add = [px * qx + py * qy, py * qx - px * qy, zg * zg, zi * zi, 1];
    const y = this.s.y, old = y[4] > 6000 ? 0.5 : 1;
    for (let i = 0; i < 5; i++) y[i] = y[i] * old + add[i];
    this.s.pairs++;
    this.solve();
  }

  private solve() {
    this.lev = levelling(this.s.g);
    const [re, im, G, I, n] = this.s.y, rho = n >= 20 && G > 0 && I > 0 ? Math.min(0.999999, Math.hypot(re, im) / Math.sqrt(G * I)) : 0;
    this.yawStd = rho > 0 ? Math.sqrt((1 - rho * rho) / (2 * rho * rho * Math.max(1, n / (PER_S * CORR_S)))) / D2R : NaN;
    this.R = rho > 0 ? mm(rotZ(Math.atan2(im, re)), this.lev) : this.lev;
    this.judge();
  }
}

function valid(s: MountState) {
  return Array.isArray(s.g) && s.g.length === 3 && Array.isArray(s.y) && (s.y.length === 5 || s.y.length === 9) && [...s.g, ...s.y, s.n, s.pairs].every(Number.isFinite);
}
