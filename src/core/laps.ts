// Lap timing: gate crossings, sectors, live delta and lap comparison.
import type { Lap, LatLon, Sample, Track } from './types.ts';
import { angDiff, crossGate, distM, gateCentre, makeGate, toLocal } from './geo.ts';
import { cumDist, seek, timeAtDist } from './trace.ts';

const MIN_LAP = 8;      // s: ignores a second crossing right after the first
const MAX_GAP = 1;      // s without data: the lap is kept but marked

/** GPS time at which p -> q crosses the gate, or null. */
export function crossTime(p: Sample, q: Sample, g: Track['start']): number | null {
  const f = crossGate([p.lat, p.lon], [q.lat, q.lon], g);
  if (f === null) return null;
  const dt = q.t - p.t, len = ((p.v + q.v) / 2) * dt;
  return p.t + (len > 0.01 ? timeAtDist(p.v, q.v, dt, f * len) : f * dt);
}

/** A lap as position -> time, for deltas. */
export class RefLap {
  e: number[] = []; n: number[] = []; t: number[] = []; d: number[] = []; hdg: number[] = [];
  readonly time: number;
  private lat0: number; private lon0: number;
  readonly samples: Sample[];
  constructor(samples: Sample[], t0: number, t1: number) {
    this.samples = samples;
    this.time = t1 - t0;
    this.lat0 = samples[0]?.lat ?? 0; this.lon0 = samples[0]?.lon ?? 0;
    const cd = cumDist(samples);
    samples.forEach((s, i) => {
      const [e, n] = toLocal(s.lat, s.lon, this.lat0, this.lon0);
      this.e.push(e); this.n.push(n); this.t.push(s.t - t0); this.d.push(cd[i]); this.hdg.push(s.hdg);
    });
  }
  /** Nearest point of this lap to a position, searched forward from index `from`. */
  locate(lat: number, lon: number, hdg: number, from: number, ahead = 400): { i: number; t: number; d: number; off: number } | null {
    const [x, y] = toLocal(lat, lon, this.lat0, this.lon0);
    let best: { i: number; t: number; d: number; off: number } | null = null;
    const back = Math.max(0, from - 5);
    for (let i = back; i < this.e.length - 1 && this.d[i] - this.d[back] < ahead; i++) {
      const dx = this.e[i + 1] - this.e[i], dy = this.n[i + 1] - this.n[i], L2 = dx * dx + dy * dy;
      if (L2 < 1e-6) continue;
      const f = Math.max(0, Math.min(1, ((x - this.e[i]) * dx + (y - this.n[i]) * dy) / L2));
      const off = Math.hypot(x - this.e[i] - f * dx, y - this.n[i] - f * dy);
      if (best && off >= best.off) continue;
      if (Math.abs(angDiff(hdg, this.hdg[i])) > 90) continue;       // the other side of a hairpin
      best = { i, off, d: this.d[i] + f * (this.d[i + 1] - this.d[i]),
               t: this.t[i] + timeAtDist(this.samples[i].v, this.samples[i + 1].v, this.t[i + 1] - this.t[i], f * (this.d[i + 1] - this.d[i])) };
    }
    return best && best.off < 60 ? best : null;
  }
}

export interface LapEvent { type: 'start' | 'sector' | 'lap'; lap?: Lap; sector?: number; time?: number; best?: boolean }

export class LapTimer {
  laps: Lap[] = [];
  samples: Sample[] = [];
  t0 = NaN;                      // start of the running lap
  sectorTimes: number[] = [];    // finished sectors of the running lap
  ref: RefLap | null = null;
  refFixed = false;              // true: a chosen reference lap, not this session's best
  delta = NaN;
  private secStart = NaN;
  private next = 0;
  private refI = 0;
  private lapFrom = 0;
  private lost = false;
  readonly track: Track;
  private onEvent: (e: LapEvent) => void;
  constructor(track: Track, onEvent: (e: LapEvent) => void = () => {}) { this.track = track; this.onEvent = onEvent; }

  setRef(r: RefLap | null, fixed = true) { this.ref = r; this.refFixed = fixed && !!r; this.refI = 0; this.delta = NaN; }
  get running() { return Number.isFinite(this.t0); }
  get best(): Lap | null { return bestLap(this.laps); }
  elapsed(t: number) { return this.running ? t - this.t0 : NaN; }
  get predicted() { return this.ref && Number.isFinite(this.delta) ? this.ref.time + this.delta : NaN; }

