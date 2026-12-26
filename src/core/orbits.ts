// A head start for the GPS receiver. Where the satellites are is broadcast by each of them, but only slowly: hearing it
// takes 30 s of clean signal per satellite, which never comes indoors or under trees. The same data is published on the
// internet, free and without an account (BKG, the German mapping agency: files in RINEX 3 format). This turns it into
// messages the u-blox receiver takes (UBX-MGA, M10 interface description).
export interface Orbit { sys: 'G' | 'E'; sv: number; toe: number; hex: string }      // toe: s since 1980-01-06, the middle of its validity

export const GPS_EPOCH = 315964800, LEAP = 18;       // unix s; GPS runs ahead of UTC by the leap seconds
const WEEK = 604800;
/** s either side of toe: how long a satellite's orbit stands. A GPS satellite sends a new one every two hours. */
export const AGE = { G: 2 * 3600, E: 4 * 3600 };

class Bytes {
  readonly b: Uint8Array; private d: DataView;
  bad = false;
  constructor(n: number) { this.b = new Uint8Array(n); this.d = new DataView(this.b.buffer); }
  /** v / 2^exp as an integer of `bytes` bytes at `at`. */
  put(at: number, bytes: 1 | 2 | 4, signed: boolean, v: number, exp = 0) {
    const x = Math.round(v * 2 ** -exp), lim = 2 ** (bytes * 8 - (signed ? 1 : 0));
    if (!Number.isFinite(x) || x >= lim || x < (signed ? -lim : 0)) { this.bad = true; return; }
    if (bytes === 1) this.d.setUint8(at, x & 255); else if (bytes === 2) this.d.setUint16(at, x & 65535, true); else this.d.setUint32(at, x >>> 0, true);
  }
}
/** A whole UBX-MGA message as hex. */
function frame(id: number, p: Uint8Array): string {
  const m = [0x13, id, p.length & 255, p.length >> 8, ...p];
  let a = 0, b = 0;
  for (const x of m) { a = (a + x) & 255; b = (b + a) & 255; }
  return [0xb5, 0x62, ...m, a, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
/** Half turns in -1..1. */
const semi = (rad: number) => { const x = rad / Math.PI; return x - 2 * Math.round(x / 2); };
const URA = [2.4, 3.4, 4.85, 6.85, 9.65, 13.65, 24, 48, 96, 192, 384, 768, 1536, 3072, 6144];
const sisa = (m: number) => (m < 0 ? 255 : m < 0.5 ? Math.round(m * 100) : m < 1 ? 50 + Math.round((m - 0.5) * 50) : m < 2 ? 75 + Math.round((m - 1) * 25) : m <= 6 ? 100 + Math.round((m - 2) * 6.25) : 255);

/** One satellite's record: the clock line and the lines after it, as numbers. */
function convert(sys: 'G' | 'E', sv: number, tocS: number, c: number[], x: number[]): Orbit | null {
  // x: IODE Crs dn M0 | Cuc e Cus sqrtA | toe Cic Om0 Cis | i0 Crc w OmDot | idot src week - | acc health tgd iodc/bgd | ...
  const [iode, crs, dn, m0, cuc, e, cus, sqrtA, toe, cic, om0, cis, i0, crc, w, omDot, idot, src, week, , acc, health, tgd, last] = x;
  if (health !== 0) return null;
  const gal = sys === 'E', p = new Bytes(gal ? 76 : 68), P = Math.PI;
  p.put(0, 1, false, 1); p.put(2, 1, false, sv);
  if (gal) {
    if (!(src & 1) && !(src & 4)) return null;                         // only the I/NAV message fits this receiver's signal
    p.put(4, 2, false, iode); p.put(6, 2, true, dn / P, -43); p.put(8, 4, true, semi(m0), -31); p.put(12, 4, false, e, -33); p.put(16, 4, false, sqrtA, -19);
    p.put(20, 4, true, semi(om0), -31); p.put(24, 4, true, semi(i0), -31); p.put(28, 4, true, semi(w), -31); p.put(32, 4, true, omDot / P, -43); p.put(36, 2, true, idot / P, -43);
    p.put(38, 2, true, cuc, -29); p.put(40, 2, true, cus, -29); p.put(42, 2, true, crc, -5); p.put(44, 2, true, crs, -5); p.put(46, 2, true, cic, -29); p.put(48, 2, true, cis, -29);
    p.put(50, 2, false, toe / 60); p.put(52, 4, true, c[0], -34); p.put(56, 4, true, c[1], -46); p.put(60, 1, true, c[2], -59); p.put(61, 1, false, sisa(acc)); p.put(62, 2, false, tocS / 60);
    p.put(64, 2, true, last, -32);
  } else {
    p.put(4, 1, false, x[25] > 4 ? 1 : 0); p.put(5, 1, false, URA.findIndex((u) => acc <= u) < 0 ? 15 : URA.findIndex((u) => acc <= u)); p.put(7, 1, true, tgd, -31);
    p.put(8, 2, false, last); p.put(10, 2, false, tocS / 16); p.put(13, 1, true, c[2], -55); p.put(14, 2, true, c[1], -43); p.put(16, 4, true, c[0], -31);
    p.put(20, 2, true, crs, -5); p.put(22, 2, true, dn / P, -43); p.put(24, 4, true, semi(m0), -31); p.put(28, 2, true, cuc, -29); p.put(30, 2, true, cus, -29); p.put(32, 4, false, e, -33); p.put(36, 4, false, sqrtA, -19);
    p.put(40, 2, false, toe / 16); p.put(42, 2, true, cic, -29); p.put(44, 4, true, semi(om0), -31); p.put(48, 2, true, cis, -29); p.put(50, 2, true, crc, -5);
    p.put(52, 4, true, semi(i0), -31); p.put(56, 4, true, semi(w), -31); p.put(60, 4, true, omDot / P, -43); p.put(64, 2, true, idot / P, -43);
  }
  return p.bad || !(week > 2000) ? null : { sys, sv, toe: week * WEEK + toe, hex: frame(gal ? 0x02 : 0x00, p.b) };
}

/** Reads a RINEX 3 navigation file piece by piece; keeps what is still valid at `now` (unix s). */
export class RinexReader {
  readonly found = new Map<string, Orbit>();
  private rest = '';
  private rec: string[] = [];
  private now: number;
  constructor(now: number) { this.now = now - GPS_EPOCH + LEAP; }
  feed(text: string) {
    const L = (this.rest + text).split('\n');
    this.rest = L.pop()!;
    for (const l of L) this.line(l);
  }
  end(): Orbit[] { if (this.rest) this.line(this.rest); this.rest = ''; this.flush(); return [...this.found.values()]; }
  private line(l: string) {
    if (/^[A-Z]\d\d \d{4} /.test(l)) { this.flush(); if (l[0] === 'G' || l[0] === 'E') this.rec = [l]; }
    else if (this.rec.length && l.startsWith('    ')) this.rec.push(l);
    else this.flush();
  }
  private flush() {
    const r = this.rec;
    this.rec = [];
    if (r.length < 7) return;
    const num = (l: string, at: number) => { const s = l.slice(at, at + 19).trim().replace(/D/i, 'e'); return s ? Number(s) : 0; };
    const h = r[0], sys = h[0] as 'G' | 'E', [y, mo, d, hh, mi, s] = h.slice(4, 23).trim().split(/\s+/).map(Number);
    const toc = Date.UTC(y, mo - 1, d, hh, mi, s) / 1000 - GPS_EPOCH;
    if (Math.abs(toc - this.now) > AGE.E + 7200) return;               // most of the file: skip early
    const o = convert(sys, Number(h.slice(1, 3)), ((toc % WEEK) + WEEK) % WEEK, [23, 42, 61].map((k) => num(h, k)), r.slice(1).flatMap((l) => [4, 23, 42, 61].map((k) => num(l, k))));
    if (!o || Math.abs(o.toe - this.now) > AGE[o.sys]) return;
    const key = o.sys + o.sv, old = this.found.get(key);
    if (!old || Math.abs(o.toe - this.now) <= Math.abs(old.toe - this.now)) this.found.set(key, o);
  }
}

export const usable = (o: readonly Orbit[], now: number) => o.filter((x) => Math.abs(x.toe - (now - GPS_EPOCH + LEAP)) < AGE[x.sys]);

/** Rough time, good to `acc` s. Must be sent right away. */
export function timeMsg(ms: number, acc = 2): string {
  const d = new Date(ms), p = new Bytes(24);
  p.put(0, 1, false, 0x10); p.put(3, 1, true, LEAP); p.put(4, 2, false, d.getUTCFullYear()); p.put(6, 1, false, d.getUTCMonth() + 1); p.put(7, 1, false, d.getUTCDate());
  p.put(8, 1, false, d.getUTCHours()); p.put(9, 1, false, d.getUTCMinutes()); p.put(10, 1, false, d.getUTCSeconds()); p.put(12, 4, false, d.getUTCMilliseconds() * 1e6); p.put(16, 2, false, acc);
  return frame(0x40, p.b);
}
/** Rough place, good to `accM`. */
export function placeMsg(lat: number, lon: number, accM: number): string {
  const p = new Bytes(20);
  p.put(0, 1, false, 1); p.put(4, 4, true, lat * 1e7); p.put(8, 4, true, lon * 1e7); p.put(12, 4, true, 0); p.put(16, 4, false, Math.min(4e7, accM) * 100);
  return frame(0x40, p.b);
}

const doy = (ms: number) => { const d = new Date(ms); return { y: d.getUTCFullYear(), n: Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1 }; };
/** Files to try, in order. S is collected from live streams and minutes old; R lags by two hours, a last resort.
 *  Just after midnight UTC today's file is still thin, so yesterday's is read as well. */
export function orbitUrls(ms: number): string[] {
  const url = (k: string, t: number) => { const { y, n } = doy(t), q = String(n).padStart(3, '0'); return `https://igs.bkg.bund.de/root_ftp/IGS/BRDC/${y}/${q}/BRDC00WRD_${k}_${y}${q}0000_01D_MN.rnx.gz`; };
  const young = ms % 864e5 < 4 * 3600e3, y = ms - 864e5;
  return young ? [url('S', ms), url('S', y), url('R', y)] : [url('S', ms), url('R', ms)];
}
/** Enough of the sky for a quick start. */
export const plenty = (o: readonly Orbit[]) => o.filter((x) => x.sys === 'G').length >= 26 && o.filter((x) => x.sys === 'E').length >= 18;
