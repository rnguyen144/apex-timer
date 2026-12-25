// Simulated car with known true answers: used by the tests and by Demo mode.
import type { Gate, LatLon, Sample, Track } from './types.ts';
import { fromLocal, makeGate } from './geo.ts';
import { G } from './units.ts';

export class Rng {
  private s: number;
  constructor(seed = 1) { this.s = seed >>> 0 || 1; }
  next() { let x = this.s; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; this.s = x; return x / 4294967296; }
  gauss() { return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(2 * Math.PI * this.next()); }
}

export const DEMO_AT: LatLon = [35.0, -117.0];     // empty desert

export interface SimOpts { hz?: number; noiseV?: number; noisePos?: number; seed?: number; slope?: number; phase?: number; vd?: boolean }
export interface DragTruth { t0: number; timeAtV: (v: number) => number; timeAtD: (d: number) => number; vAtD: (d: number) => number; brakeFrom: (v: number) => { time: number; dist: number } }

/** Standing start, pull to `vmax`, then brake to a stop. Fine 1 ms physics, sampled like the GPS. */
export function simDrag(o: SimOpts & { power?: number; grip?: number; vmax?: number; hold?: number; t0?: number; ramp?: number } = {}): { samples: Sample[]; truth: DragTruth } {
  const { hz = 18, noiseV = 0, noisePos = 0, seed = 1, slope = 0, phase = 0, vd = true, power = 260, grip = 0.95, vmax = 60, hold = 4, t0 = 1000, ramp = 0.12 } = o;
  const rng = new Rng(seed), dt = 0.001, V: number[] = [], D: number[] = [];
  const launch = t0 + hold;
  let v = 0, d = 0, t = t0, phaseN = 0, stopT = 0;
  while (phaseN < 3) {
    let acc = 0;
    if (t >= launch - 1e-9 && phaseN === 0) phaseN = 1;
    if (phaseN === 1) { acc = Math.min(grip * G, power / Math.max(v, 1)) * Math.min(1, ramp > 0 ? (t - launch) / ramp + 0.1 : 1); if (v >= vmax) phaseN = 2; }
    if (phaseN === 2) { acc = -1.0 * G; if (v <= 0.0101) { v = 0; acc = 0; if (!stopT) stopT = t; if (t - stopT > 3) phaseN = 3; } }
    V.push(v); D.push(d);
    const nv = Math.max(0, v + acc * dt); d += ((v + nv) / 2) * dt; v = nv; t += dt;
  }
  const samples: Sample[] = [];
  for (let k = 0; ; k++) {
    const ts = t0 + phase / hz + k / hz, i = Math.round((ts - t0) / dt);
    if (i >= V.length) break;
    const [lat, lon] = fromLocal(rng.gauss() * noisePos, D[i] + rng.gauss() * noisePos, DEMO_AT[0], DEMO_AT[1]);
    samples.push({ t: ts, lat, lon, alt: 700 + (D[i] * slope) / 100 + rng.gauss() * noisePos * 0.3, v: Math.abs(V[i] + rng.gauss() * noiseV), hdg: 0,
                   vd: vd ? (-V[i] * slope) / 100 + rng.gauss() * noiseV : NaN, hacc: 0.8, sacc: 0.08, sats: 16, fix: 3 });
  }
  const top = V.indexOf(V.reduce((a, b) => Math.max(a, b), 0));
  const firstV = (x: number) => { for (let i = 1; i <= top; i++) if (V[i] >= x) return i - 1 + (x - V[i - 1]) / (V[i] - V[i - 1]); return NaN; };
  const firstD = (x: number) => { for (let i = 1; i < D.length; i++) if (D[i] >= x) return i - 1 + (x - D[i - 1]) / (D[i] - D[i - 1]); return NaN; };
  return { samples, truth: {
    t0: launch, timeAtV: (x) => firstV(x) * dt - hold, timeAtD: (x) => firstD(x) * dt - hold, vAtD: (x) => V[Math.round(firstD(x))],
    brakeFrom: (x) => { let i = top; while (V[i] > x) i++; let j = i; while (V[j] > 0) j++; return { time: (j - i) * dt, dist: D[j] - D[i] }; },
  } };
}

