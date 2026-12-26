// GPS and motion sensor put together.
//
// The GPS knows the speed without drift but only 10 to 18 times a second, late, and not at all under a bridge.
// The sensor feels every change at once, 94 times a second, but adds up its own errors. So the sensor carries
// the speed from one GPS reading to the next, and each GPS reading corrects it (a Kalman filter).
//   Nav     live: speed, g, heading and place, also through short GPS gaps
//   refine  afterwards: the speed trace of one run, using the readings on both sides of every moment
import type { LatLon, Sample } from './types.ts';
import { angDiff, fromLocal, toLocal } from './geo.ts';
import { interp } from './trace.ts';
import { dot, Mount, mul, type Imu, type M3, type V3 } from './mount.ts';

const D2R = Math.PI / 180;
export const LATENCY = 0.05;          // s from the moment a GPS reading is about to the board getting it, until measured
const Q_V = 0.03, Q_B = 0.03;         // how fast the sensor's speed and its offset may stray, per root second
const G0 = 9.80665, LINGER = 0.5;     // s a GPS speed error lasts: readings closer together than that are not independent
/** How far a GPS speed may be off, squared, for one of `hz` readings a second. */
const speedVar = (sacc: number, hz: number) => Math.max(0.04, 0.5 * sacc) ** 2 * Math.max(1, Math.min(10, 2 * LINGER * hz));
const DELAY_SD = 0.03;                // s: how far off the known GPS delay may well be
export const BRIDGE_S = 10;           // s without GPS that the sensor may fill in

/** Board clock (micros) to GPS time. The least delay seen lately is the steadiest. */
export class Clock {
  private wraps = 0;
  private lastUs = NaN;
  private off: { s: number; min: number }[] = [];
  /** Continuous board time, s. */
  private secs(us: number) {
    if (us < this.lastUs - 2 ** 31) this.wraps++;                        // wraps every 71 minutes
    const late = us > this.lastUs + 2 ** 31 && this.wraps > 0;           // an older line just after a wrap
    if (!late) this.lastUs = us;
    return (us + (this.wraps - (late ? 1 : 0)) * 2 ** 32) / 1e6;
  }
  /** A GPS line stamped `us` was about time `t`. True when the clock had to start again. */
  feed(us: number, t: number): boolean {
    const b = this.secs(us), o = b - t, s = Math.floor(b), l = this.off[this.off.length - 1];
    const jump = !!l && Math.abs(o - this.min()) > 1;
    if (jump) this.off = [];
    const e = this.off[this.off.length - 1];
    if (e && e.s === s) e.min = Math.min(e.min, o); else this.off.push({ s, min: o });
    while (this.off.length > 20) this.off.shift();
    return jump;
  }
  private min() { let m = Infinity; for (const x of this.off) if (x.min < m) m = x.min; return m; }
  get ok() { return this.off.length > 0; }
  /** GPS time of a sensor reading. */
  at(us: number, latency: number) { return this.secs(us) - this.min() + latency; }
}

interface St { t: number; v: number; b: number; p00: number; p01: number; p11: number; h: number; e: number; n: number; pp: number }

export class Nav {
  readonly mount: Mount;
  latency = LATENCY;
  /** Forward and leftward g, smoothed. */
  gLon = 0; gLat = 0;
  /** Seconds since GPS last corrected it. */
  age = Infinity;
  private core: St | null = null;        // at the newest GPS reading
  private live: St | null = null;        // carried on to the newest sensor reading
  private buf: Imu[] = [];
  private o: LatLon = [0, 0];
  private goodT = NaN;
  private hz = 10;
  private gpsT = NaN;
  constructor(mount: Mount) { this.mount = mount; }

  reset() { this.core = this.live = null; this.buf = []; this.age = Infinity; this.gLon = this.gLat = 0; this.goodT = NaN; this.mount.restart(); }
  get imuT() { return this.buf.length ? this.buf[this.buf.length - 1].t : NaN; }
  /** The sensor may be used for speed. */
  get ready() { return this.mount.ready && !!this.live; }
  get speed() { return this.mount.still ? 0 : this.live ? Math.max(0, this.live.v) : NaN; }
  get still() { return this.mount.still; }

