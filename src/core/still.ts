// Position for the map. Timing never uses this; it works on the raw samples.
//
// A GPS position wanders by metres as signals bounce off walls and cars, slowly and in all directions, while the
// speed it measures (Doppler) is good to centimetres a second. So the place on the map follows the speed, and the
// GPS position only pulls it straight, gently. Standing still it is held completely. It is let go as soon as the
// speed adds up to a real movement, about a foot, and that first bit is not lost.
import type { LatLon, Sample } from './types.ts';
import { angDiff, distM, fromLocal, toLocal } from './geo.ts';

const D2R = Math.PI / 180;
const GO_M = 0.3, GO_MAX = 1.8;      // m of movement that count as real
const GO_S = 3.5, GO_SHAKEN_S = 1.5; // or this many seconds of the speed's error; less when the sensor feels steps
const GO_V = 0.3, FORGET_S = 2;      // m/s now; and for how long movement is added up
const STOP_V = 0.25, STOP_S = 1;     // m/s, s: standing again
const PULL_S = 20;                   // s in which the GPS position pulls the place to it; quicker when driving
const AWAY_MIN = 20, AWAY_MAX = 60;  // m from the held place: it is wrong, whatever the speed says
const AWAY_S = 5;
const PARK_S = 90;                   // s: when the sensor says parked, only the average of this long may move the car
const WANDER_S = 60;                 // s of parked positions the wander is taken from

export class StillFilter {
  at: LatLon | null = null;        // where to draw the car
  still = false;
  hdg = 0;                         // direction of travel, kept while parked
  /** How far the raw position has strayed while parked, m (95 % of the last minute); NaN when unknown. */
  wander = NaN;
  private slow = NaN;              // since when the speed has been next to nothing
  private away = NaN;
  private last = NaN;
  private v: [number, number] = [0, 0];     // speed of the reading before, east and north
  private calm: [number, number] = [0, 0];  // the same over half a second: noise points every way and cancels out
  private went: [number, number] = [0, 0];  // movement added up while held, slowly forgotten
  private dev: { t: number; d: number }[] = [];
  private devAt = 0;
  private acc = Infinity;          // the receiver's own error figure for the held place, m
  private sum = { t: 0, w: 0, lat: 0, lon: 0 };

  reset() { this.acc = Infinity; this.sum = { t: 0, w: 0, lat: 0, lon: 0 }; this.at = null; this.still = false; this.wander = this.slow = this.away = this.last = NaN; this.v = [0, 0]; this.calm = [0, 0]; this.went = [0, 0]; this.dev = []; }
  private hold() { this.still = true; this.slow = this.away = NaN; this.went = [0, 0]; this.dev = []; this.wander = NaN; }
  private move(e: number, n: number) { this.at = fromLocal(e, n, this.at![0], this.at![1]); }

  /** `parked`: the motion sensor feels no movement at all, whatever the GPS thinks. `shaken`: it feels walking or a rough road. */
  feed(s: Sample, parked = false, shaken = false) {
    if (s.fix < 1) { this.slow = this.away = NaN; return; }
    const p: LatLon = [s.lat, s.lon];
    if (s.t - this.last > 10) this.reset();              // lost for a while: it can be anywhere now
    const dt = s.t - this.last || 0;
    this.last = s.t;
    const ve = parked ? 0 : s.ve ?? s.v * Math.sin(s.hdg * D2R), vn = parked ? 0 : s.vn ?? s.v * Math.cos(s.hdg * D2R), v = Math.hypot(ve, vn);
    if (!this.at) { this.at = p; this.acc = s.hacc; this.hdg = s.hdg; this.v = [ve, vn]; this.calm = [ve, vn]; return; }
    const de = ((ve + this.v[0]) / 2) * dt, dn = ((vn + this.v[1]) / 2) * dt;
    this.v = [ve, vn];
    const c = this.calm, kc = Math.min(1, dt / 0.5);
    c[0] += kc * (ve - c[0]); c[1] += kc * (vn - c[1]);

    if (!this.still) {
      if (parked) this.hold();
      else {
        if (Math.hypot(...c) >= Math.max(STOP_V, Math.min(0.5, s.sacc))) this.slow = NaN; else if (Number.isNaN(this.slow)) this.slow = s.t;
        if (s.t - this.slow >= STOP_S) this.hold();
      }
    } else if (!parked) {
      const k = Math.exp(-dt / FORGET_S), w = this.went;
      w[0] = w[0] * k + de; w[1] = w[1] * k + dn;
      if (v > Math.max(GO_V, Math.min(1, s.sacc)) && Math.hypot(...w) > Math.max(GO_M, Math.min(GO_MAX, (shaken ? GO_SHAKEN_S : GO_S) * s.sacc))) {
        this.still = false; this.wander = NaN; this.dev = [];
        this.move(w[0] - de, w[1] - dn);                  // what was missed; this step follows below
        this.hdg = Math.atan2(w[0], w[1]) / D2R;
      }
    } else this.went = [0, 0];

    if (!this.still || !parked) this.sum = { t: 0, w: 0, lat: 0, lon: 0 };
    if (!this.still) {
      this.move(de, dn);
      const [e, n] = toLocal(p[0], p[1], this.at[0], this.at[1]), off = Math.hypot(e, n);
      // never faster than the eye would take for real movement, unless it is plainly somewhere else
      if (off > 15 + 3 * s.hacc || s.fix === 1) this.at = p;
      else if (off > 0) { const k = Math.min(1, (dt * (1 + v / 2)) / PULL_S, ((0.1 + 0.3 * v) * dt) / off); this.move(e * k, n * k); }
      this.acc = s.hacc;
      if (v > STOP_V) this.hdg += angDiff(Math.atan2(ve, vn) / D2R, this.hdg) * Math.min(1, (dt * (1 + v * v)) / 1.5);
      return;
    }
    const d = distM(this.at, p);
    if (parked) {
      // Certainly not moving: whatever the GPS does is error. The place itself is only replaced by a clearly
      // better reading (it was held from a poor one) or by a long average.
      const q = this.sum, w = 1 / Math.max(1, s.hacc) ** 2;
      if (!q.w) q.t = s.t;
      q.w += w; q.lat += w * s.lat; q.lon += w * s.lon;
      const mean: LatLon = [q.lat / q.w, q.lon / q.w];
      if (s.hacc < this.acc / 3 && d > 2 * s.hacc) { this.at = p; this.acc = s.hacc; this.sum = { t: 0, w: 0, lat: 0, lon: 0 }; this.dev = []; }
      else if (s.t - q.t > PARK_S && distM(this.at, mean) > AWAY_MIN) { this.at = mean; this.dev = []; }
      this.away = NaN;
    } else
    if (d > Math.min(AWAY_MAX, Math.max(AWAY_MIN, 3 * s.hacc))) {
      if (Number.isNaN(this.away)) this.away = s.t;
      if (s.t - this.away >= AWAY_S) { this.at = p; this.away = NaN; this.dev = []; }
    } else this.away = NaN;
    if (s.t - this.devAt >= 0.5 || s.t < this.devAt) {
      this.devAt = s.t;
      this.dev.push({ t: s.t, d });
      while (s.t - this.dev[0].t > WANDER_S) this.dev.shift();
      const x = this.dev.map((q) => q.d).sort((a, b) => a - b);
      this.wander = x.length >= 10 ? x[Math.floor(x.length * 0.95)] : NaN;
    }
  }
}
