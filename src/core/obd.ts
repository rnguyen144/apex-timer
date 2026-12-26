// What can be read from a car's computers, how to ask for it, and what the answers mean.
// The OBD board only passes requests and answers through; everything about their meaning is here.
import { FT, MILE, type Units } from './units.ts';

export type Rate = 'fast' | 'mid' | 'slow';
/** One value to read. `req` is what to send (hex); the answer's payload, header bytes taken off, goes to `dec`. */
export interface Def {
  id: string; label: string; unit: string; digits: number; group: string; rate: Rate;
  tx: string; rx: string; req: string;
  /** Mode 01 only: bytes this PID answers with. */
  len?: number;
  dec: (b: ArrayLike<number>) => number;
}
export const PERIOD: Record<Rate, number> = { fast: 0, mid: 250, slow: 2000 };

// ---- standard OBD2 values: every car since 1996 answers some of these
const u16 = (b: ArrayLike<number>, i = 0) => b[i] * 256 + b[i + 1];
const pid = (p: string, id: string, label: string, unit: string, digits: number, group: string, rate: Rate, len: number, dec: Def['dec']): Def => ({ id, label, unit, digits, group, rate, tx: '0', rx: '0', req: '01' + p, len, dec });
export const STD: Def[] = [
  pid('0C', 'rpm', 'Engine speed', 'rpm', 0, 'Engine', 'fast', 2, (b) => u16(b) / 4),
  pid('11', 'throttle', 'Throttle', '%', 0, 'Engine', 'fast', 1, (b) => b[0] / 2.55),
  pid('49', 'pedal', 'Accelerator pedal', '%', 0, 'Engine', 'fast', 1, (b) => b[0] / 2.55),
  pid('0D', 'carspeed', 'Speed (car)', 'm/s', 0, 'Engine', 'fast', 1, (b) => b[0] / 3.6),
  pid('0B', 'map', 'Intake pressure', 'kPa', 0, 'Air and fuel', 'fast', 1, (b) => b[0]),
  pid('0E', 'ign', 'Ignition timing', '°', 1, 'Engine', 'fast', 1, (b) => b[0] / 2 - 64),
  pid('10', 'maf', 'Air flow', 'g/s', 1, 'Air and fuel', 'fast', 2, (b) => u16(b) / 100),
  pid('04', 'load', 'Engine load', '%', 0, 'Engine', 'mid', 1, (b) => b[0] / 2.55),
  pid('43', 'absload', 'Absolute load', '%', 0, 'Engine', 'mid', 2, (b) => u16(b) / 2.55),
  pid('44', 'lamcmd', 'Lambda asked for', 'λ', 3, 'Air and fuel', 'mid', 2, (b) => u16(b) / 32768),
  pid('24', 'lam1', 'Lambda bank 1', 'λ', 3, 'Air and fuel', 'mid', 4, (b) => u16(b) / 32768),
  pid('34', 'lam1b', 'Lambda bank 1 (current type)', 'λ', 3, 'Air and fuel', 'mid', 4, (b) => u16(b) / 32768),
  pid('28', 'lam2', 'Lambda bank 2', 'λ', 3, 'Air and fuel', 'mid', 4, (b) => u16(b) / 32768),
  pid('38', 'lam2b', 'Lambda bank 2 (current type)', 'λ', 3, 'Air and fuel', 'mid', 4, (b) => u16(b) / 32768),
  pid('06', 'stft1', 'Short fuel trim bank 1', '%', 1, 'Air and fuel', 'mid', 1, (b) => b[0] / 1.28 - 100),
  pid('08', 'stft2', 'Short fuel trim bank 2', '%', 1, 'Air and fuel', 'mid', 1, (b) => b[0] / 1.28 - 100),
  pid('07', 'ltft1', 'Long fuel trim bank 1', '%', 1, 'Air and fuel', 'slow', 1, (b) => b[0] / 1.28 - 100),
  pid('09', 'ltft2', 'Long fuel trim bank 2', '%', 1, 'Air and fuel', 'slow', 1, (b) => b[0] / 1.28 - 100),
  pid('23', 'rail', 'Fuel rail pressure', 'kPa', 0, 'Air and fuel', 'mid', 2, (b) => u16(b) * 10),
  pid('0A', 'fuelp', 'Fuel pressure', 'kPa', 0, 'Air and fuel', 'slow', 1, (b) => b[0] * 3),
  pid('5E', 'fuelrate', 'Fuel use', 'L/h', 1, 'Air and fuel', 'mid', 2, (b) => u16(b) / 20),
  pid('61', 'tqask', 'Torque asked for', '%', 0, 'Engine', 'mid', 1, (b) => b[0] - 125),
  pid('62', 'tqact', 'Torque (engine computer)', '%', 0, 'Engine', 'mid', 1, (b) => b[0] - 125),
  pid('63', 'tqref', 'Reference torque', 'Nm', 0, 'Engine', 'slow', 2, (b) => u16(b)),
  pid('05', 'coolant', 'Coolant', '°C', 0, 'Temperatures', 'slow', 1, (b) => b[0] - 40),
  pid('5C', 'oil', 'Oil temperature', '°C', 0, 'Temperatures', 'slow', 1, (b) => b[0] - 40),
  pid('0F', 'iat', 'Intake air', '°C', 0, 'Temperatures', 'slow', 1, (b) => b[0] - 40),
  pid('46', 'ambient', 'Outside air', '°C', 0, 'Temperatures', 'slow', 1, (b) => b[0] - 40),
  pid('3C', 'cat1', 'Catalyst bank 1', '°C', 0, 'Temperatures', 'slow', 2, (b) => u16(b) / 10 - 40),
  pid('3D', 'cat2', 'Catalyst bank 2', '°C', 0, 'Temperatures', 'slow', 2, (b) => u16(b) / 10 - 40),
  pid('33', 'baro', 'Air pressure outside', 'kPa', 0, 'Air and fuel', 'slow', 1, (b) => b[0]),
  pid('42', 'volts', 'Battery', 'V', 1, 'Other', 'slow', 2, (b) => u16(b) / 1000),
  pid('2F', 'fuel', 'Fuel level', '%', 0, 'Other', 'slow', 1, (b) => b[0] / 2.55),
  pid('1F', 'runtime', 'Engine running for', 's', 0, 'Other', 'slow', 2, (b) => u16(b)),
];

