// Lining up drag runs so they can be compared and replayed side by side.
import type { DragRec, Sample } from './types.ts';
import { prepareAccel, STILL } from './drag.ts';
import { cumDist, interp } from './trace.ts';

export interface Aligned { s: Sample[]; t0: number; t: number[]; d: number[]; v: number[] }   // t, d count from the common start

function crossing(s: readonly Sample[], v: number, down: boolean): number | null {
  let peak = 0;
  for (let i = 1; i < s.length; i++) if (down ? s[i].v >= s[peak].v : s[i].v > s[peak].v) peak = i;
  let at: number | null = null;
  for (let i = 1; i < s.length; i++) {
    if (down ? i <= peak : i > peak) continue;
    const a = s[i - 1], b = s[i];
    if (down ? a.v >= v && b.v < v : a.v < v && b.v >= v) { at = a.t + ((v - a.v) / (b.v - a.v)) * (b.t - a.t); if (down) break; }
  }
  return at;
}

/** Standing starts line up at the launch; rolling runs and stops at the first speed they all share. */
export function alignRuns(runs: readonly Pick<DragRec, 'samples' | 'brake'>[]): Aligned[] {
  const prep = runs.map((r) => (r.brake ? { s: [...r.samples], t0: null as number | null } : prepareAccel(r.samples)));
  const down = runs.some((r) => r.brake), standing = !down && prep.every((p) => p.t0 !== null);
  let v = 0;
  if (down) v = Math.min(...prep.map((p) => p.s.reduce((a, x) => Math.max(a, x.v), 0))) - 0.05;
  else if (!standing) v = Math.max(...prep.map((p) => {          // slowest point before the fastest one
    let low = Infinity, best = Infinity, top = -1;
    for (const x of p.s) { low = Math.min(low, x.v); if (x.v > top) { top = x.v; best = low; } }
    return best;
  })) + 0.3;
  return prep.map((p) => {
    const t0 = standing ? p.t0! : crossing(p.s, v, down) ?? p.s[0]?.t ?? 0;
    let s = p.s;
    if (down) { const end = s.findIndex((x) => x.t > t0 + 0.5 && x.v < STILL); if (end > 0) s = s.slice(0, end + 1); }
    const ts = s.map((x) => x.t - t0), d = cumDist(s), d0 = interp(ts, d, 0);
    return { s, t0, t: ts, d: d.map((x) => x - d0), v: s.map((x) => x.v) };
  });
}

/** Seconds the second run is behind the first, by distance covered. */
export function runDelta(ref: Aligned, run: Aligned): { d: number[]; delta: number[] } {
  const end = Math.min(ref.d[ref.d.length - 1] ?? 0, run.d[run.d.length - 1] ?? 0), out = { d: [] as number[], delta: [] as number[] };
  const step = Math.max(1, end / 300);
  for (let x = 0; x <= end; x += step) { out.d.push(x); out.delta.push(interp(run.d, run.t, x) - interp(ref.d, ref.t, x)); }
  return out;
}
