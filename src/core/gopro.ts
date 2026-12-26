// GoPro files carry the camera's own GPS and motion sensor. This reads them out of the MP4 and finds where a video belongs in a recording.
// Format: gopro.github.io/gpmf-parser. Only the small telemetry pieces of the file are read, never the picture.
import type { Sample } from './types.ts';
import { gForces, interp } from './trace.ts';
import { G } from './units.ts';

/** Reads part of a file. */
export type Read = (at: number, n: number) => Promise<Uint8Array>;
export interface Telemetry { /** length of the video, s */ dur: number; /** video time s, speed m/s, UTC s (NaN = unknown) */ gps: { t: number; v: number; utc: number }[]; acc: { t: number; x: number[] }[]; gyr: { t: number; x: number[] }[] }

const tag = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1], u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u64 = (b: Uint8Array, i: number) => u32(b, i) * 2 ** 32 + u32(b, i + 4);

// ---- MP4
function boxes(b: Uint8Array, from = 0, to = b.length): { id: string; a: number; z: number }[] {
  const out = [];
  for (let i = from; i + 8 <= to; ) {
    let n = u32(b, i), h = 8;
    if (n === 1 && i + 16 <= to) { n = u64(b, i + 8); h = 16; } else if (n === 0) n = to - i;
    if (n < h || i + n > to) break;
    out.push({ id: tag(b, i + 4), a: i + h, z: i + n }); i += n;
  }
  return out;
}
const find = (b: Uint8Array, path: string[], from = 0, to = b.length): { a: number; z: number } | null => {
  let at = { a: from, z: to };
  for (const p of path) { const x = boxes(b, at.a, at.z).find((q) => q.id === p); if (!x) return null; at = x; }
  return at;
};

/** null = not an MP4, or one without GoPro telemetry. */
export async function telemetry(read: Read, size: number, onPart?: (done: number) => void): Promise<Telemetry | null> {
  let moov: Uint8Array | null = null;
  for (let at = 0, k = 0; at + 8 <= size && k < 100; k++) {
    const h = await read(at, 16); if (h.length < 8) return null;
    let n = u32(h, 0); if (n === 1 && h.length >= 16) n = u64(h, 8); else if (n === 0) n = size - at;
    if (n < 8) return null;
    if (tag(h, 4) === 'moov') { if (n > 60e6) return null; moov = await read(at + 8, n - 8); break; }
    at += n;
  }
  if (!moov) return null;
  const mvhd = find(moov, ['mvhd']), v1 = mvhd && moov[mvhd.a] === 1;
  const dur = mvhd ? (v1 ? u64(moov, mvhd.a + 24) / u32(moov, mvhd.a + 20) : u32(moov, mvhd.a + 16) / u32(moov, mvhd.a + 12)) : 0;
  for (const tr of boxes(moov).filter((x) => x.id === 'trak')) {
    const md = find(moov, ['mdia', 'mdhd'], tr.a, tr.z), st = find(moov, ['mdia', 'minf', 'stbl'], tr.a, tr.z), sd = st && find(moov, ['stsd'], st.a, st.z);
    if (!md || !st || !sd || tag(moov, sd.a + 12) !== 'gpmd') continue;
    const scale = u32(moov, md.a + (moov[md.a] === 1 ? 20 : 12)), box = (id: string) => find(moov!, [id], st.a, st.z);
    const tts = box('stts'), sz = box('stsz'), sc = box('stsc'), co = box('stco'), c64 = box('co64');
    if (!tts || !sz || !sc || !(co || c64)) continue;
    const same = u32(moov, sz.a + 4), count = u32(moov, sz.a + 8), sizeOf = (i: number) => same || u32(moov!, sz.a + 12 + 4 * i);
    const times: number[] = [0]; for (let k = 0, n = u32(moov, tts.a + 4); k < n; k++) { const c = u32(moov, tts.a + 8 + 8 * k), d = u32(moov, tts.a + 12 + 8 * k); for (let j = 0; j < c && times.length <= count; j++) times.push(times[times.length - 1] + d / scale); }
    const chunks = u32(moov, (co ?? c64)!.a + 4), runs = u32(moov, sc.a + 4), out: Telemetry = { dur, gps: [], acc: [], gyr: [] };
    for (let c = 0, r = 0, i = 0; c < chunks && i < count; c++) {
      while (r + 1 < runs && u32(moov, sc.a + 8 + 12 * (r + 1)) <= c + 1) r++;
      let at = co ? u32(moov, co.a + 8 + 4 * c) : u64(moov, c64!.a + 8 + 8 * c);
      for (let k = u32(moov, sc.a + 12 + 12 * r); k > 0 && i < count; k--, i++) {
        const n = sizeOf(i); if (n > 8 && n < 5e6) payload(await read(at, n), times[i], (times[i + 1] ?? times[i] + 1) - times[i], out);
        at += n; if (i % 20 === 0) onPart?.(i / count);
      }
    }
    return out;
  }
  return null;
}

