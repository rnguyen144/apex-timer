export const MPH = 0.44704, KMH = 1 / 3.6, FT = 0.3048, MILE = 1609.344, G = 9.80665, LB = 0.45359237;
export type Units = 'imperial' | 'metric';

export const speedVal = (v: number, u: Units) => (u === 'imperial' ? v / MPH : v / KMH);
export const speedUnit = (u: Units) => (u === 'imperial' ? 'mph' : 'km/h');
export const speedFrom = (x: number, u: Units) => (u === 'imperial' ? x * MPH : x * KMH);
export const distVal = (m: number, u: Units) => (u === 'imperial' ? m / FT : m);
export const distUnit = (u: Units) => (u === 'imperial' ? 'ft' : 'm');

export const fmt = (v: number | null | undefined, d = 1, dash = '--') =>
  v === null || v === undefined || !Number.isFinite(v) ? dash : v.toFixed(d);

/** 83.4567 -> 1:23.457 (rounded first, so 59.9996 becomes 1:00.000). */
export function lapTime(s: number | null | undefined, d = 3): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return '--:--.---'.slice(0, d ? 6 + d : 5);
  const neg = s < 0;
  const k = 10 ** d, n = Math.round(Math.abs(s) * k);
  const min = Math.floor(n / (60 * k)), sec = (n - min * 60 * k) / k;
  return `${neg ? '-' : ''}${min}:${sec.toFixed(d).padStart(d ? 3 + d : 2, '0')}`;
}
export const signed = (v: number, d = 2) => (Number.isFinite(v) ? (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(d) : '--');