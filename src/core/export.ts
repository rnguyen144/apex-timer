// Recordings to and from files.
import type { DragRec, Rec, Sample } from './types.ts';
import { cumDist, gForces, sampleAt } from './trace.ts';
import { chAt } from './cardata.ts';
import { own, shown } from './obd.ts';
import { fmt, lapTime, speedUnit, speedVal, type Units } from './units.ts';

const p2 = (n: number, w = 2) => String(n).padStart(w, '0');
const COLS = ['t', 'lat', 'lon', 'alt', 'v', 'hdg', 'vd', 'hacc', 'sacc', 'sats', 'fix'] as const;
const DIG: Record<(typeof COLS)[number], number> = { t: 3, lat: 7, lon: 7, alt: 2, v: 3, hdg: 2, vd: 3, hacc: 2, sacc: 3, sats: 0, fix: 0 };

/** Compact JSON: samples as columns. Also the format for sharing with another phone. */
export function pack(r: Rec): string {
  const cols: Record<string, (number | null)[]> = {};
  for (const c of COLS) cols[c] = r.samples.map((s) => (Number.isFinite(s[c]) ? Number(s[c].toFixed(DIG[c])) : null));
  return JSON.stringify({ apex: 1, ...r, samples: cols });
}
export function unpack(text: string): Rec {
  const o = JSON.parse(text);
  if (o?.apex !== 1 || (o.kind !== 'drag' && o.kind !== 'lap') || !Array.isArray(o.samples?.t)) throw new Error('Not an Apex recording');
  if (!Array.isArray(o.kind === 'drag' ? o.results : o.laps)) throw new Error('Damaged recording');
  const n = o.samples.t.length;
  for (const c of COLS) if (!Array.isArray(o.samples[c]) || o.samples[c].length !== n) throw new Error('Damaged recording');
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const s: any = {};
    for (const c of COLS) s[c] = o.samples[c][i] ?? NaN;
    samples.push(s);
  }
  const { apex: _, ...rest } = o;
  if (rest.ch) for (const [k, c] of Object.entries<any>(rest.ch)) { if (Array.isArray(c?.t) && Array.isArray(c.v) && c.t.length === c.v.length) c.v = c.v.map((x: number | null) => x ?? NaN); else delete rest.ch[k]; }
  return { ...rest, samples } as Rec;
}

export function toCsv(r: Rec): string {
  const d = cumDist(r.samples), g = gForces(r.samples), t0 = r.samples[0]?.t ?? 0;
  const lapOf = (t: number) => (r.kind === 'lap' ? r.laps.find((l) => t >= l.t0 && t < l.t1)?.n ?? '' : '');
  const extra = Object.values(r.ch ?? {}).map((c) => ({ c, u: shown(c.unit, c.digits, 'metric') }));
  const rows = r.samples.map((s, i) => [
    (s.t - t0).toFixed(3), new Date((s.t + r.wallOff) * 1000).toISOString(), lapOf(s.t), s.lat.toFixed(7), s.lon.toFixed(7), s.alt.toFixed(2),
    (s.v * 3.6).toFixed(2), (s.v / 0.44704).toFixed(2), d[i].toFixed(2), g.lon[i].toFixed(3), g.lat[i].toFixed(3), s.hdg.toFixed(1), s.sats, s.hacc.toFixed(2),
    ...extra.map(({ c, u }) => { const x = chAt(c, s.t); return Number.isFinite(x) ? (x * u.k + u.o).toFixed(Math.max(u.digits, 0) + 1) : ''; }),
  ].join(','));
  return 'time_s,utc,lap,lat,lon,altitude_m,speed_kmh,speed_mph,distance_m,accel_g,lateral_g,heading_deg,satellites,hacc_m' + extra.map(({ c, u }) => `,"${c.label}${u.unit ? ` (${u.unit})` : ''}"`).join('') + '\n' + rows.join('\n') + '\n';
}