// ---- GPMF: key, type, size, repeat; type 0 holds more of the same
interface Klv { key: string; type: string; size: number; n: number; a: number; z: number }
function klvs(b: Uint8Array, from: number, to: number): Klv[] {
  const out: Klv[] = [];
  for (let i = from; i + 8 <= to; ) { const size = b[i + 5], n = u16(b, i + 6), len = size * n; if (!b[i]) break; const z = Math.min(to, i + 8 + len); out.push({ key: tag(b, i), type: b[i + 4] ? String.fromCharCode(b[i + 4]) : '', size, n, a: i + 8, z }); i += 8 + ((len + 3) & ~3); }
  return out;
}
const W: Record<string, number> = { b: 1, B: 1, c: 1, s: 2, S: 2, l: 4, L: 4, f: 4, J: 8, j: 8, d: 8 };
function values(b: Uint8Array, k: Klv, types = k.type): number[][] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out: number[][] = [];
  const one = (t: string, i: number) => (t === 's' ? dv.getInt16(i) : t === 'S' ? dv.getUint16(i) : t === 'l' ? dv.getInt32(i) : t === 'L' ? dv.getUint32(i) : t === 'f' ? dv.getFloat32(i) : t === 'd' ? dv.getFloat64(i) : t === 'J' || t === 'j' ? u64(b, i) : t === 'b' ? dv.getInt8(i) : b[i]);
  const list = types.length > 1 ? [...types] : Array(Math.floor(k.size / (W[types] ?? 1))).fill(types);
  for (let r = 0; r < k.n && k.a + (r + 1) * k.size <= k.z; r++) { let i = k.a + r * k.size; out.push(list.map((t) => { const v = one(t, i); i += W[t] ?? 1; return v; })); }
  return out;
}
function payload(b: Uint8Array, t0: number, len: number, out: Telemetry) {
  const text = (k: Klv) => String.fromCharCode(...b.subarray(k.a, k.z)).replace(/\0+$/, '');
  for (const dev of klvs(b, 0, b.length)) if (dev.key === 'DEVC') for (const st of klvs(b, dev.a, dev.z)) if (st.key === 'STRM') {
    let scal: number[] = [1], types = '', fix = 3, utc = NaN, dop = 0;
    for (const k of klvs(b, st.a, st.z)) {
      if (k.key === 'SCAL') scal = values(b, k).flat();
      else if (k.key === 'TYPE') types = text(k).replace(/(\w)\[(\d+)\]/g, (_, c, n) => c.repeat(Number(n)));
      else if (k.key === 'GPSF') fix = values(b, k)[0]?.[0] ?? 0;
      else if (k.key === 'GPSP') dop = (values(b, k)[0]?.[0] ?? 0) / 100;
      else if (k.key === 'GPSU') { const m = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)([\d.]+)/.exec(text(k)); if (m) utc = Date.UTC(2000 + +m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000 + +m[6]; }
      else if (k.key === 'ACCL' || k.key === 'GYRO' || k.key === 'GPS5' || k.key === 'GPS9') {
        const v = values(b, k, k.type === '?' ? types : k.type), at = (i: number) => t0 + (i / v.length) * len, s = (j: number) => scal[j] ?? scal[0];
        if (k.key === 'ACCL' || k.key === 'GYRO') for (let i = 0; i < v.length; i++) { if (v[i].length >= 3) (k.key === 'ACCL' ? out.acc : out.gyr).push({ t: at(i), x: v[i].slice(0, 3).map((x, j) => x / s(j)) }); }
        else if (k.key === 'GPS5') { if (fix >= 2 && dop < 10) v.forEach((x, i) => out.gps.push({ t: at(i), v: x[3] / s(3), utc: utc + (i / v.length) * len })); }
        else v.forEach((x, i) => { if (x[8] / s(8) >= 2 && x[7] / s(7) < 10) out.gps.push({ t: at(i), v: x[3] / s(3), utc: Date.UTC(2000, 0, 1) / 1000 + (x[5] / s(5)) * 86400 + x[6] / s(6) }); });
      }
    }
  }
}