  private step(s: St, x: Imu) {
    const dt = Math.min(0.05, x.t - s.t);
    s.t = x.t;
    if (dt <= 0) return;
    const f = mul(this.mount.R, x.a), g = this.mount.bias, w = mul(this.mount.R, [x.g[0] - (g[0] || 0), x.g[1] - (g[1] || 0), x.g[2] - (g[2] || 0)]);
    const v0 = s.v;
    if (this.mount.ready) {
      // when the nose rises, by squatting or on a slope, gravity looks like acceleration: the gyro feels it rise
      s.b -= G0 * w[1] * D2R * dt;
      s.v += (f[0] - s.b) * dt;
      s.p00 += -2 * dt * s.p01 + dt * dt * s.p11 + Q_V * Q_V * dt; s.p01 -= dt * s.p11; s.p11 += Q_B * Q_B * dt;
      if (s.v < 0) s.v = 0;
    }
    s.h -= w[2] * dt;                                        // compass heading grows to the right
    const d = ((v0 + s.v) / 2) * dt;
    s.e += d * Math.sin(s.h * D2R); s.n += d * Math.cos(s.h * D2R);
    s.pp += 0.3 * dt;
  }

  feedImu(x: Imu) {
    const l = this.buf[this.buf.length - 1];
    if (l && (x.t < l.t - 0.5 || x.t > l.t + 0.5)) { this.buf = []; this.core = this.live = null; }
    if (l && x.t <= l.t && this.buf.length) return;
    this.buf.push(x);
    if (this.buf.length > 150) this.buf.splice(0, 50);
    this.mount.feedImu(x);
    if (this.live) {
      this.step(this.live, x);
      const f = mul(this.mount.R, x.a), k = 0.12;            // about 0.1 s of smoothing
      this.gLon += k * ((this.mount.ready ? f[0] - this.live.b : 0) / 9.80665 - this.gLon);
      const w = dot(this.mount.R[2], x.g.map((q, i) => q - (this.mount.bias[i] || 0)) as V3) * D2R;
      this.gLat += k * ((w * this.speed) / 9.80665 - this.gLat);
      if (this.still) { this.gLon *= 0.8; this.gLat *= 0.8; }
    }
  }

  /** Every GPS line, with or without a fix. */
  feedGps(s: Sample) {
    const ok = s.fix >= 3 && s.sacc <= 1, gap = s.t - this.gpsT;
    this.gpsT = s.t;
    if (gap > 0.02 && gap < 0.5) this.hz += 0.1 * (1 / gap - this.hz);
    this.mount.feedGps({ t: s.t, ok: s.fix >= 3 && s.sacc <= 0.5, v: s.v, hdg: s.hdg, sacc: s.sacc });
    if (!this.buf.length || s.t - this.imuT > 0.3) { this.core = this.live = null; return; }      // no sensor
    let c = this.core;
    if (ok && (!c || !(s.t - this.goodT < BRIDGE_S))) {
      this.o = [s.lat, s.lon];
      c = { t: s.t, v: s.v, b: this.accel0(), p00: 0.25, p01: 0, p11: 0.25, h: s.hdg, e: 0, n: 0, pp: 25 };
    }
    if (!c) return;
    for (const x of this.buf) if (x.t > c.t && x.t <= s.t) this.step(c, x);
    if (this.mount.still) { this.fix(c, 0, 0.0004); }
    else if (ok) {
      const R = speedVar(s.sacc, this.hz);
      if (!this.mount.ready) c.v = s.v;
      else if ((s.v - c.v) ** 2 > 36 * (c.p00 + R)) { c.v = s.v; c.p00 = 0.25; c.p01 = 0; c.p11 = 0.25; }      // something is off: start over
      else this.fix(c, s.v, R);
      if (s.v > 3) c.h += angDiff(s.hdg, c.h) * Math.min(1, 0.1 + 3 / s.v / 10);
    }
    if (ok && !this.mount.still) {
      const [e, n] = toLocal(s.lat, s.lon, this.o[0], this.o[1]), k = Math.max(0.05, c.pp / (c.pp + Math.max(1, s.hacc) ** 2 * 4));
      const far = Math.hypot(e - c.e, n - c.n) > 20 + 3 * s.hacc;
      c.e += (far ? 1 : k) * (e - c.e); c.n += (far ? 1 : k) * (n - c.n); c.pp *= 1 - k;
      if (Math.hypot(c.e, c.n) > 20000) { this.o = fromLocal(c.e, c.n, this.o[0], this.o[1]); c.e = c.n = 0; }
    }
    if (ok) this.goodT = s.t;
    this.age = s.t - this.goodT;
    this.core = c;
    const l = { ...c };
    for (const x of this.buf) if (x.t > c.t) this.step(l, x);
    this.live = l;
  }
  private accel0() { let a = 0; for (const x of this.buf) a += mul(this.mount.R, x.a)[0]; return this.mount.still && this.buf.length ? a / this.buf.length : 0; }
  private fix(c: St, v: number, R: number) {
    const y = v - c.v, S = c.p00 + R, k0 = c.p00 / S, k1 = c.p01 / S;
    c.v += k0 * y; c.b += k1 * y;
    c.p11 -= k1 * c.p01; c.p01 -= k0 * c.p01; c.p00 -= k0 * c.p00;
    if (c.v < 0) c.v = 0;
  }