// ---- Porsche 987 (Boxster and Cayman 2005 to 2008), from the PIWIS-9x7-decode project; checked against answers of a real car
const le = (b: ArrayLike<number>, i: number) => b[i] + b[i + 1] * 256, les = (b: ArrayLike<number>, i: number) => (le(b, i) << 16) >> 16, s8 = (x: number) => (x << 24) >> 24;
const px = (ecu: 'dme' | 'psm', req: string, id: string, label: string, unit: string, digits: number, group: string, rate: Rate, dec: Def['dec']): Def =>
  ({ id: 'p987.' + id, label, unit, digits, group, rate, tx: ecu === 'dme' ? '5F0' : '5F2', rx: ecu === 'dme' ? '6F0' : '6F2', req, dec });
const P987: Def[] = [
  px('psm', '2104', 'wfl', 'Wheel speed front left', 'm/s', 1, 'Chassis', 'fast', (b) => (le(b, 0) * 0.05625) / 3.6),
  px('psm', '2104', 'wfr', 'Wheel speed front right', 'm/s', 1, 'Chassis', 'fast', (b) => (le(b, 2) * 0.05625) / 3.6),
  px('psm', '2104', 'wrl', 'Wheel speed rear left', 'm/s', 1, 'Chassis', 'fast', (b) => (le(b, 4) * 0.05625) / 3.6),
  px('psm', '2104', 'wrr', 'Wheel speed rear right', 'm/s', 1, 'Chassis', 'fast', (b) => (le(b, 6) * 0.05625) / 3.6),
  px('psm', '2104', 'yaw', 'Yaw rate', '°/s', 1, 'Chassis', 'fast', (b) => les(b, 10) * 0.2715),
  px('psm', '2104', 'brake', 'Brake pressure', 'bar', 1, 'Chassis', 'fast', (b) => les(b, 12) * 0.3255),
  px('psm', '2105', 'steer', 'Steering angle', '°', 0, 'Chassis', 'fast', (b) => les(b, 7) * 0.04375),
  px('psm', '2105', 'rpm', 'Engine speed (PSM)', 'rpm', 0, 'Engine', 'fast', (b) => le(b, 0)),
  px('dme', '2106', 'load', 'Cylinder filling', '%', 0, 'Engine', 'mid', (b) => le(b, 2) * 0.0234375),
  px('dme', '2106', 'thrset', 'Throttle asked for', '%', 0, 'Engine', 'mid', (b) => le(b, 19) * 0.0015259),
  px('dme', '2106', 'maf', 'Air mass', 'g/s', 1, 'Air and fuel', 'mid', (b) => (le(b, 25) * 0.1) / 3.6),
  px('dme', '2106', 'ign', 'Ignition angle', '°', 1, 'Engine', 'mid', (b) => s8(b[37]) * 0.75),
  px('dme', '2106', 'oil', 'Oil temperature (model)', '°C', 0, 'Temperatures', 'mid', (b) => b[34] * 0.75 - 48),
  px('dme', '2106', 'coolant', 'Engine temperature', '°C', 0, 'Temperatures', 'mid', (b) => b[32] * 0.75 - 48),
  px('dme', '2106', 'iat', 'Intake air (DME)', '°C', 0, 'Temperatures', 'mid', (b) => b[31] * 0.75 - 48),
  px('dme', '2106', 'cat', 'Catalyst (model)', '°C', 0, 'Temperatures', 'mid', (b) => b[35] * 5 - 50),
  px('dme', '2106', 'egt', 'Exhaust gas (model)', '°C', 0, 'Temperatures', 'mid', (b) => b[36] * 5 - 50),
  px('dme', '2106', 'cam1', 'Intake cam bank 1', '°', 1, 'Engine', 'mid', (b) => les(b, 87) * 0.0078125),
  px('dme', '2106', 'cam2', 'Intake cam bank 2', '°', 1, 'Engine', 'mid', (b) => les(b, 89) * 0.0078125),
  px('dme', '2127', 'oilp', 'Oil pressure', 'kPa', 0, 'Engine', 'mid', (b) => b[5] * 4 - 100),
  ...[1, 2, 3, 4, 5, 6].map((n, i) => px('dme', '2109', 'knock' + n, `Knock retard, place ${n} in firing order`, '°', 1, 'Engine', 'slow', (b) => s8(b[i]) * 0.75)),
];
export interface Profile { id: string; name: string; note: string; defs: Def[] }
export const PROFILES: Profile[] = [
  { id: '', name: 'Any car', note: 'Standard OBD2 values', defs: [] },
  { id: 'p987', name: 'Porsche 987', note: 'Boxster and Cayman 2005 to 2008: adds wheel speeds, steering, brake pressure, yaw, oil pressure, knock and more', defs: P987 },
];

