// Map and geometry maths. Local coordinates are east/north metres around an origin.
import type { Gate, LatLon } from './types.ts';

const R = 6378137, D2R = Math.PI / 180;

export function worldPx(lat: number, lon: number, z: number): [number, number] {
  const n = 256 * 2 ** z, la = Math.max(-85.0511, Math.min(85.0511, lat)) * D2R;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n];
}
export function fromWorldPx(x: number, y: number, z: number): LatLon {
  const n = 256 * 2 ** z;
  return [Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / D2R, (x / n) * 360 - 180];
}
export const metersPerPx = (lat: number, z: number) => (2 * Math.PI * R * Math.cos(lat * D2R)) / (256 * 2 ** z);

// WGS84 radii of curvature, so distances agree with the receiver's Doppler speed to well under 0.1 %.
export function toLocal(lat: number, lon: number, lat0: number, lon0: number): [number, number] {
  const e2 = 0.00669437999014, s = Math.sin(lat0 * D2R), w = 1 - e2 * s * s;
  const rn = R / Math.sqrt(w), rm = (R * (1 - e2)) / (w * Math.sqrt(w));
  return [(lon - lon0) * D2R * rn * Math.cos(lat0 * D2R), (lat - lat0) * D2R * rm];
}
export function fromLocal(e: number, n: number, lat0: number, lon0: number): LatLon {
  const [ke, kn] = toLocal(lat0 + 1e-3, lon0 + 1e-3, lat0, lon0);
  return [lat0 + (n / kn) * 1e-3, lon0 + (e / ke) * 1e-3];
}
export function distM(a: LatLon, b: LatLon): number {
  const [e, n] = toLocal(b[0], b[1], a[0], a[1]);
  return Math.hypot(e, n);
}
export const angDiff = (a: number, b: number) => ((((a - b) % 360) + 540) % 360) - 180;

/** A timing line `width` m wide, centred on a point and square to the direction of travel. */
export function makeGate(lat: number, lon: number, dir: number, width = 30): Gate {
  const a = (dir + 90) * D2R, h = width / 2;
  return { a: fromLocal(-h * Math.sin(a), -h * Math.cos(a), lat, lon), b: fromLocal(h * Math.sin(a), h * Math.cos(a), lat, lon), dir: ((dir % 360) + 360) % 360 };
}
export const gateCentre = (g: Gate): LatLon => [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2];
export const gateWidth = (g: Gate) => distM(g.a, g.b);

/** Fraction (0..1] of the way from p to q where the path crosses the gate in its direction, or null. */
export function crossGate(p: LatLon, q: LatLon, g: Gate): number | null {
  const [la0, lo0] = g.a;
  const [px, py] = toLocal(p[0], p[1], la0, lo0), [qx, qy] = toLocal(q[0], q[1], la0, lo0);
  const [bx, by] = toLocal(g.b[0], g.b[1], la0, lo0);
  const dx = qx - px, dy = qy - py;
  if (dx * Math.sin(g.dir * D2R) + dy * Math.cos(g.dir * D2R) <= 0) return null;    // wrong way
  const den = dx * by - dy * bx;
  if (Math.abs(den) < 1e-9) return null;
  const f = (py * bx - px * by) / den;          // along p->q
  const u = Math.abs(bx) > Math.abs(by) ? (px + f * dx) / bx : (py + f * dy) / by;   // along the gate
  return f > 0 && f <= 1 && u >= 0 && u <= 1 ? f : null;
}

export function bounds(pts: readonly LatLon[]): { lat0: number; lat1: number; lon0: number; lon1: number } | null {
  let lat0 = Infinity, lat1 = -Infinity, lon0 = Infinity, lon1 = -Infinity;
  for (const [a, o] of pts) { if (a < lat0) lat0 = a; if (a > lat1) lat1 = a; if (o < lon0) lon0 = o; if (o > lon1) lon1 = o; }
  return lat0 <= lat1 ? { lat0, lat1, lon0, lon1 } : null;
}
export function niceMetres(m: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(m, 1e-3))), f = m / p;
  return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p;
}