  /** Where and how fast without GPS, for a short gap; null when it can't be told. fix 1 = worked out, not measured. */
  bridge(s: Sample): Sample | null {
    const c = this.core;
    if (!c || !this.mount.ready || !(this.age > 0 && this.age <= BRIDGE_S)) return null;
    const [lat, lon] = fromLocal(c.e, c.n, this.o[0], this.o[1]);
    return { ...s, lat, lon, v: this.mount.still ? 0 : c.v, hdg: ((c.h % 360) + 360) % 360, vd: NaN, hacc: 3 + this.age * 1.5, sacc: 0.1 + 0.1 * this.age, fix: 1 };
  }
}

// ---------------------------------------------------------------------------
// One finished run
// ---------------------------------------------------------------------------
export interface Refined { samples: Sample[]; latency: number; rms: number }

/** Forward-backward filter: speed at every sensor reading. `z[i]` = GPS speed belonging to step i, NaN if none. */
function smooth(t: number[], f: number[], z: number[], r: number[], b0: number): { v: number[]; cost: number; rss: number } {
  const n = t.length, v = new Array<number>(n), b = new Array<number>(n), P = new Array<[number, number, number]>(n);
  const pv = new Array<number>(n), pb = new Array<number>(n), Q = new Array<[number, number, number]>(n);
  let x = Number.isNaN(z[0]) ? 0 : z[0], o = b0, p0 = 1, p1 = 0, p2 = 0.25, cost = 0, rss = 0;
  for (let i = 0; i < n; i++) {
    if (i) {
      const dt = t[i] - t[i - 1];
      x += ((f[i] + f[i - 1]) / 2 - o) * dt;
      p0 += -2 * dt * p1 + dt * dt * p2 + Q_V * Q_V * dt; p1 -= dt * p2; p2 += Q_B * Q_B * dt;
    }
    pv[i] = x; pb[i] = o; Q[i] = [p0, p1, p2];
    if (!Number.isNaN(z[i])) {
      const y = z[i] - x, S = p0 + r[i], k0 = p0 / S, k1 = p1 / S;
      if (i) cost += (y * y) / S + Math.log(S);
      x += k0 * y; o += k1 * y; p2 -= k1 * p1; p1 -= k0 * p1; p0 -= k0 * p0;
    }
    v[i] = x; b[i] = o; P[i] = [p0, p1, p2];
  }
  for (let i = n - 2; i >= 0; i--) {
    const dt = t[i + 1] - t[i], [a0, a1, a2] = P[i], [q0, q1, q2] = Q[i + 1], det = q0 * q2 - q1 * q1;
    if (!(det > 1e-18)) continue;
    const m00 = a0 - dt * a1, m01 = a1, m10 = a1 - dt * a2, m11 = a2;       // P F'
    const dv = v[i + 1] - pv[i + 1], db = b[i + 1] - pb[i + 1];
    const u = (q2 * dv - q1 * db) / det, w = (q0 * db - q1 * dv) / det;
    v[i] += m00 * u + m01 * w; b[i] += m10 * u + m11 * w;
  }
  for (let i = 0; i < n; i++) if (!Number.isNaN(z[i])) rss += (z[i] - v[i]) ** 2;
  return { v, cost, rss };
}

/**
 * The speed trace of one run at 47 readings a second, from the GPS and the sensor together. Null when the two don't
 * agree or something is missing: then the GPS alone is used, as before.
 * `gyro`: its offset as learned while parked. `imu` times use `latency`; the run itself shows what it really was (only the right one makes both fit).
 */