/** Racelogic VBO (Circuit Tools and others): positions in minutes, west positive. */
export function toVbo(r: Rec): string {
  const sg = (v: number, d: number, w: number) => (v < 0 ? '-' : '+') + Math.abs(v).toFixed(d).padStart(w, '0');
  const la = (v: number) => sg(v * 60, 5, 11), lo = (v: number) => sg(-v * 60, 5, 11);
  const c = new Date(r.date), L: string[] = [];
  L.push(`File created on ${p2(c.getUTCDate())}/${p2(c.getUTCMonth() + 1)}/${c.getUTCFullYear()} at ${p2(c.getUTCHours())}:${p2(c.getUTCMinutes())}:${p2(c.getUTCSeconds())}`, '');
  L.push('[header]', 'satellites', 'time', 'latitude', 'longitude', 'velocity kmh', 'heading', 'height', '');
  L.push('[comments]', 'Apex GPS timer', `${r.carName} ${r.driver}`.trim(), '');
  if (r.kind === 'lap') {
    const line = (name: string, x: typeof r.track.start) => `${name} ${lo(x.a[1])} ${la(x.a[0])} ${lo(x.b[1])} ${la(x.b[0])}`;
    L.push('[laptiming]', line('Start', r.track.start));
    if (r.track.finish && !r.track.closed) L.push(line('Finish', r.track.finish));
    for (const s of r.track.sectors) L.push(line('Split', s));
    L.push('');
  }
  L.push('[column names]', 'sats time lat long velocity heading height', '', '[data]');
  for (const s of r.samples) {
    const u = new Date(Math.round((s.t + r.wallOff) * 1000)), hdg = ((s.hdg % 360) + 360) % 360;
    L.push(`${p2(s.sats, 3)} ${p2(u.getUTCHours())}${p2(u.getUTCMinutes())}${p2(u.getUTCSeconds())}.${p2(u.getUTCMilliseconds(), 3)} ${la(s.lat)} ${lo(s.lon)} ${(s.v * 3.6).toFixed(3).padStart(7, '0')} ${hdg.toFixed(2).padStart(6, '0')} ${sg(s.alt, 2, 8)}`);
  }
  return L.join('\r\n') + '\r\n';
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function toGpx(r: Rec): string {
  const pts = r.samples.map((s) => `<trkpt lat="${s.lat.toFixed(7)}" lon="${s.lon.toFixed(7)}"><ele>${s.alt.toFixed(2)}</ele><time>${new Date((s.t + r.wallOff) * 1000).toISOString()}</time></trkpt>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Apex" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${xml(title(r))}</name><trkseg>\n${pts.join('\n')}\n</trkseg></trk></gpx>\n`;
}

export function title(r: Rec): string {
  if (r.kind === 'lap') return `${r.auto ? 'Drive' : r.track.name} - ${r.carName}`;
  const last = ['quarter', '0-60', '0-100k', '60-130', '100-200k', '60-0', '100-0k'].map((id) => r.results.find((x) => x.testId === id)).find(Boolean) ?? r.results[r.results.length - 1];
  return `${last ? last.label : r.brake ? 'Braking' : 'Run'} - ${r.carName}`;
}

export interface Overlay { /** Engine speed, gear and throttle, when the car sends them. */ car?: string; speed: string; unit: string; gLon: number; gLat: number; clock: string; line: string }
/** What the video overlay shows at GPS time t of a recording. */
export function overlayAt(r: Rec, t: number, u: Units, g = gForces(r.samples)): Overlay {
  const n = r.samples.length, inside = n > 1 && t >= r.samples[0].t && t <= r.samples[n - 1].t;
  let i = 0, hi = n - 1;
  while (hi - i > 1) { const m = (i + hi) >> 1; if (r.samples[m].t <= t) i = m; else hi = m; }
  let clock = '', line = '';
  if (r.kind === 'drag') {
    const from = r.results.length ? Math.min(...r.results.map((x) => x.tStart)) : r.samples[0]?.t ?? 0;
    const to = Math.max(from, ...r.results.map((x) => x.tEnd));
    clock = Math.max(0, Math.min(t, to) - from).toFixed(2);
    line = finished(r, t).map((x) => `${x.label} ${x.time.toFixed(2)}`).slice(-3).join('   ');
  } else {
    const lap = r.laps.find((l) => t >= l.t0 && t < l.t1), done = r.laps.filter((l) => l.t1 <= t), last = done[done.length - 1];
    clock = lap ? lapTime(t - lap.t0, 2) : '-:--';
    line = [lap ? `Lap ${lap.n}` : '', last ? `Last ${lapTime(last.time)}` : ''].filter(Boolean).join('   ');
  }
  const s = inside ? sampleAt(r.samples, t) : null;
  return { speed: s ? fmt(speedVal(s.v, u), 0) : '--', unit: speedUnit(u), gLon: s ? g.lon[i] : 0, gLat: s ? g.lat[i] : 0, clock, line, car: s ? carLine((id) => (r.ch?.[id] ? chAt(r.ch[id], t) : NaN)) : '' };
}
export function carLine(get: (id: string) => number, gear = NaN): string {
  const a = (...ids: string[]) => ids.map(get).find(Number.isFinite) ?? NaN, rpm = a('rpm', 'p987.rpm'), thr = a('pedal', 'prime.pedal', 'throttle'), brk = a(...own('brake'));
  return [Number.isFinite(rpm) ? `${Math.round(rpm / 10) * 10} rpm` : '', gear > 0 ? `gear ${gear}` : '', Number.isFinite(thr) ? `throttle ${thr.toFixed(0)}%` : '', brk > 1 ? `brake ${brk.toFixed(0)} bar` : ''].filter(Boolean).join('   ');
}
const finished = (r: DragRec, t: number) => r.results.filter((x) => x.tEnd <= t).sort((a, b) => a.tEnd - b.tEnd);

const STYLE = '&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1';
/** Subtitle overlay timed to a video; tools/burn-overlay.cmd puts it into the picture with ffmpeg. */
export function toAss(r: Rec, u: Units, videoStartT: number, duration: number, fps = 10): string {
  const ts = (s: number) => {
    const c = Math.max(0, Math.round(s * 100));
    return `${Math.floor(c / 360000)}:${p2(Math.floor(c / 6000) % 60)}:${p2(Math.floor(c / 100) % 60)}.${p2(c % 100)}`;
  };
  const g = gForces(r.samples), n = Number.isFinite(duration) ? Math.min(Math.floor(duration * fps), 4 * 3600 * fps) : 0;
  const L: string[] = ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1920', 'PlayResY: 1080', '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Speed,Arial,150,&H00FFFFFF,${STYLE},5,2,1,60,60,50,1`,
    `Style: Clock,Arial,90,&H0000E5FF,${STYLE},4,2,3,60,60,60,1`,
    `Style: Info,Arial,48,&H00FFFFFF,${STYLE},3,1,7,60,60,50,1`, '', '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];
  for (let k = 0; k < n; k++) {
    const o = overlayAt(r, videoStartT + k / fps, u, g);
    const say = (style: string, text: string) => L.push(`Dialogue: 0,${ts(k / fps)},${ts((k + 1) / fps)},${style},,0,0,0,,${text}`);
    say('Speed', `${o.speed}{\\fs56} ${o.unit}`);
    say('Clock', o.clock);
    say('Info', `${o.line}\\N${o.gLon.toFixed(2)} g accel   ${Math.abs(o.gLat).toFixed(2)} g side${o.car ? `\\N${o.car}` : ''}`);
  }
  return L.join('\n') + '\n';
}

export const fileName = (r: Rec) => {
  const d = new Date(r.date);
  return `apex_${r.kind}_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
};