/** A value the user typed in: numbers at a place in the answer, times scale plus offset. */
export interface Custom { id: string; label: string; unit: string; tx: string; rx: string; req: string; at: number; bytes: 1 | 2 | 4; signed: boolean; little: boolean; scale: number; offset: number; rate: Rate }
export function customDef(c: Custom): Def {
  return { id: c.id, label: c.label, unit: c.unit, digits: c.scale < 0.1 ? 2 : c.scale < 1 ? 1 : 0, group: 'Your own', rate: c.rate, tx: c.tx, rx: c.rx, req: c.req, dec: (b) => {
    if (c.at + c.bytes > b.length) return NaN;
    let v = 0;
    for (let i = 0; i < c.bytes; i++) v += b[c.at + (c.little ? i : c.bytes - 1 - i)] * 256 ** i;
    if (c.signed && v >= 2 ** (8 * c.bytes - 1)) v -= 2 ** (8 * c.bytes);
    return v * c.scale + c.offset;
  } };
}
const hexOk = (s: string, min: number, max: number) => /^[0-9A-F]*$/.test(s) && s.length >= min && s.length <= max;
/** Services that only read. The board refuses everything else too. */
export const READ = ['01', '02', '03', '07', '09', '0A', '1A', '21', '22'];
/** Why a typed-in value can't be used; '' when it can. */
export function customProblem(c: Custom): string {
  if (!c.label.trim()) return 'Give it a name.';
  if (!hexOk(c.req, 4, 14) || c.req.length % 2) return 'The request is 2 to 7 bytes in hex, such as 221234.';
  if (!READ.includes(c.req.slice(0, 2))) return `Only requests that read are allowed: ${READ.join(', ')}.`;
  if (c.tx !== '0' && (!(hexOk(c.tx, 3, 3) || hexOk(c.tx, 8, 8)) || c.tx.length !== c.rx.length || !hexOk(c.rx, 3, 8))) return 'Addresses are 3 or 8 hex digits each, such as 7E0 and 7E8. Use 0 for the engine computer.';
  if (!(c.at >= 0 && c.at < 200) || !Number.isFinite(c.scale) || !Number.isFinite(c.offset) || c.scale === 0) return 'Check the numbers.';
  return '';
}