export function refine(gps: readonly Sample[], imu: readonly Imu[], R: M3, latency: number, gyro: V3 = [NaN, NaN, NaN]): Refined | null {
  if (gps.length < 8) return null;
  const a = gps[0].t, z = gps[gps.length - 1].t;
  for (let i = 1; i < gps.length; i++) if (gps[i].t - gps[i - 1].t > 1 || gps[i].fix < 3) return null;
  if ((gps.length - 1) / (z - a) < 5) return null;
  const x = imu.filter((q) => q.t >= a - 0.2 && q.t <= z + 0.2);
  if (x.length < 50 || x[0].t > a + 0.05 || x[x.length - 1].t < z - 0.15) return null;
  for (let i = 1; i < x.length; i++) if (x[i].t - x[i - 1].t > 0.05) return null;
  const raw = x.map((q) => dot(R[0], q.a)), t0 = x.map((q) => q.t), hz = (gps.length - 1) / (z - a);

  // standing still before the launch or after the stop: the speed there is known exactly
  const quiet = stillSpans(gps, x, raw);
  // The nose rises when the car squats or the road climbs, and gravity then looks like acceleration. The gyro
  // tells how far it rose, once its own offset is taken off: as learned while parked, or from before the launch.
  // Not from after a stop: the car still rocks then.
  const learned = dot(R[1], gyro), w = x.map((q) => dot(R[1], q.g)), w0 = Number.isFinite(learned) ? learned : quiet?.spans[0][0] === 0 ? mean(w, quiet.spans[0]) : NaN;
  let nose = 0;
  const lift = w.map((q, i) => { if (i && !Number.isNaN(w0)) nose -= ((q + w[i - 1]) / 2 - w0) * D2R * (t0[i] - t0[i - 1]); return nose; });
  const base = quiet ? mean(lift, quiet.spans[0]) : 0, f = raw.map((q, i) => q - G0 * Math.sin(lift[i] - base));
  const go = (shift: number) => {
    const t = t0.map((q) => q + shift), zz = new Array<number>(t.length).fill(NaN), r = new Array<number>(t.length).fill(1);
    let i = 0;
    for (const s of gps) {
      while (i < t.length - 1 && Math.abs(t[i + 1] - s.t) <= Math.abs(t[i] - s.t)) i++;
      if (Math.abs(t[i] - s.t) > 0.02) continue;
      // bring the reading to the sensor's moment with the acceleration felt there
      const n = f.length, k = Math.max(0, Math.min(n - 1, i));
      zz[i] = s.v + (f[k] - (quiet?.f0 ?? 0)) * (t[i] - s.t); r[i] = speedVar(s.sacc, hz);
    }
    if (quiet) for (const [p, q] of quiet.spans) for (let k = p; k <= q; k++) { zz[k] = 0; r[k] = 1e-5; }
    return { t, ...smooth(t, f, zz, r, quiet?.f0 ?? 0) };
  };
  // the delay that makes both agree best: coarse, then fine. Bounded to what a receiver can do. A gentle run says
  // little about it, and then what is already known counts more.
  let best = 0, cost = Infinity;
  const attempt = (d: number) => { if (latency + d < 0 || latency + d > 0.2) return; const c = go(d).cost + (d / DELAY_SD) ** 2; if (c < cost) { cost = c; best = d; } };
  const range = gps.reduce((m, s) => Math.max(m, s.v), 0) - gps.reduce((m, s) => Math.min(m, s.v), Infinity);
  if (range > 5) {
    for (let d = -0.2; d <= 0.2001; d += 0.02) attempt(d);
    for (const w of [0.01, 0.005, 0.0025]) { const c = best; attempt(c - w); attempt(c + w); }
  }
  const s = go(best), rms = Math.sqrt(s.rss / Math.max(1, gps.length));
  const sacc = gps.map((q) => q.sacc).sort((p, q) => p - q)[gps.length >> 1];
  if (!(rms < Math.max(0.15, 0.7 * sacc))) return null;
  if (range > 5 && !(Math.abs(agreement(gps, s.t, f) - 1) < 0.12)) return null;         // mounted differently than learned

  const gt = gps.map((q) => q.t), col = (k: 'lat' | 'lon' | 'alt' | 'vd') => { const y = gps.map((q) => q[k]); return (t: number) => interp(gt, y, t); };
  const hu: number[] = []; gps.forEach((q, i) => hu.push(i ? hu[i - 1] + angDiff(q.hdg, gps[i - 1].hdg) : q.hdg));
  const lat = col('lat'), lon = col('lon'), alt = col('alt'), vd = col('vd'), out: Sample[] = [];
  // every other reading is plenty, but the moments it left and came to rest are kept exactly
  const edge = new Set(quiet?.spans.flat()), stands = (i: number) => !!quiet && quiet.spans.some(([p, q]) => i >= p && i <= q);
  let j = 0;
  for (let i = 0; i < s.t.length; i++) {
    const t = s.t[i];
    if (t < a || t > z || (i % 2 && !edge.has(i))) continue;
    while (j < gps.length - 1 && gt[j] < t) j++;
    out.push({ ...gps[j], t, lat: lat(t), lon: lon(t), alt: alt(t), vd: vd(t), hdg: ((interp(gt, hu, t) % 360) + 360) % 360, v: stands(i) ? 0 : Math.max(0.001, s.v[i]) });
    // it left somewhere between the last calm reading and the next one: halfway is the best guess
    if (quiet && i === quiet.spans[0][1] && i + 1 < s.t.length && s.t[i + 1] < z) out.push({ ...out[out.length - 1], t: (t + s.t[i + 1]) / 2 });
  }
  return { samples: out, latency: latency + best, rms };
}

