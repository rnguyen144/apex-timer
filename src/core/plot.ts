// Geometry of a line chart, kept apart from drawing so that it can be tested.
export const nice = (span: number, n: number) => {
  const raw = Math.max(span, 1e-9) / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f > 5 ? 10 : f > 2 ? 5 : f > 1 ? 2 : 1) * p;
};
export const tickText = (v: number, step: number) => { const t = v.toFixed(Math.max(0, -Math.floor(Math.log10(step) + 1e-9))); return /^-0\.?0*$/.test(t) ? t.slice(1) : t; };

/** A window kept inside the whole and not narrower than a 400th of it; null = everything. */
export function clampWin(full: [number, number], a: number, b: number): [number, number] | null {
  const all = full[1] - full[0], s = Math.max(all / 400, b - a);
  if (s >= all) return null;
  const x = Math.max(full[0], Math.min(full[1] - s, (a + b) / 2 - s / 2));
  return [x, x + s];
}
/** The stretch of `span` seconds that time t is in, out of len: the picture stands still and turns over like a page. span 0 = everything. */
export function pageOf(t: number, len: number, span: number): [number, number] {
  if (!(span > 0) || span >= len) return [0, Math.max(len, 1e-3)];
  const a = Math.max(0, Math.min(Math.floor(t / span), Math.ceil(len / span - 1e-9) - 1)) * span;
  return [a, a + span];
}
/** A line stretched over the full height between its own lowest and highest value, so that different units share a graph. back(): the real value. */
export function stretch(y: readonly number[], lo: number, hi: number): { y: number[]; back: (v: number) => number } {
  const d = hi - lo, flat = !(d > 1e-9);
  return { y: y.map((v) => (flat ? (Number.isFinite(v) ? 0.5 : NaN) : (v - lo) / d)), back: (v) => (flat ? lo : lo + v * d) };
}
/** First index with x[i] >= v. */
export function lower(x: readonly number[], v: number): number {
  let lo = 0, hi = x.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (x[m] < v) lo = m + 1; else hi = m; }
  return lo;
}
/** The part of a line inside a..b with a point more at each side, and its lowest and highest value there. */
export function visible(x: readonly number[], y: readonly number[], a: number, b: number): { from: number; to: number; min: number; max: number } {
  const from = Math.max(0, lower(x, a) - 1), to = Math.min(x.length - 1, lower(x, b));
  let min = Infinity, max = -Infinity;
  for (let i = from; i <= to; i++) if (Number.isFinite(y[i])) {
    let v = y[i];                                     // a point outside only counts where the line enters the window
    if (x[i] < a && Number.isFinite(y[i + 1])) v = v + ((a - x[i]) / (x[i + 1] - x[i] || 1)) * (y[i + 1] - v);
    else if (x[i] > b && i && Number.isFinite(y[i - 1])) v = y[i - 1] + ((b - x[i - 1]) / (x[i] - x[i - 1] || 1)) * (v - y[i - 1]);
    if (v < min) min = v; if (v > max) max = v;
  }
  return { from, to, min, max };
}
/** Path with at most four points for each pixel column, so that no peak is lost however long the recording. */
export function linePath(x: readonly number[], y: readonly number[], from: number, to: number, X: (v: number) => number, Y: (v: number) => number, pixels: number): string {
  let d = '', pen = false;
  const pt = (i: number) => { d += `${pen ? 'L' : 'M'}${X(x[i]).toFixed(1)} ${Y(y[i]).toFixed(1)}`; pen = true; };
  if (to - from < pixels * 3) { for (let i = from; i <= to; i++) { if (Number.isFinite(y[i])) pt(i); else pen = false; } return d; }
  let col = NaN, first = -1, lo = -1, hi = -1, last = -1;
  const flush = () => { if (first < 0) return; for (const i of [...new Set([first, Math.min(lo, hi), Math.max(lo, hi), last])]) pt(i); first = -1; };
  for (let i = from; i <= to; i++) {
    if (!Number.isFinite(y[i])) { flush(); pen = false; continue; }
    const c = Math.floor(X(x[i]));
    if (c !== col || first < 0) { flush(); col = c; first = lo = hi = i; }
    if (y[i] < y[lo]) lo = i; if (y[i] > y[hi]) hi = i; last = i;
  }
  flush();
  return d;
}
