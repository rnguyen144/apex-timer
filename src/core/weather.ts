// Air density, density altitude and sea-level correction.
import type { Weather } from './types.ts';

export const RHO0 = 1.225;
/** Humid air density, kg/m3 (station pressure hPa, not sea-level pressure). */
export function airDensity(tempC: number, rh: number, hpa: number): number {
  const es = 6.1078 * Math.exp((17.2694 * tempC) / (tempC + 237.3));     // Tetens
  const pv = (Math.max(0, Math.min(100, rh)) / 100) * es, T = tempC + 273.15;
  return ((hpa - pv) * 100) / (287.05 * T) + (pv * 100) / (461.495 * T);
}
export const densityAltitude = (rho: number) => (288.15 / 0.0065) * (1 - (rho / RHO0) ** 0.234969);
export function makeWeather(tempC: number, rh: number, hpa: number, source: string, at = Date.now()): Weather {
  const rho = airDensity(tempC, rh, hpa);
  return { tempC, rh, hpa, daM: densityAltitude(rho), ratio: rho / RHO0, at, source };
}
/** Naturally aspirated power follows density, ET follows power^-1/3, trap speed power^1/3. */
export const correctedTime = (t: number, w: Weather) => t * Math.cbrt(w.ratio);
export const correctedSpeed = (v: number, w: Weather) => v / Math.cbrt(w.ratio);
/** Hale trap-speed power estimate. */
export const trapHp = (weightKg: number, trapMs: number) => (weightKg / 0.45359237) * (trapMs / 0.44704 / 234) ** 3;