/** A made-up 2.3 km circuit, driven for some laps. pace scales speed per lap. */
export function simLaps(o: SimOpts & { laps?: number; pace?: number[]; t0?: number } = {}): { samples: Sample[]; track: Track; cross: number[] } {
  const { hz = 18, noiseV = 0, noisePos = 0, seed = 2, pace = [0.96, 1, 0.98], laps = pace.length, t0 = 5000, phase = 0 } = o;
  const rng = new Rng(seed), N = 7200;
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i <= N; i++) {
    const a = (2 * Math.PI * i) / N, r = 300 + 70 * Math.sin(2 * a) + 45 * Math.cos(3 * a) + 20 * Math.sin(5 * a);
    xs.push(1.25 * r * Math.cos(a)); ys.push(0.85 * r * Math.sin(a));
  }
  const S = [0], H: number[] = [], K: number[] = [];
  for (let i = 1; i <= N; i++) S.push(S[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  for (let i = 0; i <= N; i++) { const a = (i + N - 1) % N, b = (i + 1) % N; H.push((Math.atan2(xs[b] - xs[a], ys[b] - ys[a]) * 180) / Math.PI); }
  for (let i = 0; i <= N; i++) { const d = ((((H[(i + 5) % N] - H[(i + N - 5) % N]) % 360) + 540) % 360) - 180; K.push(Math.abs((d * Math.PI) / 180) / ((S[N] * 10) / N)); }
  // speed limited by grip, then by braking and engine
  const v0 = K.map((k) => Math.min(58, Math.sqrt((1.05 * G) / Math.max(k, 1e-4))));
  for (let p = 0; p < 2; p++) {
    for (let i = N - 1; i >= 0; i--) v0[i] = Math.min(v0[i], Math.sqrt(v0[i + 1] ** 2 + 2 * 8 * (S[i + 1] - S[i])));
    v0[N] = v0[0];
    for (let i = 1; i <= N; i++) v0[i] = Math.min(v0[i], Math.sqrt(v0[i - 1] ** 2 + 2 * Math.min(5, 230 / v0[i - 1]) * (S[i] - S[i - 1])));
    v0[0] = v0[N];
  }
  const L = S[N], from = -0.12 * L, to = laps * L + 0.05 * L, cross: number[] = [], samples: Sample[] = [];
  let s = from, t = t0, nextS = t0 + phase / hz;
  const at = (x: number) => { const m = ((x % L) + L) % L; let lo = 0, hi = N; while (hi - lo > 1) { const c = (lo + hi) >> 1; if (S[c] <= m) lo = c; else hi = c; } return [lo, (m - S[lo]) / (S[hi] - S[lo])]; };
  const dt = 0.002;
  while (s < to) {
    const [i, f] = at(s), lap = Math.max(0, Math.min(laps - 1, Math.floor(s / L))), blend = pace[lap] ?? 1;
    const v = (v0[i] + f * (v0[i + 1] - v0[i])) * blend;
    if (t >= nextS) {
      const e = xs[i] + f * (xs[i + 1] - xs[i]), n = ys[i] + f * (ys[i + 1] - ys[i]);
      const [lat, lon] = fromLocal(e + rng.gauss() * noisePos, n + rng.gauss() * noisePos, DEMO_AT[0], DEMO_AT[1]);
      const z = 6 * Math.sin((2 * Math.PI * s) / L);
      samples.push({ t: nextS, lat, lon, alt: 700 + z, v: v + rng.gauss() * noiseV, hdg: (H[i] + 360) % 360, vd: -((6 * 2 * Math.PI) / L) * Math.cos((2 * Math.PI * s) / L) * v, hacc: 0.8, sacc: 0.08, sats: 16, fix: 3 });
      nextS += 1 / hz;
    }
    const s2 = s + v * dt;
    if (Math.floor(s2 / L) > Math.floor(s / L)) cross.push(t + (dt * (Math.floor(s2 / L) * L - s)) / (s2 - s));
    s = s2; t += dt;
  }
  const gate = (x: number): Gate => { const [i] = at(x); const [la, lo] = fromLocal(xs[i], ys[i], DEMO_AT[0], DEMO_AT[1]); return makeGate(la, lo, H[i], 40); };
  return { samples, cross, track: { id: 'demo', name: 'Demo circuit', closed: true, start: gate(0), finish: null, sectors: [gate(L / 3), gate((2 * L) / 3)] } };
}

/** A Sample as the Apex firmware would send it. */
export function toLine(s: Sample, utc = 0): string {
  return `G,${Math.round(s.t * 1e6) % 4294967296},${Math.round((s.t % 604800) * 1000)},${s.fix},${s.sats},${s.lat.toFixed(7)},${s.lon.toFixed(7)},${s.alt.toFixed(2)},${s.v.toFixed(3)},${s.hdg.toFixed(2)},${Number.isNaN(s.vd) ? '' : s.vd.toFixed(3)},${s.hacc.toFixed(2)},1.20,${s.sacc.toFixed(3)},1.10,${utc}`;
}