  feed(x: Sample) {
    if (x.fix < 1) { this.lost = true; return; }
    const p = this.samples[this.samples.length - 1], guess = x.fix < 2 || (p && p.fix < 2);      // filled in by the motion sensor
    this.samples.push(x);
    if (!p) return;
    if (x.t - p.t > MAX_GAP) this.lost = true;
    if (x.t - p.t > 10) { this.t0 = NaN; this.delta = NaN; return; }

    // sectors before the finish: one sample step can cross both
    if (this.running && this.next < this.track.sectors.length) {
      const ts = crossTime(p, x, this.track.sectors[this.next]);
      if (ts !== null && ts > this.secStart) { if (guess) this.lost = true; this.endSector(ts); }
    }
    const fin = this.track.closed || !this.track.finish ? this.track.start : this.track.finish;
    if (this.running) {
      const te = crossTime(p, x, fin);
      if (te !== null && te - this.t0 >= MIN_LAP) { if (guess) this.lost = true; this.endLap(te); if (guess) this.lost = true; }
    }
    if (!this.running || !this.track.closed) {
      const ts = crossTime(p, x, this.track.start);
      if (ts !== null && !(this.track.closed && this.running)) { this.begin(ts); if (guess) this.lost = true; }
    }
    if (this.running && this.ref) {
      const at = this.ref.locate(x.lat, x.lon, x.hdg, this.refI);
      if (at) { this.refI = at.i; this.delta = x.t - this.t0 - at.t; }
    }
  }

  private begin(t: number) {
    this.t0 = this.secStart = t; this.next = 0; this.sectorTimes = []; this.refI = 0; this.lost = false; this.delta = NaN;
    this.lapFrom = this.samples.length - 1;
    this.onEvent({ type: 'start' });
  }
  private endSector(t: number) {
    const time = t - this.secStart, k = this.next;
    const best = this.laps.every((l) => !(l.sectors[k] <= time));
    this.sectorTimes.push(time); this.secStart = t; this.next++;
    this.onEvent({ type: 'sector', sector: k, time, best });
  }
  private endLap(t: number) {
    const why: string[] = [];
    if (this.next < this.track.sectors.length) why.push('missed a sector line');
    if (this.lost) why.push('GPS dropped out');
    const sectors = why.length && this.next < this.track.sectors.length ? [] : [...this.sectorTimes, t - this.secStart];
    const seg = lapSamples(this.samples, this.t0, t);
    let vmax = 0, vmin = Infinity;
    for (const s of seg) { if (s.v > vmax) vmax = s.v; if (s.v < vmin) vmin = s.v; }
    const cd = cumDist(seg);
    const lap: Lap = { n: this.laps.length + 1, t0: this.t0, t1: t, time: t - this.t0, sectors, dist: cd[cd.length - 1] ?? 0, vmax, vmin, valid: !why.length, why };
    const old = this.best;
    this.laps.push(lap);
    const best = lap.valid && (!old || lap.time < old.time);
    if (best && !this.refFixed) this.setRef(new RefLap(seg, lap.t0, lap.t1), false);
    if (this.track.closed) this.begin(t); else { this.t0 = NaN; this.delta = NaN; }
    this.onEvent({ type: 'lap', lap, best });
  }
}

export const bestLap = (laps: readonly Lap[]): Lap | null =>
  laps.reduce<Lap | null>((b, l) => (l.valid && (!b || l.time < b.time) ? l : b), null);

/** Samples of a lap, with interpolated ones exactly on both lines. */
export function lapSamples(s: readonly Sample[], t0: number, t1: number): Sample[] {
  const out: Sample[] = [];
  const mix = (a: Sample, b: Sample, t: number): Sample => {
    const f = (t - a.t) / (b.t - a.t || 1), L = (x: number, y: number) => x + f * (y - x);
    return { ...b, t, lat: L(a.lat, b.lat), lon: L(a.lon, b.lon), alt: L(a.alt, b.alt), v: L(a.v, b.v), hdg: a.hdg + f * angDiff(b.hdg, a.hdg), vd: L(a.vd, b.vd) };
  };
  for (let i = 0; i < s.length; i++) {
    if (i && s[i - 1].t < t0 && s[i].t > t0) out.push(mix(s[i - 1], s[i], t0));
    if (s[i].t >= t0 && s[i].t <= t1) out.push(s[i]);
    if (i && s[i - 1].t < t1 && s[i].t > t1) { out.push(mix(s[i - 1], s[i], t1)); break; }
  }
  return out;
}

