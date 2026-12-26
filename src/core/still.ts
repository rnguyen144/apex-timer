// Position for the map. Even parked, a GPS position wanders by metres as satellite signals bounce off
// walls and cars, while its Doppler speed stays near zero. So: hold the position while the speed says
// the car isn't moving. Timing never uses this; it works on the raw samples.
import type { LatLon, Sample } from './types.ts';
import { distM } from './geo.ts';

const GO = 0.5, GO_MAX = 1.5;      // m/s that counts as moving; higher when the receiver is unsure of its speed
const GO_S = 0.5, STOP_S = 1;      // s it has to last
const AWAY_MIN = 20, AWAY_MAX = 60;  // m from the held place: it is wrong, whatever the speed says
const AWAY_S = 5;
const PARK_S = 90;                 // s: when the sensor says parked, only the average of this long may move the car
const WANDER_S = 60;               // s of parked positions the wander is taken from

export class StillFilter {
  at: LatLon | null = null;        // where to draw the car
  still = false;
  hdg = 0;                         // direction of travel, kept while parked
  /** How far the raw position has strayed while parked, m (95 % of the last minute); NaN when unknown. */
  wander = NaN;
  private since = NaN;             // how long the speed has disagreed with `still`
  private away = NaN;
  private last = NaN;
  private dev: { t: number; d: number }[] = [];
  private devAt = 0;
  private acc = Infinity;          // the receiver's own error figure for the held place, m
  private sum = { t: 0, w: 0, lat: 0, lon: 0 };

  reset() { this.acc = Infinity; this.sum = { t: 0, w: 0, lat: 0, lon: 0 }; this.at = null; this.still = false; this.wander = this.since = this.away = this.last = NaN; this.dev = []; }

  /** `parked`: the motion sensor feels no movement at all, whatever the GPS thinks. */
  feed(s: Sample, parked = false) {
    if (s.fix < 2) { this.since = this.away = NaN; return; }
    const p: LatLon = [s.lat, s.lon], go = Math.min(GO_MAX, Math.max(GO, 2 * s.sacc)), moving = !parked && s.v > go;
    if (parked && !this.still && this.at) { this.still = true; this.since = this.away = NaN; this.dev = []; this.wander = NaN; }
    if (s.t - this.last > 10) this.reset();              // lost for a while: it can be anywhere now
    this.last = s.t;
    if (!this.at) { this.at = p; this.acc = s.hacc; this.hdg = s.hdg; }

    if (moving === this.still) {                         // the speed disagrees with what we think
      if (Number.isNaN(this.since)) this.since = s.t;
      if (s.t - this.since >= (this.still ? GO_S : STOP_S)) { this.still = !this.still; this.since = this.away = NaN; this.dev = []; this.wander = NaN; }
    } else this.since = NaN;

    if (!this.still || !parked) this.sum = { t: 0, w: 0, lat: 0, lon: 0 };
    if (!this.still) { this.at = p; this.acc = s.hacc; if (moving) this.hdg = s.hdg; return; }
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
