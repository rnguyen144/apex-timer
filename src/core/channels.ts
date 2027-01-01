// Everything that can be plotted for a recording: from GPS and motion sensor, from the car, and worked out from both.
import type { Rec, Sample } from './types.ts';
import { own } from './obd.ts';
import { VIEWS } from './live.ts';
import { chAt, type Channel, type Channels } from './cardata.ts';
import { cumDist, gForces, seek } from './trace.ts';
import { angDiff } from './geo.ts';
import { G } from './units.ts';

export interface Ch extends Channel { id: string; group: string; /** Read from the car itself. */ car?: boolean }
export interface CarInfo { weightKg: number; gears?: number[] }

const AIR = 1.2, CDA = 0.68, ROLL = 0.013;       // air density, drag area (m2) and rolling resistance of an ordinary car
const RAD = Math.PI / 180;
/** kPa over the air outside that only a turbo or supercharger reaches. */
export const BOOSTED = 8;

const smooth = (t: readonly number[], v: readonly number[], half: number): number[] => {
  const out = new Array<number>(v.length); let a = 0, b = 0, s = 0, n = 0;
  for (let i = 0; i < v.length; i++) {
    while (b < v.length && t[b] <= t[i] + half) { if (Number.isFinite(v[b])) { s += v[b]; n++; } b++; }
    while (t[a] < t[i] - half) { if (Number.isFinite(v[a])) { s -= v[a]; n--; } a++; }
    out[i] = n ? s / n : NaN;
  }
  return out;
};

/** Power at the wheels, W: what it takes to speed the car up, climb, and push through the air. */
export function wheelPower(s: readonly Sample[], lon: readonly number[], kg: number): number[] {
  const t = s.map((x) => x.t), climb = smooth(t, s.map((x) => (Number.isFinite(x.vd) ? -x.vd : 0)), 0.5);
  return s.map((x, i) => (x.v < 1.5 ? 0 : kg * lon[i] * G * x.v + kg * G * climb[i] + 0.5 * AIR * CDA * x.v ** 3 + ROLL * kg * G * x.v));
}

/** Gear from engine turns per metre; 0 = none (clutch, neutral, shifting). */
export function gearOf(rpm: number, v: number, gears: readonly number[]): number {
  if (!(v > 1.5) || !(rpm > 600)) return 0;
  const k = rpm / 60 / v; let best = 0, off = 0.07;
  gears.forEach((g, i) => { const d = Math.abs(k / g - 1); if (d < off) { off = d; best = i + 1; } });
  return best;
}
/** Find the gears of a car from a drive: engine turns per metre pile up at a few values.
 *  null when it can't be sure: a drive has to start from a stop, and use at least three gears in a row. */
export function findGears(rpm: { t: readonly number[]; v: readonly number[] }, s: readonly Sample[]): number[] | null {
  const STEP = 0.015, bins = new Map<number, { n: number; sum: number; vmin: number }>();
  let prev = NaN, held = 0;
  for (const x of s) {
    const r = chAt(rpm, x.t, 0.3), k = r / 60 / x.v;
    if (!(x.v > 2) || !(r > 1000) || !(k > 0.5 && k < 20)) { held = 0; prev = NaN; continue; }
    held = Math.abs(k / prev - 1) < 0.02 ? held + 1 : 0; prev = k;
    if (held < 2) continue;                                         // only while the ratio holds: not while the clutch slips
    const i = Math.round(Math.log(k) / STEP), b = bins.get(i) ?? { n: 0, sum: 0, vmin: Infinity };
    b.n++; b.sum += k; b.vmin = Math.min(b.vmin, x.v); bins.set(i, b);
  }
  const total = [...bins.values()].reduce((a, b) => a + b.n, 0);
  if (total < 60) return null;
  const at = (i: number) => bins.get(i)?.n ?? 0, peaks: { k: number; vmin: number }[] = [];
  for (const i of [...bins.keys()].sort((a, b) => b - a)) {
    const n = at(i - 1) + at(i) + at(i + 1);
    if (n < Math.max(6, total * 0.01) || at(i) < at(i - 1) || at(i) <= at(i + 1)) continue;
    const near = [i - 1, i, i + 1].map((j) => bins.get(j)).filter((b) => !!b), k = near.reduce((a, b) => a + b.sum, 0) / near.reduce((a, b) => a + b.n, 0);
    if (peaks.length && peaks[peaks.length - 1].k / k < 1.1) continue;
    peaks.push({ k, vmin: Math.min(...near.map((b) => b.vmin)) });
  }
  // 1st turns the engine more than 5 times per metre in practically every car, and is used at low speed; otherwise 1st was never seen
  if (peaks.length < 3 || peaks[0].vmin > 10 || peaks[0].k < 5.2) return null;
  for (let i = 1; i < peaks.length; i++) if (peaks[i - 1].k / peaks[i].k > 2.2) return null;      // a gear in between is missing
  return peaks.slice(0, 10).map((p) => Math.round(p.k * 1000) / 1000);
}