/** Best of every sector added up. */
export function theoreticalBest(laps: readonly Lap[]): { time: number; sectors: number[] } | null {
  const ok = laps.filter((l) => l.valid && l.sectors.length);
  if (!ok.length) return null;
  const sectors = ok[0].sectors.map((_, k) => Math.min(...ok.map((l) => l.sectors[k])));
  return { time: sectors.reduce((a, b) => a + b, 0), sectors };
}
/** Fastest full lap starting at any sector line (consecutive laps joined). */
export function rollingBest(laps: readonly Lap[], closed: boolean): number | null {
  const n = laps.find((l) => l.sectors.length)?.sectors.length;
  if (!n || !closed) return bestLap(laps)?.time ?? null;
  let best = Infinity, run: number[] = [];
  for (let i = 0; i < laps.length; i++) {
    const l = laps[i];
    if (!l.valid || l.sectors.length !== n || (i && Math.abs(laps[i - 1].t1 - l.t0) > 1e-3)) run = [];
    if (!l.valid || l.sectors.length !== n) continue;
    for (const x of l.sectors) { run.push(x); if (run.length >= n) best = Math.min(best, run.slice(-n).reduce((a, b) => a + b, 0)); }
  }
  return Number.isFinite(best) ? best : null;
}

export interface Compared { d: number[]; delta: number[]; vRef: number[]; vLap: number[]; tRef: number[]; tLap: number[] }
/** Compare a lap with a reference at the same places on track. delta > 0: the lap is behind. */
export function compareLaps(ref: { s: Sample[]; t0: number; t1: number }, lap: { s: Sample[]; t0: number; t1: number }): Compared {
  const r = new RefLap(ref.s, ref.t0, ref.t1), out: Compared = { d: [], delta: [], vRef: [], vLap: [], tRef: [], tLap: [] };
  let i = 0;
  for (const x of lap.s) {
    const at = r.locate(x.lat, x.lon, x.hdg, i);
    if (!at) continue;
    i = at.i;
    if (out.d.length && at.d <= out.d[out.d.length - 1]) continue;
    const a = r.samples[at.i], b = r.samples[at.i + 1], f = (at.t + ref.t0 - a.t) / (b.t - a.t || 1);
    out.d.push(at.d); out.tRef.push(at.t); out.tLap.push(x.t - lap.t0); out.delta.push(x.t - lap.t0 - at.t);
    out.vRef.push(a.v + f * (b.v - a.v)); out.vLap.push(x.v);
  }
  return out;
}

/** Time a stored drive again with a different track definition. */
export function retime(samples: readonly Sample[], track: Track): LapTimer {
  const lt = new LapTimer(track);
  for (const s of samples) lt.feed(s);
  return lt;
}

/** Split a circuit into n equal-distance sectors using a driven lap. */
export function autoSectors(lap: Sample[], n: number, width = 40): Track['sectors'] {
  const d = cumDist(lap), total = d[d.length - 1], out: Track['sectors'] = [];
  for (let k = 1; k < n; k++) {
    const i = seek(d, (total * k) / n), f = ((total * k) / n - d[i]) / (d[i + 1] - d[i] || 1), a = lap[i], b = lap[i + 1];
    out.push(makeGate(a.lat + f * (b.lat - a.lat), a.lon + f * (b.lon - a.lon), a.hdg + f * angDiff(b.hdg, a.hdg), width));
  }
  return out;
}

/** The saved track whose start line is nearest (within maxM). */
export function nearestTrack(tracks: readonly Track[], at: LatLon, maxM = 5000): Track | null {
  let best: Track | null = null, bd = maxM;
  for (const t of tracks) { const d = distM(at, gateCentre(t.start)); if (d < bd) { bd = d; best = t; } }
  return best;
}