// ---- what a car has been found to have, kept with the car
export interface CarObd { profile?: string; /** Mode 01 PIDs it supports, hex; unset until asked. */ pids?: string[]; vin?: string; /** Values to read; unset = the usual ones. */ chans?: string[]; custom?: Custom[]; /** The engine computer takes only one PID at a time. */ single?: boolean; /** Engine turns per metre driven, 1st gear first. */ gears?: number[] }

export function defsFor(o: CarObd | undefined): Def[] {
  const std = o?.pids ? STD.filter((d) => o.pids!.includes(d.req.slice(2))) : STD;
  return [...std, ...(PROFILES.find((p) => p.id === o?.profile)?.defs ?? []), ...(o?.custom ?? []).map(customDef)];
}
const USUAL = ['rpm', 'throttle', 'pedal', 'map', 'ign', 'maf', 'load', 'lam1', 'lam1b', 'stft1', 'ltft1', 'coolant', 'oil', 'iat', 'baro', 'volts', 'fuel', 'rail', 'fuelrate', 'tqact', 'tqref'];
const USUAL987 = ['wfl', 'wfr', 'wrl', 'wrr', 'yaw', 'brake', 'steer', 'ign', 'oil', 'oilp', 'coolant', 'maf', 'cam1'].map((x) => 'p987.' + x);
export function chosen(o: CarObd | undefined): Def[] {
  const all = defsFor(o), want = o?.chans ?? [...USUAL, ...USUAL987, ...(o?.custom ?? []).map((c) => c.id)];
  return all.filter((d) => want.includes(d.id));
}