/** All channels of a recording, or of a part of it (samples of one lap, say). */
export function channelsOf(s: readonly Sample[], ch: Channels | undefined, car: CarInfo): Ch[] {
  const t = s.map((x) => x.t), g = gForces(s), out: Ch[] = [];
  const add = (id: string, label: string, unit: string, digits: number, group: string, v: number[], tt = t, car?: boolean) => { if (v.some(Number.isFinite)) out.push({ id, label, unit, digits, group, t: tt, v, ...(car ? { car } : {}) }); };
  const on = (c: Channel | undefined) => (c ? t.map((x) => chAt(c, x, 0.6)) : null), v = s.map((x) => x.v), pw = wheelPower(s, g.lon, car.weightKg);
  add('speed', 'Speed', 'm/s', 1, 'Motion', v);
  add('glon', 'Acceleration', 'g', 2, 'Motion', g.lon);
  add('glat', 'Side g', 'g', 2, 'Motion', g.lat);
  add('gsum', 'Total g', 'g', 2, 'Motion', g.lon.map((x, i) => Math.hypot(x, g.lat[i])));
  add('power', 'Wheel power', 'W', 0, 'Motion', smooth(t, pw, 0.15));
  const hu: number[] = []; s.forEach((x, i) => hu.push(i ? hu[i - 1] + angDiff(x.hdg, s[i - 1].hdg) : 0));
  add('turn', 'Turning rate', '°/s', 1, 'Motion', s.map((x, i) => (x.v > 3 ? (g.lat[i] * G) / x.v / RAD : 0)));
  add('radius', 'Corner radius', 'm', 0, 'Motion', s.map((x, i) => { const a = Math.abs(g.lat[i]) * G; return a > 0.8 && x.v > 3 ? Math.min(500, x.v ** 2 / a) : NaN; }));
  add('alt', 'Height', 'm', 1, 'Road', s.map((x) => x.alt));
  const vd = s.some((x) => Number.isFinite(x.vd)) ? smooth(t, s.map((x) => x.vd), 0.8) : [];
  add('slope', 'Road slope', '%', 1, 'Road', vd.map((x, i) => (s[i].v > 5 ? (-x / s[i].v) * 100 : NaN)));
  for (const [id, c] of Object.entries(ch ?? {})) {
    let i = 0, j = c.t.length; while (i < j && c.t[i] < t[0] - 1) i++; while (j > i && c.t[j - 1] > t[t.length - 1] + 1) j--;
    add(id, c.label, c.unit, c.digits, c.group ?? 'Car', c.v.slice(i, j), c.t.slice(i, j), true);
  }
  const pick = (...ids: string[]) => ids.map((i) => ch?.[i]).find(Boolean), rpm = on(pick('rpm', 'p987.rpm'));
  if (rpm) {
    if (car.gears?.length) add('gear', 'Gear', '', 0, 'Worked out', rpm.map((r, i) => gearOf(r, v[i], car.gears!)));
    // torque as the wheels see it, turned back through the gearing
    add('torque', 'Torque (from wheel power)', 'Nm', 0, 'Worked out', smooth(t, rpm.map((r, i) => (r > 900 && v[i] > 2 ? pw[i] / ((r / 60) * 2 * Math.PI) : NaN)), 0.15));
    add('ratio', 'Engine turns per metre', '1/m', 2, 'Worked out', rpm.map((r, i) => (v[i] > 2 ? r / 60 / v[i] : NaN)));
  }
  const map = ch?.map, baro = ch?.baro;
  if (map) { const b = map.v.map((x, i) => x - (baro ? chAt(baro, map.t[i], 1e9) : 101)); if (b.some((x) => x > BOOSTED)) add('boost', 'Boost', 'kPa', 0, 'Worked out', b, map.t); }
  const lam = pick('lam1', 'lam1b'); if (lam) add('afr', 'Air to fuel (petrol)', ':1', 1, 'Worked out', lam.v.map((x) => x * 14.7), lam.t);
  const maf = on(pick('maf', 'p987.maf')), rate = on(ch?.fuelrate);
  if (maf || rate) {
    const lph = t.map((_, i) => (rate ? rate[i] : ((maf![i] / 14.7) * 3600) / 745));
    if (!rate) add('fuelcalc', 'Fuel use (from air flow)', 'L/h', 1, 'Worked out', lph);
    add('economy', 'Economy', 'km/L', 1, 'Worked out', smooth(t, lph.map((x, i) => (v[i] > 3 && x > 0.2 ? Math.min(100, (v[i] * 3.6) / x) : NaN)), 1));
  }
  const w = ['wfl', 'wfr', 'wrl', 'wrr'].map((x) => on(pick(...own(x))));
  if (w.every(Boolean)) {
    const [fl, fr, rl, rr] = w as number[][], slip = (a: number[], b: number[]) => t.map((_, i) => (v[i] > 3 ? ((a[i] + b[i]) / 2 / v[i] - 1) * 100 : NaN));
    add('slipf', 'Front wheel slip', '%', 1, 'Worked out', slip(fl, fr)); add('slipr', 'Rear wheel slip', '%', 1, 'Worked out', slip(rl, rr));
    add('diffr', 'Rear wheels, right minus left', 'm/s', 1, 'Worked out', t.map((_, i) => rr[i] - rl[i]));
  }
  add('hacc', 'GPS position error', 'm', 1, 'GPS', s.map((x) => x.hacc)); add('sacc', 'GPS speed error', 'm/s', 2, 'GPS', s.map((x) => x.sacc)); add('sats', 'Satellites', '', 0, 'GPS', s.map((x) => x.sats));
  return out;
}

