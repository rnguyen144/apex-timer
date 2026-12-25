// Speed-trace maths shared by the drag and lap timers.
import type { Sample } from './types.ts';
import { angDiff } from './geo.ts';
import { G } from './units.ts';

/** Seconds into a segment (length dt, speed linear v0 -> v1) at which d metres have been covered. */
export function timeAtDist(v0: number, v1: number, dt: number, d: number): number {
  if (d <= 0) return 0;
  const a = (v1 - v0) / dt;
  const disc = Math.max(0, v0 * v0 + 2 * a * d);
  const den = v0 + Math.sqrt(disc);
  return den > 1e-9 ? Math.min(dt, (2 * d) / den) : dt;
}

/** Cumulative distance (m) at each sample: Doppler speed integrated, smoother than positions. */
export function cumDist(s: readonly Sample[]): number[] {
  const d = new Array<number>(s.length);
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    if (i) sum += ((s[i].v + s[i - 1].v) / 2) * (s[i].t - s[i - 1].t);
    d[i] = sum;
  }
  return d;
}

/** Index of the last element <= x in an ascending array (clamped to 0..n-2). */
export function seek(arr: readonly number[], x: number): number {
  let lo = 0, hi = arr.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m; else hi = m; }
  return lo;
}
export function interp(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (!n) return NaN;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const i = seek(xs, x), f = (x - xs[i]) / (xs[i + 1] - xs[i] || 1);
  return ys[i] + f * (ys[i + 1] - ys[i]);
}

/** Sample at any time, linearly interpolated. */
export function sampleAt(s: readonly Sample[], t: number): Sample | null {
  const n = s.length;
  if (!n) return null;
  if (t <= s[0].t) return s[0];
  if (t >= s[n - 1].t) return s[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m].t <= t) lo = m; else hi = m; }
  const a = s[lo], b = s[hi], f = (t - a.t) / (b.t - a.t || 1), L = (x: number, y: number) => x + f * (y - x);
  return { ...a, t, lat: L(a.lat, b.lat), lon: L(a.lon, b.lon), alt: L(a.alt, b.alt), v: L(a.v, b.v), hdg: a.hdg + f * angDiff(b.hdg, a.hdg), vd: L(a.vd, b.vd) };
}

/** Longitudinal and lateral g from GPS alone (no sensor mounting needed), slope of a +-`half` s window. */
export function gForces(s: readonly Sample[], half = 0.2): { lon: number[]; lat: number[] } {
  const n = s.length, lon = new Array<number>(n).fill(0), lat = new Array<number>(n).fill(0);
  const hu = new Array<number>(n);
  for (let i = 0; i < n; i++) hu[i] = i ? hu[i - 1] + angDiff(s[i].hdg, s[i - 1].hdg) : s[0].hdg;
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    while (a < i && s[i].t - s[a].t > half) a++;
    while (b < n - 1 && s[b + 1].t - s[i].t <= half) b++;
    let lo = a, hi = b;
    if (hi === lo) { if (hi < n - 1) hi++; else if (lo > 0) lo--; }
    const [kv, kh] = slopes(s, hu, lo, hi);
    lon[i] = kv / G;
    lat[i] = s[i].v > 3 ? (kh * Math.PI / 180 * s[i].v) / G : 0;    // heading is noise when nearly stopped
  }
  return { lon, lat };
}
function slopes(s: readonly Sample[], hu: readonly number[], lo: number, hi: number): [number, number] {
  const n = hi - lo + 1;
  if (n < 2) return [0, 0];
  let mt = 0, mv = 0, mh = 0;
  for (let i = lo; i <= hi; i++) { mt += s[i].t; mv += s[i].v; mh += hu[i]; }
  mt /= n; mv /= n; mh /= n;
  let tt = 0, tv = 0, th = 0;
  for (let i = lo; i <= hi; i++) { const d = s[i].t - mt; tt += d * d; tv += d * (s[i].v - mv); th += d * (hu[i] - mh); }
  return tt > 0 ? [tv / tt, th / tt] : [0, 0];
}