const mean = (a: number[], [i, j]: [number, number]) => { let s = 0; for (let k = i; k <= j; k++) s += a[k]; return s / (j - i + 1); };
/** Speed gained over 0.7 s stretches, sensor against GPS: 1 when the sensor's forward axis is right. */
function agreement(gps: readonly Sample[], t: number[], f: number[]): number {
  const V = [0];
  for (let i = 1; i < t.length; i++) V.push(V[i - 1] + ((f[i] + f[i - 1]) / 2) * (t[i] - t[i - 1]));
  let n = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0, j = 0;
  for (let i = 0; i < gps.length; i++) {
    while (j < i && gps[i].t - gps[j + 1].t >= 0.7) j++;
    const dt = gps[i].t - gps[j].t;
    if (dt < 0.6) continue;
    const x = (interp(t, V, gps[i].t) - interp(t, V, gps[j].t)) / dt, y = (gps[i].v - gps[j].v) / dt;
    n++; mx += x; my += y; xx += x * x; xy += x * y; yy += y * y;
  }
  if (n < 5) return NaN;
  const cx = xx - (mx * mx) / n, cy = yy - (my * my) / n, c = xy - (mx * my) / n;
  return c > 0 && c * c > 0.8 * cx * cy ? Math.sqrt(cx / cy) : NaN;
}

/** Index ranges in which the sensor feels nothing change while the GPS says the car stands. */
function stillSpans(gps: readonly Sample[], x: readonly Imu[], f: number[]): { spans: [number, number][]; f0: number } | null {
  const calm = (from: number, to: number) => gps.filter((s) => s.t >= from && s.t <= to).every((s) => s.v < Math.max(0.5, 3 * s.sacc));
  const spans: [number, number][] = [];
  let f0 = NaN;
  for (const end of [false, true]) {
    const at = (k: number) => (end ? f.length - 1 - k : k);
    let n = 0;                                               // how much of the first (last) stretch the GPS calls standing
    while (n < f.length && calm(Math.min(x[at(0)].t, x[at(n)].t), Math.max(x[at(0)].t, x[at(n)].t))) n += 10;
    n = Math.min(n, f.length);
    if (n < 50) continue;
    const w = Math.max(35, Math.min(60, n - 25)), head = Array.from({ length: w }, (_, k) => f[at(k)]);
    const m = head.reduce((p, q) => p + q, 0) / w, sd = Math.sqrt(head.reduce((p, q) => p + (q - m) ** 2, 0) / w);
    if (sd > 0.6) continue;
    // moving once a short mean leaves the resting value and stays away; then back to where it left
    const lim = Math.max(0.25, 3.5 * sd), mean = (k: number) => { let s = 0; for (let i = 0; i < 4; i++) s += f[at(Math.min(f.length - 1, k + i))]; return s / 4 - m; };
    let k = w - 1;
    while (k < f.length - 12 && !(Math.abs(mean(k)) > lim && Math.abs(mean(k + 4)) > lim && Math.abs(mean(k + 8)) > lim)) k++;
    if (k >= f.length - 12) k = f.length - 1; else k += 6;           // surely moving here: walk back to the last calm reading
    const tiny = Math.max(0.06, 2 * sd / 2);
    while (k > w - 1 && Math.abs(f[at(k)] - m) > tiny) k--;
    const e = end ? [at(k), f.length - 1] : [0, k];
    spans.push(e as [number, number]);
    if (Number.isNaN(f0)) f0 = m;
  }
  return spans.length ? { spans, f0 } : null;
}