export type ViewKind = keyof typeof VIEWS;
/** Channels to chart. The user's choice for this kind of view, as far as this recording has them; else the usual ones,
 *  and when none of those is from the car, the first few that are: a car with only its own signals shows something too. */
export function chosenOf(kind: ViewKind, all: readonly Ch[], mine: readonly string[] = []): string[] {
  const has = (ids: readonly string[]) => ids.filter((id) => all.some((c) => c.id === id)), v = has(mine);
  if (v.length) return v;
  const usual = has(VIEWS[kind]);
  if (kind === 'live') return usual;
  const out = usual.length >= 3 ? usual : [...new Set([...has(['speed', 'glon', 'glat', 'power']), ...usual])];
  return all.some((c) => c.car && out.includes(c.id)) ? out : [...out, ...all.filter((c) => c.car).slice(0, 3).map((c) => c.id)];
}

export interface Range { min: number; max: number; mean: number }
/** Lowest, highest and time-weighted mean between two times. */
export function range(c: { t: readonly number[]; v: readonly number[] }, a: number, b: number): Range | null {
  let min = Infinity, max = -Infinity, sum = 0, w = 0;
  const n = c.t.length; if (!n || b < c.t[0] || a > c.t[n - 1]) return null;
  let i = c.t[0] >= a ? 0 : seek(c.t, a); if (c.t[i] < a) i++;
  const ends = [chAt(c, a, 0), chAt(c, b, 0)];
  for (const x of ends) if (Number.isFinite(x)) { min = Math.min(min, x); max = Math.max(max, x); }
  let pt = a, pv = ends[0];
  for (; i <= n; i++) {
    const last = i === n || c.t[i] > b, t = last ? b : c.t[i], v = last ? ends[1] : c.v[i];
    if (Number.isFinite(v)) { min = Math.min(min, v); max = Math.max(max, v); if (Number.isFinite(pv)) { sum += ((v + pv) / 2) * (t - pt); w += t - pt; } }
    pt = t; pv = v; if (last) break;
  }
  return max >= min ? { min, max, mean: w > 0 ? sum / w : (min + max) / 2 } : null;
}