// ---- the list the board polls
export interface Poll { tx: string; rx: string; req: string; ms: number }
/** The fewest requests that bring all these values. Until the car has said what it supports, only a few common ones. */
export function plan(defs: Def[], o?: CarObd): Poll[] {
  const out: Poll[] = [], per = o?.single ? 1 : 6;
  const std = defs.filter((d) => d.req.startsWith('01') && d.tx === '0' && d.len);
  for (const rate of ['fast', 'mid', 'slow'] as const) {
    const p = std.filter((d) => d.rate === rate).map((d) => d.req.slice(2));
    for (let i = 0; i < p.length; i += per) out.push({ tx: '0', rx: '0', req: '01' + p.slice(i, i + per).join(''), ms: PERIOD[rate] });
  }
  for (const d of defs) {
    if (std.includes(d)) continue;
    const have = out.find((x) => x.tx === d.tx && x.rx === d.rx && x.req === d.req);
    if (have) have.ms = Math.min(have.ms, PERIOD[d.rate]); else out.push({ tx: d.tx, rx: d.rx, req: d.req, ms: PERIOD[d.rate] });
  }
  return out;
}
export const pollText = (p: Poll[]) => p.map((x) => `${x.tx},${x.rx},${x.req},${x.ms}`).join(';');
/** FNV-1a, so that app and board can tell whether they have the same list. */
export function sum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

// ---- answers
export function bytes(hex: string): number[] | null {
  if (hex.length % 2 || !/^[0-9A-Fa-f]*$/.test(hex)) return null;
  const b: number[] = [];
  for (let i = 0; i < hex.length; i += 2) b.push(parseInt(hex.slice(i, i + 2), 16));
  return b;
}
/** Is this the answer to that request, and not a refusal? */
export const positive = (req: string, b: ArrayLike<number>) => b.length > 0 && b[0] === parseInt(req.slice(0, 2), 16) + 0x40;

const byPid = new Map(STD.map((d) => [parseInt(d.req.slice(2), 16), d]));
/** The values in one answer. Mode 01 answers can hold several PIDs one after the other. */
export function decode(req: string, b: number[], defs: readonly Def[]): { def: Def; v: number }[] {
  if (!positive(req, b)) return [];
  const out: { def: Def; v: number }[] = [];
  if (b[0] === 0x41) {
    for (let i = 1; i < b.length;) {
      const d = byPid.get(b[i]);
      if (!d || i + 1 + d.len! > b.length) break;                   // unknown, or padding at the end
      const v = d.dec(b.slice(i + 1, i + 1 + d.len!));
      const mine = defs.find((x) => x.id === d.id);
      if (mine && Number.isFinite(v)) out.push({ def: mine, v });
      i += 1 + d.len!;
    }
    return out;
  }
  const body = b.slice(req.length / 2);
  for (const d of defs) if (d.req === req) { const v = d.dec(body); if (Number.isFinite(v)) out.push({ def: d, v }); }
  return out;
}
/** PIDs named by an answer to 0100, 0120, ... */
export function supported(b: number[]): string[] {
  const out: string[] = [];
  if (b[0] !== 0x41 || b.length < 6) return out;
  for (let i = 0; i < 32; i++) if (b[2 + (i >> 3)] & (0x80 >> (i & 7))) out.push((b[1] + i + 1).toString(16).toUpperCase().padStart(2, '0'));
  return out;
}

