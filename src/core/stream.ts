// GPS board line protocol -> Sample. Understands two firmwares:
//   XIAO-C6-Apex      G,t_us,itow_ms,fix,sats,lat,lon,alt,speed,heading,vel_down,hacc,vacc,sacc,pdop,utc_ms
//                       and from firmware 1.3  ,vel_north,vel_east,corrected
//                     I,t_us,ax,ay,az,gx,gy,gz     the motion sensor, from firmware 1.2
//   XIAO-C6-GPS-IMU   GPS,t_us,itow_ms,fix,sats,lat,lon,alt,speed,heading,hacc,vacc,sacc,pdop
import type { Sample } from './types.ts';
import type { V3 } from './mount.ts';

const WEEK = 604800;

export class LineSplitter {
  private buf = '';
  feed(text: string, onLine: (l: string) => void) {
    const parts = (this.buf + text).split('\n');
    this.buf = parts.pop()!;
    if (this.buf.length > 4096) this.buf = '';
    for (const p of parts) onLine(p.endsWith('\r') ? p.slice(0, -1) : p);
  }
  reset() { this.buf = ''; }
}

export class GpsParser {
  private week = 0;
  private last = -Infinity;
  /** UTC ms of the newest fix, 0 when unknown. */
  utcMs = 0;
  /** The newest fix uses correction signals (WAAS and the like); null when the firmware doesn't say. */
  corrected: boolean | null = null;
  /** Board clock (micros) of the newest line. */
  us = 0;

  /** A Sample, or null when the line isn't a usable new GPS line. */
  parse(line: string): Sample | null {
    const neu = line.startsWith('G,');
    if (!neu && !line.startsWith('GPS,')) return null;
    const p = line.split(',');
    if (p.length < (neu ? 16 : 14)) return null;
    const x = p.slice(1).map((s) => (s === '' ? NaN : Number(s)));
    const [us, itow, fix, sats, lat, lon, alt, v, hdg] = x;
    const vd = neu ? x[9] : NaN, o = neu ? 10 : 9;
    const hacc = x[o], sacc = x[o + 2];
    if (![itow, fix, sats, lat, lon, alt, v, hdg, hacc, sacc].every(Number.isFinite)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    let t = itow / 1000 + this.week * WEEK;
    if (t < this.last - WEEK / 2) { this.week++; t += WEEK; }     // GPS week rollover (Saturday night)
    if (t <= this.last) {
      if (this.last - t < 5) return null;                          // repeated or late epoch
      this.week = 0; t = itow / 1000;                              // receiver restarted its clock
    }
    this.last = t; this.us = us;
    this.utcMs = neu && x[14] > 0 ? x[14] : 0;
    this.corrected = neu && Number.isFinite(x[17]) ? x[17] > 0 : null;
    return { t, lat, lon, alt, v, hdg, vd: Number.isFinite(vd) ? vd : NaN, ...(neu && Number.isFinite(x[15]) && Number.isFinite(x[16]) ? { vn: x[15], ve: x[16] } : {}), hacc, sacc, sats, fix };
  }
}

/** Motion sensor line: m/s2 and deg/s, sensor axes. */
export function parseImu(line: string): { us: number; a: V3; g: V3 } | null {
  if (!line.startsWith('I,')) return null;
  const x = line.slice(2).split(',').map(Number);
  return x.length === 7 && x.every(Number.isFinite) && line.indexOf(',,') < 0 ? { us: x[0], a: [x[1], x[2], x[3]], g: [x[4], x[5], x[6]] } : null;
}

export interface Status { /** Tells boards of a kind apart, from firmware 1.6 on. */ id: string; /** Motion sensor on the board; '' when the firmware doesn't say. */ imu: string; aid: { ok: number; bad: number } | null;
  fw: string; gpsHz: number; gnss: string; measuredHz: number; dropKB: number; messages: string[];
  /** What the receiver hears: satellites, those it uses, and its strongest signal (dB-Hz). */
  sky: { seen: number; used: number; best: number; at: number } | null }
export const newStatus = (): Status => ({ id: '', imu: '', aid: null, fw: '', gpsHz: 0, gnss: '', measuredHz: 0, dropKB: 0, messages: [], sky: null });

/** Pull what the Device screen shows out of the board's "#" lines. */
export function parseStatus(line: string, st: Status) {
  const kv = (k: string) => new RegExp(`\\b${k}=(\\S+)`).exec(line)?.[1];
  if (line.startsWith('# cfg')) { st.gpsHz = Number(kv('gps_hz') ?? st.gpsHz); st.gnss = kv('gnss') ?? st.gnss; st.fw = kv('fw') ?? 'gps-imu'; st.imu = kv('imu') ?? ''; st.id = kv('id') ?? ''; }
  else if (line.startsWith('# aid')) st.aid = { ok: Number(kv('ok') ?? 0), bad: Number(kv('bad') ?? 0) };
  else if (line.startsWith('# stat')) st.measuredHz = Number(kv('gps_hz') ?? 0);
  else if (line.startsWith('# sky')) st.sky = { seen: Number(kv('seen') ?? 0), used: Number(kv('used') ?? 0), best: Number(/top=[^:\s]*:(\d+)/.exec(line)?.[1] ?? 0), at: Date.now() };
  else if (line.startsWith('# wifi')) st.dropKB = Number(kv('drop_kBps') ?? 0);
  else if (!line.startsWith('#cols')) { st.messages.push(line); if (st.messages.length > 40) st.messages.shift(); }
}