// ---- where does it belong?
export interface Match { /** GPS time of the recording at the first picture */ at: number; by: 'gps' | 'motion' }
type Line = { t: number[]; v: number[] };
/** Mean over +-half around each step of a grid; NaN where there is nothing. */
function grid(l: Line, from: number, step: number, n: number, half: number): Float64Array {
  const o = new Float64Array(n).fill(NaN); let a = 0, b = 0, s = 0;
  for (let i = 0; i < n; i++) { const x = from + i * step; while (b < l.t.length && l.t[b] <= x + half) s += l.v[b++]; while (a < b && l.t[a] < x - half) s -= l.v[a++]; if (b > a) o[i] = s / (b - a); }
  return o;
}
/** How well b fits a when b begins k steps after a does. speed: share of the variation explained; otherwise the correlation. */
function fit(a: Float64Array, b: Float64Array, k: number, need: number, speed: boolean): number {
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
  for (let i = Math.max(0, -k), e = Math.min(b.length, a.length - k); i < e; i++) { const x = a[i + k], y = b[i]; if (x !== x || y !== y) continue; n++; sa += x; sb += y; aa += x * x; bb += y * y; ab += x * y; }
  if (n < need) return -1;
  const va = aa / n - (sa / n) ** 2, vb = bb / n - (sb / n) ** 2;
  if (speed) return va < 4 ? -1 : 1 - (aa - 2 * ab + bb) / n / va;
  return va < 1e-6 || vb < 1e-6 ? 0 : (ab / n - (sa * sb) / n / n) / Math.sqrt(va * vb);
}
interface Pair { a: Line; b: Line; speed: boolean; abs?: boolean; half: number }
function search(pairs: Pair[], lo: number, hi: number, t0: number, t1: number, len: number): { at: number; score: number; next: number } | null {
  const score = (step: number, half: number, from: number, to: number) => {
    const na = Math.ceil((t1 - t0) / step) + 1, nb = Math.ceil(len / step) + 1, g = pairs.map((p) => [grid(p.a, t0, step, na, Math.max(half, p.half)), grid(p.b, 0, step, nb, Math.max(half, p.half))]);
    const need = Math.max(6 / step, 0.55 * Math.min(t1 - t0, len) / step), out: { at: number; s: number }[] = [];
    for (let k = Math.ceil((from - t0) / step); k <= (to - t0) / step; k++) { let s = 0, bad = false; pairs.forEach((p, i) => { let f = fit(g[i][0], g[i][1], k, need, p.speed); if (f <= -1) bad = true; if (p.abs) f = Math.abs(f); s += f / pairs.length; }); if (!bad) out.push({ at: t0 + k * step, s }); }
    return out;
  };
  const rough = score(0.5, 0.25, lo, hi); if (!rough.length) return null;
  const top = rough.reduce((a, b) => (b.s > a.s ? b : a)), next = rough.filter((x) => Math.abs(x.at - top.at) > 4).reduce((a, b) => Math.max(a, b.s), -1);
  const fine = score(0.05, 0.05, top.at - 1, top.at + 1); if (!fine.length) return null;
  let j = 0; fine.forEach((x, i) => { if (x.s > fine[j].s) j = i; });
  const y0 = fine[j - 1]?.s, y1 = fine[j].s, y2 = fine[j + 1]?.s, d = y0 !== undefined && y2 !== undefined && y0 - 2 * y1 + y2 < 0 ? (0.5 * (y0 - y2)) / (y0 - 2 * y1 + y2) : 0;
  return { at: fine[j].at + d * 0.05, score: y1, next };
}
/** utcOff: UTC minus GPS time of the recording, s, as the phone's clock saw it. null = no place found that is clearly the right one. */
export function match(tm: Telemetry, s: readonly Sample[], utcOff: number): Match | null {
  if (s.length < 20) return null;
  const t0 = s[0].t, t1 = s[s.length - 1].t, len = Math.max(tm.dur, tm.acc[tm.acc.length - 1]?.t ?? 0, tm.gps[tm.gps.length - 1]?.t ?? 0), t = s.map((x) => x.t), ends: [number, number] = [t0 - len, t1];
  const clock = tm.gps.map((x) => x.utc - x.t - utcOff).filter(Number.isFinite).sort((a, b) => a - b), said = clock.length ? clock[clock.length >> 1] : NaN;
  if (tm.gps.length > 20) {
    const p: Pair[] = [{ a: { t, v: s.map((x) => x.v) }, b: { t: tm.gps.map((x) => x.t), v: tm.gps.map((x) => x.v) }, speed: true, half: 0.12 }];
    // both clocks come from satellites or the network: look near there first
    if (Number.isFinite(said) && said > ends[0] && said < ends[1]) { const r = search(p, said - 6, said + 6, t0, t1, len); if (r && r.score > 0.9) return { at: r.at, by: 'gps' }; }
    const r = search(p, ends[0], ends[1], t0, t1, len);
    if (r && r.score > 0.95 && 1 - r.score < 0.4 * (1 - r.next)) return { at: r.at, by: 'gps' };
  }
  if (tm.acc.length > 200) {
    // however the camera is turned: the part of the force across gravity, and the turning about it
    const up = [0, 1, 2].map((j) => tm.acc.reduce((a, x) => a + x.x[j], 0) / tm.acc.length), n = Math.hypot(...up) || 1, u = up.map((x) => x / n), dot = (x: number[]) => x[0] * u[0] + x[1] * u[1] + x[2] * u[2];
    const g = gForces(s), low = [0, 1, 2].map((j) => ({ t: tm.acc.map((x) => x.t), v: tm.acc.map((x) => x.x[j]) })), step = 0.05, cells = Math.ceil(len / step), sm = low.map((l) => grid(l, 0, step, cells, 0.3));
    const side: Line = { t: [], v: [] }; for (let i = 0; i < cells; i++) { const x = sm.map((q) => q[i]), d = dot(x); if (Number.isFinite(d)) { side.t.push(i * step); side.v.push(Math.sqrt(Math.max(0, x[0] ** 2 + x[1] ** 2 + x[2] ** 2 - d * d)) / G); } }
    const pairs: Pair[] = [{ a: { t, v: t.map((_, i) => Math.hypot(g.lon[i], g.lat[i])) }, b: side, speed: false, half: 0.15 }];
    const turn = s.map((x, i) => (x.v > 3 ? (g.lat[i] * G) / x.v : 0));
    if (tm.gyr.length > 200 && Math.sqrt(turn.reduce((a, x) => a + x * x, 0) / turn.length) > 0.04) pairs.push({ a: { t, v: turn }, b: { t: tm.gyr.map((x) => x.t), v: tm.gyr.map((x) => dot(x.x)) }, speed: false, abs: true, half: 0.15 });
    const r = search(pairs, ends[0], ends[1], t0, t1, len);
    if (r && r.score > 0.7 && 1 - r.score < 0.7 * (1 - r.next)) return { at: r.at, by: 'motion' };
  }
  return null;
}
export const speedAt = (tm: Telemetry, t: number) => interp(tm.gps.map((x) => x.t), tm.gps.map((x) => x.v), t);