// ---- fault codes
export function dtcs(b: number[]): string[] {
  // on CAN there is a count after the service byte; skip it when the length says so
  const from = b.length % 2 === 0 ? 2 : 1, out: string[] = [];
  for (let i = from; i + 1 < b.length; i += 2) {
    if (!b[i] && !b[i + 1]) continue;
    out.push('PCBU'[b[i] >> 6] + ((b[i] >> 4) & 3) + (b[i] & 15).toString(16).toUpperCase() + b[i + 1].toString(16).toUpperCase().padStart(2, '0'));
  }
  return [...new Set(out)];
}
export function vinOf(b: number[]): string {
  const s = b.slice(2).filter((x) => x >= 0x20 && x < 0x7f).map((x) => String.fromCharCode(x)).join('').trim();
  return s.length >= 17 ? s.slice(-17) : '';
}
const DTC: Record<string, string> = {
  P0010: 'Intake cam actuator circuit, bank 1', P0011: 'Intake cam timing too advanced, bank 1', P0016: 'Crank and cam don\'t line up, bank 1', P0101: 'Air flow meter range', P0102: 'Air flow meter signal low', P0113: 'Intake air temperature signal high',
  P0117: 'Coolant temperature signal low', P0118: 'Coolant temperature signal high', P0121: 'Throttle position range', P0128: 'Coolant doesn\'t warm up enough (thermostat)', P0130: 'Oxygen sensor, bank 1 sensor 1', P0133: 'Oxygen sensor slow, bank 1 sensor 1',
  P0135: 'Oxygen sensor heater, bank 1 sensor 1', P0141: 'Oxygen sensor heater, bank 1 sensor 2', P0171: 'Mixture too lean, bank 1', P0172: 'Mixture too rich, bank 1', P0174: 'Mixture too lean, bank 2', P0175: 'Mixture too rich, bank 2', P0234: 'Too much boost', P0299: 'Too little boost',
  P0300: 'Misfires in several cylinders', P0301: 'Misfire, cylinder 1', P0302: 'Misfire, cylinder 2', P0303: 'Misfire, cylinder 3', P0304: 'Misfire, cylinder 4', P0305: 'Misfire, cylinder 5', P0306: 'Misfire, cylinder 6', P0307: 'Misfire, cylinder 7', P0308: 'Misfire, cylinder 8',
  P0325: 'Knock sensor 1', P0327: 'Knock sensor 1 signal low', P0335: 'Crankshaft sensor', P0340: 'Camshaft sensor', P0401: 'Too little exhaust recirculation', P0411: 'Secondary air flow', P0420: 'Catalyst weak, bank 1', P0430: 'Catalyst weak, bank 2', P0440: 'Fuel vapour system', P0442: 'Small fuel vapour leak',
  P0446: 'Fuel vapour vent valve', P0455: 'Large fuel vapour leak (check the fuel cap)', P0456: 'Very small fuel vapour leak', P0500: 'Vehicle speed sensor', P0505: 'Idle control', P0506: 'Idle too slow', P0507: 'Idle too fast', P0562: 'System voltage low', P0563: 'System voltage high', P0600: 'Data link', P0606: 'Engine computer',
  P0700: 'Gearbox computer has a fault', P2187: 'Too lean at idle, bank 1', P2189: 'Too lean at idle, bank 2', P2096: 'Too lean after the catalyst, bank 1', P2097: 'Too rich after the catalyst, bank 1',
};
export const dtcText = (c: string) => DTC[c] ?? (/^P[13]/.test(c) ? 'Maker\'s own code: look it up for your car' : /^P/.test(c) ? 'Standard engine or gearbox code' : c[0] === 'C' ? 'Chassis' : c[0] === 'B' ? 'Body' : 'Network');

// ---- units for display. Values are kept in the unit of their definition.
export interface Shown { unit: string; k: number; o: number; digits: number }
export function shown(unit: string, digits: number, u: Units): Shown {
  const same = { unit, k: 1, o: 0, digits }, imp = u === 'imperial', conv = (n: string, k: number, d: number, o = 0) => ({ unit: n, k, o, digits: d });
  switch (unit) {
    case '°C': return imp ? conv('°F', 1.8, 0, 32) : same;
    case 'kPa': return imp ? conv('psi', 0.1450377, 1) : same;
    case 'bar': return imp ? conv('psi', 14.50377, 0) : same;
    case 'm/s': return imp ? conv('mph', 1 / 0.44704, Math.max(digits, 0)) : conv('km/h', 3.6, digits);
    case 'Nm': return imp ? conv('lb-ft', 0.7375621, 0) : same;
    case 'W': return imp ? conv('hp', 1 / 745.7, 0) : conv('kW', 0.001, 0);
    case 'm': return imp ? conv('ft', 1 / FT, digits) : same;
    case 'km': return imp ? conv('mi', 1000 / MILE, digits) : same;
    case 'L/h': return imp ? conv('gal/h', 0.2641721, 2) : same;
    default: return same;
  }
}