export interface Pull { t0: number; t1: number; gear: number; rpm: number[]; power: number[]; torque: number[]; peakP: number; peakT: number; atP: number; atT: number }
/** Full-throttle pulls in one gear, as a dyno would plot them. Without a throttle channel, any steady strong pull counts. */
export function dynoPulls(s: readonly Sample[], ch: Channels | undefined, car: CarInfo): Pull[] {
  const r = ch?.rpm ?? ch?.['p987.rpm'];
  if (!r || s.length < 10) return [];
  const g = gForces(s), t = s.map((x) => x.t), pw = smooth(t, wheelPower(s, g.lon, car.weightKg), 0.2), rpm = t.map((x) => chAt(r, x, 0.4)), thr = ch?.pedal ?? ch?.throttle;
  const top = thr ? Math.max(...thr.v.filter(Number.isFinite)) : NaN, out: Pull[] = [];
  let from = -1;
  const end = (to: number) => {
    if (from < 0) return; const a = from; from = -1;
    if (rpm[to] - rpm[a] < 1200 || t[to] - t[a] < 0.8) return;
    const p: Pull = { t0: t[a], t1: t[to], gear: car.gears ? gearOf(rpm[(a + to) >> 1], s[(a + to) >> 1].v, car.gears) : 0, rpm: [], power: [], torque: [], peakP: 0, peakT: 0, atP: 0, atT: 0 };
    for (let lo = Math.ceil(rpm[a] / 100) * 100; lo <= rpm[to]; lo += 100) {
      const v: number[] = []; for (let i = a; i <= to; i++) if (Math.abs(rpm[i] - lo) < 120) v.push(pw[i]);
      if (!v.length) continue;
      const P = v.reduce((x, y) => x + y, 0) / v.length, T = P / ((lo / 60) * 2 * Math.PI);
      p.rpm.push(lo); p.power.push(P); p.torque.push(T);
      if (P > p.peakP) { p.peakP = P; p.atP = lo; } if (T > p.peakT) { p.peakT = T; p.atT = lo; }
    }
    if (p.rpm.length >= 8) out.push(p);
  };
  for (let i = 1; i < s.length; i++) {
    const k = rpm[i] / s[i].v, k0 = rpm[i - 1] / s[i - 1].v, full = thr ? chAt(thr, t[i], 0.5) > top * 0.88 && top > 50 : g.lon[i] > 0.12;
    const ok = full && s[i].v > 4 && rpm[i] > 1500 && Math.abs(k / k0 - 1) < 0.035 && g.lon[i] > 0.04 && (from < 0 || Math.abs(k / (rpm[from] / s[from].v) - 1) < 0.06);
    if (ok) { if (from < 0) from = i; } else end(i - 1);
  }
  end(s.length - 1);
  return out.sort((a, b) => b.peakP - a.peakP);
}
export const distOf = (s: readonly Sample[]) => ({ t: s.map((x) => x.t), d: cumDist(s) });
export type { Rec };
