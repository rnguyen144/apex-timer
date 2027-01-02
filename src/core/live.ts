// Values that are there without the car's help, or worked out from both. Same shape as car values, so every screen treats them alike.
import type { Def } from './obd.ts';

const d = (id: string, label: string, unit: string, digits: number, group: string): Def => ({ id, label, unit, digits, group, rate: 'fast', tx: '', rx: '', req: '', dec: () => NaN });
export const BASE: Def[] = [
  d('speed', 'Speed', 'm/s', 0, 'Motion'), d('glon', 'Acceleration', 'g', 2, 'Motion'), d('glat', 'Side g', 'g', 2, 'Motion'),
  d('power', 'Wheel power', 'W', 0, 'Motion'), d('alt', 'Height', 'm', 0, 'Road'), d('hdg', 'Heading', '°', 0, 'Road'),
  d('sats', 'Satellites', '', 0, 'GPS'), d('hacc', 'GPS position error', 'm', 1, 'GPS'), d('sacc', 'GPS speed error', 'm/s', 2, 'GPS'),
];
export const WORKED: Def[] = [d('gear', 'Gear', '', 0, 'Worked out'), d('boost', 'Boost', 'kPa', 0, 'Worked out'), d('afr', 'Air to fuel (petrol)', ':1', 1, 'Worked out'), d('slipr', 'Rear wheel slip', '%', 1, 'Worked out')];
/** Gauges to begin with, best first; those the car doesn't have are left out. */
export const DASH = ['prime.hvkw', 'prime.mgtq', 'prime.soc', 'throttle', 'boost', 'map', 'p987.brake', 'f30.brake', 'glon', 'glat', 'power', 'oil', 'p987.oil', 'p987.oilp', 'f30.oil', 'f30.oilp', 'f30.atf', 'coolant', 'iat', 'afr', 'ign', 'volts', 'alt', 'sats'];
/** Charts to begin with. */
export const VIEWS = { drag: ['speed', 'glon', 'rpm', 'throttle', 'power', 'prime.hvkw'], lap: ['speed', 'glat', 'throttle', 'p987.brake', 'f30.brake', 'rpm'], drive: ['speed', 'rpm', 'throttle', 'coolant', 'alt', 'prime.hvkw', 'prime.soc'], replay: ['speed', 'rpm', 'throttle', 'boost', 'p987.brake', 'f30.brake'], live: ['speed', 'rpm', 'p987.rpm'] };

/** Outside these a value turns red and is spoken once. In the unit of the value; `rpm`: only above this engine speed. */
export const ALARMS: Record<string, { lo?: number; hi?: number; rpm?: number; say: string }> = {
  coolant: { hi: 113, say: 'Coolant is hot' }, 'p987.coolant': { hi: 113, say: 'Engine is hot' }, oil: { hi: 135, say: 'Oil is hot' }, 'p987.oil': { hi: 135, say: 'Oil is hot' }, 'f30.oil': { hi: 140, say: 'Oil is hot' }, 'f30.atf': { hi: 125, say: 'Gearbox oil is hot' },
  'p987.oilp': { lo: 150, rpm: 3000, say: 'Oil pressure is low' }, volts: { lo: 12.2, hi: 15.3, rpm: 1500, say: 'Check the battery voltage' },
};
export function alarm(id: string, v: number, rpm: number): boolean {
  const a = ALARMS[id];
  return !!a && Number.isFinite(v) && (a.rpm === undefined || rpm > a.rpm) && (v < (a.lo ?? -Infinity) || v > (a.hi ?? Infinity));
}
