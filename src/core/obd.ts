// What can be read from a car's computers, how to ask for it, and what the answers mean.
// The OBD board only passes requests and answers through; everything about their meaning is here.
import { FT, MILE, type Units } from './units.ts';

export type Rate = 'fast' | 'mid' | 'slow';
/** One value to read. `req` is what to send (hex); the answer's payload, header bytes taken off, goes to `dec`. */
export interface Def {
  /** The answer has at least this many bytes. */
  least?: number;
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

// ---- BMW 3 Series F30, F31, F34 (Gran Turismo), petrol. From CSS Electronics' DBC "BMW 3 Series UDS extended addressing 2016", which is
// converted from https://github.com/OBDb/BMW-3-Series (CC BY-SA 4.0). Left out: what the file calls unverified, and hybrid, diesel and 12-cylinder values.
// Every CAN frame starts with the address of the computer it is for, written here behind the CAN address: 6F1 + 12 asks, 612 + F1 answers.
// Checked on 31 December 2026 with a parked 2016 328i GT: the answers make sense, except that 56D7 and 59D4 are refused. Left out after that: 586A,
// called battery voltage, which gave over 500 V.
const bm = (ecu: string, did: string, id: string, label: string, unit: string, digits: number, group: string, rate: Rate, at: number, n: number, k: number, o = 0, kind: '' | 's' | 'le' = ''): Def =>
  ({ id: 'f30.' + id, label, unit, digits, group, rate, tx: '6F1' + ecu, rx: `6${ecu}F1`, req: (did.length === 2 ? '21' : '22') + did, least: at + n, dec: (b) => {
    if (b.length < at + n) return NaN;
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + b[at + (kind === 'le' ? n - 1 - i : i)];
    if (kind && v >= 2 ** (8 * n - 1)) v -= 2 ** (8 * n);
    return v * k + o;
  } });
const DME = '12', EGS = '18', DSC = '29', EPS = '30', KMH = 0.01 / 3.6;
const BMW: Def[] = [
  bm(DME, '4205', 'boost', 'Pressure before the throttle', 'kPa', 0, 'Air and fuel', 'fast', 0, 2, 1 / 128),
  bm(DME, '4AB0', 'boostset', 'Boost pressure asked for', 'kPa', 0, 'Air and fuel', 'fast', 0, 2, 1 / 256),
  bm(DME, '4A2D', 'map', 'Intake manifold pressure', 'kPa', 0, 'Air and fuel', 'fast', 0, 2, 1 / 128),
  bm(DME, '480B', 'pedal', 'Accelerator pedal (DME)', '%', 0, 'Engine', 'fast', 0, 2, 0.01220703125, 0, 's'),
  bm(DME, '4AB1', 'speed', 'Speed (DME, fine)', 'm/s', 1, 'Engine', 'fast', 0, 2, KMH),
  bm(DME, '58BA', 'torque', 'Crank torque', 'Nm', 0, 'Engine', 'fast', 0, 2, 0.1),
  ...(['4A49', '4A4A', '4A4C', '4A4D'] as const).map((did, i) => bm(DME, did, 'ign' + (i + 1), `Ignition timing, cylinder ${i + 1}`, '°', 1, 'Engine', 'mid', 0, 2, 0.1, 0, 's')),
  bm(DME, '5813', 'load', 'Engine load (DME)', '%', 0, 'Engine', 'mid', 0, 1, 0.75),
  bm(DME, '5889', 'lambda', 'Lambda (DME)', 'λ', 3, 'Air and fuel', 'mid', 0, 2, 0.000244144350347),
  bm(DME, '5816', 'lamset', 'Lambda asked for (DME)', 'λ', 3, 'Air and fuel', 'mid', 0, 2, 1 / 4096),
  bm(DME, '56D7', 'rail', 'Fuel rail pressure (DME)', 'bar', 0, 'Air and fuel', 'mid', 0, 2, 0.02),
  bm(DME, '58F3', 'lowfuel', 'Fuel pressure, low side', 'bar', 1, 'Air and fuel', 'slow', 0, 2, 0.001),
  bm(DME, '586F', 'oilp', 'Oil pressure', 'bar', 1, 'Engine', 'mid', 0, 2, 0.001),
  bm(DME, '5881', 'gear', 'Gear (engine computer)', '', 0, 'Gearbox', 'mid', 0, 1, 1),
  bm(DME, '4408', 'oil', 'Engine oil', '°C', 0, 'Temperatures', 'slow', 0, 2, 0.1),
  bm(DME, '5822', 'oil2', 'Engine oil, other reading', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -60),
  bm(DME, '4300', 'coolant', 'Engine temperature', '°C', 0, 'Temperatures', 'slow', 0, 1, 0.75, -48),
  bm(DME, '5890', 'radiator', 'Coolant after the radiator', '°C', 0, 'Temperatures', 'slow', 0, 1, 0.75, -48),
  bm(DME, '580F', 'iat', 'Intake air (DME)', '°C', 0, 'Temperatures', 'slow', 0, 1, 0.75, -48),
  bm(DME, '59D4', 'iatthr', 'Air before the throttle', '°C', 0, 'Temperatures', 'slow', 0, 2, 0.0234375, -273, 's'),
  bm(DME, '582F', 'cat', 'Catalyst', '°C', 0, 'Temperatures', 'slow', 0, 2, 0.1, -273.15),
  bm(DME, '4A2E', 'revlimit', 'Rev limit', 'rpm', 0, 'Engine', 'slow', 0, 2, 1),
  bm(EGS, 'DA12', 'atf', 'Gearbox oil', '°C', 0, 'Temperatures', 'slow', 0, 2, 1, -48),
  bm(EGS, 'DA2A', 'turbine', 'Torque converter speed', 'rpm', 0, 'Gearbox', 'mid', 0, 2, 1, 0, 's'),
  bm(EGS, 'DA2A', 'output', 'Gearbox output speed', 'rpm', 0, 'Gearbox', 'mid', 2, 2, 1, 0, 's'),
  bm(EGS, '442F', 'egstq', 'Engine torque (gearbox)', 'Nm', 0, 'Gearbox', 'mid', 0, 2, 1, 0, 's'),
  ...(['fl', 'fr', 'rl', 'rr'] as const).map((w, i) => bm(DSC, 'DBE4', 'w' + w, `Wheel speed ${['front left', 'front right', 'rear left', 'rear right'][i]}`, 'm/s', 1, 'Chassis', 'fast', i * 2, 2, KMH, 0, 's')),
  bm(DSC, 'DBE5', 'brake', 'Brake pressure', 'bar', 1, 'Chassis', 'fast', 0, 2, 0.1, 0, 's'),
  bm(EPS, 'DB99', 'steertq', 'Steering torque', 'Nm', 1, 'Chassis', 'mid', 0, 2, 1 / 128, 0, 's'),
  ...(['front left', 'front right', 'rear left', 'rear right'] as const).flatMap((w, i) => [
    bm(DSC, 'DC' + (0x98 + i).toString(16).toUpperCase(), 'tp' + i, `Tyre pressure ${w}`, 'bar', 2, 'Tyres', 'slow', 5, 2, 0.001, 0, 'le'),
    bm(DSC, 'DC' + (0x98 + i).toString(16).toUpperCase(), 'tt' + i, `Tyre temperature ${w}`, '°C', 0, 'Tyres', 'slow', 7, 1, 1, 0, 's'),
  ].map((d): Def => ({ ...d, dec: (b) => (b[7] === 127 ? NaN : d.dec(b)) }))),          // 127 °C and 6.3 bar: nothing heard from that wheel yet
];
// ---- BMW Z4 (G29), from CSS Electronics' DBC "BMW Z4 UDS extended addressing 2019-on", converted from https://github.com/OBDb/BMW-Z4 (CC BY-SA 4.0).
// Mostly the 3 Series' questions, under the same ids. The file calls rpm, pedal, wanted lambda, gear, second oil reading, radiator, gearbox oil and battery
// voltage unverified; they are in because question and formula are those of the 3 Series file.
// Checked with a real Z4, parked with the engine running (2026-12-31): all plausible but these. Engine temperature (4300) brings two bytes in tenths of a kelvin,
// not one as in the file. Left out: 4C5B (exhaust temperature never moved), 402B (battery: empty). Battery voltage (5853) and gearbox oil (DA12) are refused.
// Left out: yaw rate, which the file gives in m/s2, and hybrid and electric values.
const KOMBI = '60', NOT_Z4 = ['iatthr', 'oil', 'coolant'];
const Z4: Def[] = [
  ...BMW.filter((d) => !NOT_Z4.includes(d.id.slice(4)) && !/^f30\.t[pt]\d$/.test(d.id)),
  bm(DME, '4408', 'oil', 'Engine oil', '°C', 0, 'Temperatures', 'slow', 0, 2, 0.1, -273.15),
  bm(DME, '4300', 'coolant', 'Engine temperature', '°C', 0, 'Temperatures', 'slow', 0, 2, 0.1, -273.15),
  bm(DME, '40CB', 'ethanol', 'Ethanol in the fuel', '%', 0, 'Air and fuel', 'slow', 13, 1, 0.5),
  bm(DSC, '04', 'steer', 'Steering angle', '°', 0, 'Chassis', 'fast', 0, 2, 0.125, 0, 's'),
  bm(DSC, '04', 'alon', 'Acceleration (stability control)', 'g', 2, 'Chassis', 'fast', 2, 2, 0.004 / 9.80665, 0, 's'),
  bm(DSC, '04', 'alat', 'Side acceleration (stability control)', 'g', 2, 'Chassis', 'fast', 4, 2, 0.004 / 9.80665, 0, 's'),
  // unlike the 3 Series: high byte first, and the temperature in °F
  ...(['front left', 'front right', 'rear left', 'rear right'] as const).flatMap((w, i) => [
    bm(DSC, 'DC' + (0x98 + i).toString(16).toUpperCase(), 'tp' + i, `Tyre pressure ${w}`, 'bar', 2, 'Tyres', 'slow', 5, 2, 0.001),
    bm(DSC, 'DC' + (0x98 + i).toString(16).toUpperCase(), 'tt' + i, `Tyre temperature ${w}`, '°C', 0, 'Tyres', 'slow', 7, 1, 5 / 9, -160 / 9),
  ].map((d): Def => ({ ...d, dec: (b) => (b[5] * 256 + b[6] >= 6300 ? NaN : d.dec(b)) }))),
];
// ---- Toyota Prius Prime (2017 to 2022), from CSS Electronics' DBCs "Toyota Prius Prime" (UDS, and UDS extended addressing for the tyres), converted from
// https://github.com/OBDb/Toyota-Prius-Prime (CC BY-SA 4.0). Only what a car of that generation has answered: a 2020 one all of it, and its recorded answers
// are in the tests. Of the 2017 car's questions on record only 1F5B is among these. The names 1Fxx are the standard values xx, asked of the hybrid computer.
// Left out: cell voltages (195 bytes an answer), switches and lamps, air conditioning, and regeneration by 1069, whose unit the file gives as kW for a torque.
const pp = (ecu: string, req: string, id: string, label: string, unit: string, digits: number, group: string, rate: Rate, at: number, n: number, k: number, o = 0, signed = false): Def =>
  ({ id: 'prime.' + id, label, unit, digits, group, rate, tx: ecu, rx: (parseInt(ecu.slice(0, 3), 16) + 8).toString(16).toUpperCase() + ecu.slice(3), req, least: at + n, dec: (b) => {
    if (b.length < at + n) return NaN;
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + b[at + i];
    if (signed && v >= 2 ** (8 * n - 1)) v -= 2 ** (8 * n);
    return v * k + o;
  } });
const HV = '7D2', ABS = '7B0', ENG = '700', TYRES = '7502A', hvV = pp(HV, '221F9A', 'hvv', 'Hybrid battery voltage', 'V', 0, 'Hybrid', 'fast', 2, 2, 1 / 64), hvA = pp(HV, '221F9A', 'hva', 'Hybrid battery current', 'A', 0, 'Hybrid', 'fast', 4, 2, 0.1, 0, true);
const PRIME: Def[] = [
  // both positive when the battery gives, negative when it is charged
  { ...hvA, id: 'prime.hvkw', label: 'Hybrid battery power', unit: 'W', dec: (b) => hvV.dec(b) * hvA.dec(b) },
  hvV, hvA,
  pp(HV, '221F5B', 'soc', 'Hybrid battery charge', '%', 1, 'Hybrid', 'slow', 0, 1, 1 / 2.55),
  pp(HV, '2210A1', 'mgrpm', 'Drive motor speed', 'rpm', 0, 'Hybrid', 'fast', 0, 2, 1, -32768),
  pp(HV, '2210A1', 'mgtq', 'Drive motor torque', 'Nm', 0, 'Hybrid', 'fast', 6, 2, 1 / 8, -4096),
  pp(HV, '221F49', 'pedal', 'Accelerator pedal (hybrid computer)', '%', 0, 'Engine', 'fast', 0, 1, 1 / 2.55),
  pp(HV, '2210B0', 'vl', 'Voltage before the boost converter', 'V', 0, 'Hybrid', 'mid', 0, 2, 0.5),
  pp(HV, '2210B0', 'vh', 'Voltage after the boost converter', 'V', 0, 'Hybrid', 'mid', 2, 2, 0.5),
  pp(ABS, '2148', 'regenset', 'Regenerative braking asked for', 'Nm', 0, 'Hybrid', 'mid', 0, 2, 1),
  pp(ABS, '2148', 'regen', 'Regenerative braking', 'Nm', 0, 'Hybrid', 'mid', 2, 2, 1),
  pp(HV, '22106E', 'acpower', 'Air conditioning power', 'W', 0, 'Hybrid', 'slow', 0, 1, 50),
  pp(HV, '2215F7', 'auxa', '12 V battery current', 'A', 1, 'Other', 'slow', 0, 2, 0.0038147, -125),
  ...(['fr', 'fl', 'rr', 'rl'] as const).map((w, i) => pp(HV, '221075', 'w' + w, `Wheel speed ${['front right', 'front left', 'rear right', 'rear left'][i]}`, 'm/s', 1, 'Chassis', 'mid', i * 2, 2, KMH, -32768 * KMH)),
  pp(ABS, '2147', 'steer', 'Steering angle', '°', 0, 'Chassis', 'fast', 3, 2, 0.1, -3276.8),
  pp(ABS, '2147', 'yaw', 'Yaw rate', '°/s', 0, 'Chassis', 'fast', 2, 1, 1, -128),
  pp(ABS, '2147', 'alat', 'Side acceleration (stability control)', 'g', 2, 'Chassis', 'fast', 0, 1, 0.02, 0, true),
  pp(ABS, '2147', 'alon', 'Acceleration (stability control)', 'g', 2, 'Chassis', 'fast', 1, 1, 0.02, 0, true),
  pp(HV, '2210A5', 'tinvm', 'Inverter, drive motor side', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -40),
  pp(HV, '2210A4', 'tinvg', 'Inverter, generator side', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -40),
  pp(HV, '2210A7', 'tconv', 'Boost converter', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -40),
  pp(HV, '2210B2', 'tcool', 'Inverter coolant', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -40),
  pp(HV, '221040', 'atf', 'Transaxle oil', '°C', 0, 'Temperatures', 'slow', 2, 1, 1, -40),
  pp(HV, '221829', 'tbatmax', 'Hybrid battery, warmest', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -50),
  pp(HV, '22182A', 'tbatmin', 'Hybrid battery, coolest', '°C', 0, 'Temperatures', 'slow', 0, 1, 1, -50),
  pp(ENG, '22105C', 'knock', 'Knock feedback', '', 2, 'Engine', 'mid', 2, 2, 1 / 32, -1024),
  pp(ENG, '221043', 'pump', 'Electric water pump', 'rpm', 0, 'Engine', 'slow', 1, 1, 25),
  pp(ENG, '221046', 'fan', 'Cooling fan', '%', 0, 'Engine', 'slow', 0, 1, 0.5),
  // 0: nothing heard from that wheel yet
  ...(['front left', 'front right', 'rear left', 'rear right'] as const).flatMap((w, i) => [
    pp(TYRES, '2130', 'tp' + i, `Tyre pressure ${w}`, 'bar', 2, 'Tyres', 'slow', i, 1, 1 / 58, -0.5), pp(TYRES, '2116', 'tt' + i, `Tyre temperature ${w}`, '°C', 0, 'Tyres', 'slow', i, 1, 1, -40),
  ].map((d): Def => ({ ...d, dec: (b) => (b[i] === 0 || b[i] === 255 ? NaN : d.dec(b)) }))),
];
/** Standard values as BMW's own questions bring them, by the same id, so that gauges, charts and alarms don't care where a value comes from. */
type Twin = [string, string, number, number, number, '' | 's', Rate, string?];
const twins = (list: Twin[]): Def[] => list.map(([id, did, n, k, o, kind, rate, ecu]) => { const d = STD.find((x) => x.id === id)!; return { ...bm(ecu ?? DME, did, id, d.label, d.unit, d.digits, d.group, rate, 0, n, k, o, kind), id }; });
const SAME: Twin[] = [
  ['rpm', '4807', 2, 0.5, 0, 's', 'fast'], ['pedal', '480B', 2, 0.01220703125, 0, 's', 'mid'], ['carspeed', '4AB1', 2, KMH, 0, '', 'mid'],
  ['map', '4A2D', 2, 1 / 128, 0, '', 'mid'], ['ign', '4A49', 2, 0.1, 0, 's', 'mid'], ['load', '5813', 1, 0.75, 0, '', 'mid'], ['lam1', '5889', 2, 0.000244144350347, 0, '', 'mid'],
  ['iat', '580F', 1, 0.75, -48, '', 'slow'], ['volts', '5853', 2, 0.001, 0, '', 'slow'],
];
const TWINS: Record<string, Def[]> = {
  f30: twins([...SAME, ['throttle', '4600', 2, 1 / 128, 0, 's', 'fast'], ['coolant', '4300', 1, 0.75, -48, '', 'slow'], ['oil', '4408', 2, 0.1, 0, '', 'slow']]),
  z4: twins([...SAME, ['coolant', '4300', 2, 0.1, -273.15, '', 'slow'], ['oil', '4408', 2, 0.1, -273.15, '', 'slow'], ['baro', '4201', 2, 1 / 256, 0, '', 'slow'], ['ambient', 'D112', 1, 0.5, -40, '', 'slow', KOMBI]]),
};
export const isBmw = (profile?: string) => !!profile && profile in TWINS;
/** What to ask a BMW when no standard question may be sent: the maker's values chosen, and the standard ones it has its own question for. */
export const ownDefs = (o: CarObd | undefined): Def[] => chosen({ ...o, pids: undefined }).map((d) => (d.tx === '0' ? TWINS[o?.profile ?? '']?.find((x) => x.id === d.id) : d)).filter((d) => !!d);
export const hasTwin = (profile: string | undefined, id: string) => !!TWINS[profile ?? '']?.some((d) => d.id === id);
/** What to ask it along with standard questions, when its own stay unanswered: the basics are in, whatever was chosen. */
export const mixedDefs = (o: CarObd | undefined): Def[] => { const c = chosen(o), all = defsFor(o); return all.filter((d) => c.includes(d) || (d.tx === '0' && ['rpm', 'carspeed', 'throttle', 'load', 'coolant', 'iat', 'map'].includes(d.id) && c.some((x) => hasTwin(o?.profile, x.id)))); };
/** Several of the maker's values (service 22) in one question, where the computer takes that. size: how many, by computer; ok: questions it has
 *  answered; len: how many bytes each brings. Quick values are put together with quick ones; a slower one may fill a place left over. */
export function group(polls: Poll[], size: ReadonlyMap<string, number>, ok: ReadonlySet<string>, len: ReadonlyMap<string, number>): Poll[] {
  const out: Poll[] = [], open = new Map<string, { p: Poll; n: number; bytes: number; ms: number }>();
  const can = (p: Poll) => (size.get(p.tx) ?? 1) > 1 && /^22.{4}$/.test(p.req) && ok.has(`${p.tx}/${p.req}`);
  for (const p of polls) if (!can(p)) out.push(p);
  for (const p of polls.filter(can).sort((a, b) => a.ms - b.ms)) {
    const more = 2 + (len.get(`${p.tx}/${p.req}`) ?? 2), g = open.get(p.tx);
    if (g && g.n < size.get(p.tx)! && p.ms <= 10 * Math.max(25, g.ms) && (g.n < 2 || g.bytes + more <= LONGEST)) { g.p.req += p.req.slice(2); g.n++; g.bytes += more; }
    else { const q = { ...p }; out.push(q); open.set(p.tx, { p: q, n: 1, bytes: 1 + more, ms: p.ms }); }
  }
  return out;
}
/** Bytes in an answer to several questions in one; a longer one would hold up the quick values. */
export const LONGEST = 70;
/** The single questions in one: 2242054807 -> 224205, 224807. */
export const singles = (req: string) => (/^22(.{4}){2,}$/.test(req) ? req.slice(2).match(/.{4}/g)!.map((x) => '22' + x) : [req]);
export interface Profile { id: string; name: string; note: string; defs: Def[] }
export const PROFILES: Profile[] = [
  { id: '', name: 'Any car', note: 'Standard OBD2 values', defs: [] },
  { id: 'p987', name: 'Porsche 987', note: 'Boxster and Cayman 2005 to 2008: adds wheel speeds, steering, brake pressure, yaw, oil pressure, knock and more', defs: P987 },
  { id: 'f30', name: 'BMW 3 Series F30, F31, F34', note: 'Petrol, 2012 to 2018. Needs the Apex firmware 1.1 on the OBD board. Boost, torque, brakes, oil, tyres', defs: BMW },
  { id: 'z4', name: 'BMW Z4 (G29)', note: 'From 2019. Needs the Apex firmware 1.1 on the OBD board. Like the 3 Series, and steering angle and ethanol content', defs: Z4 },
  { id: 'prime', name: 'Toyota Prius Prime', note: '2017 to 2022. Hybrid battery, drive motor, wheel speeds, steering, temperatures; tyres need firmware 1.1 on the OBD board', defs: PRIME },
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
  if (c.tx !== '0' && (![3, 5, 8].some((n) => hexOk(c.tx, n, n)) || c.tx.length !== c.rx.length || !hexOk(c.rx, 3, 8))) return 'Addresses are 3 or 8 hex digits each, such as 7E0 and 7E8, or 5 for BMW, such as 6F112 and 612F1. Use 0 for the engine computer.';
  if (c.tx.length === 5 && c.req.length > 12) return 'With such an address the request is 6 bytes at most.';
  if (!(c.at >= 0 && c.at < 200) || !Number.isFinite(c.scale) || !Number.isFinite(c.offset) || c.scale === 0) return 'Check the numbers.';
  return '';
}

// ---- what a car has been found to have, kept with the car
export interface CarObd { profile?: string; /** Where standard questions go and the answers come from, for a car that ignores them when they are sent to the engine computer alone. */ std?: string; /** Mode 01 PIDs it supports, hex; unset until asked. */ pids?: string[]; vin?: string; /** Values to read; unset = the usual ones. */ chans?: string[]; custom?: Custom[]; /** The engine computer takes only one PID at a time. */ single?: boolean; /** Engine turns per metre driven, 1st gear first. */ gears?: number[] }

export function defsFor(o: CarObd | undefined): Def[] {
  const std = o?.pids ? STD.filter((d) => o.pids!.includes(d.req.slice(2))) : STD;
  return [...std, ...(PROFILES.find((p) => p.id === o?.profile)?.defs ?? []), ...(o?.custom ?? []).map(customDef)];
}
const USUAL = ['rpm', 'carspeed', 'throttle', 'pedal', 'map', 'ign', 'maf', 'load', 'lam1', 'lam1b', 'stft1', 'ltft1', 'coolant', 'oil', 'iat', 'baro', 'volts', 'fuel', 'rail', 'fuelrate', 'tqact', 'tqref'];
const USUAL987 = ['wfl', 'wfr', 'wrl', 'wrr', 'yaw', 'brake', 'steer', 'ign', 'oil', 'oilp', 'coolant', 'maf', 'cam1'].map((x) => 'p987.' + x);
const USUALF30 = ['boost', 'boostset', 'torque', 'wfl', 'wfr', 'wrl', 'wrr', 'brake', 'steer', 'ign1', 'oilp', 'oil', 'atf', 'tp0', 'tp1', 'tp2', 'tp3'].map((x) => 'f30.' + x);
const USUALPRIME = ['hvkw', 'hvv', 'hva', 'soc', 'mgrpm', 'mgtq', 'pedal', 'regen', 'wfl', 'wfr', 'wrl', 'wrr', 'steer', 'tinvm', 'atf', 'tbatmax', 'tp0', 'tp1', 'tp2', 'tp3'].map((x) => 'prime.' + x);
export function chosen(o: CarObd | undefined): Def[] {
  const all = defsFor(o), want = o?.chans ?? [...USUAL, ...USUAL987, ...USUALF30, ...USUALPRIME, ...(o?.custom ?? []).map((c) => c.id)];
  return all.filter((d) => want.includes(d.id));
}

// ---- the list the board polls
export interface Poll { tx: string; rx: string; req: string; ms: number }
/** Standard questions sent to everyone, as the car wants them; the rest of the app keeps calling the engine computer '0'. */
export const broadcast = (bus: string) => (bus.endsWith('/29') ? '18DB33F1,18DAF110' : '7DF,7E8');
export const toCar = (list: string, std?: string) => (std ? list.replace(/(^|;)0,0,/g, (_, a) => `${a}${std},`) : list);
export const fromCar = (line: string, std?: string) => { const tx = std?.split(',')[0]; return tx ? line.replace(new RegExp(`^(O,\\d+),${tx},`), '$1,0,') : line; };
/** The fewest requests that bring all these values. Until the car has said what it supports, only a few common ones. */
export function plan(defs: Def[], o?: CarObd, hz = 0): Poll[] {
  const out: Poll[] = [], per = o?.single ? 1 : 6;
  const std = defs.filter((d) => d.req.startsWith('01') && d.tx === '0' && d.len);
  for (const rate of ['fast', 'mid', 'slow'] as const) {
    const p = std.filter((d) => d.rate === rate).map((d) => d.req.slice(2));
    // asked of everyone, an answer must fit one CAN frame: 7 bytes
    const size = (x: string) => 1 + byPid.get(parseInt(x, 16))!.len!;
    for (let i = 0; i < p.length;) {
      let n = 1, sum = 1 + size(p[i]);
      while (n < per && i + n < p.length && (!o?.std || sum + size(p[i + n]) <= 7)) sum += size(p[i + n++]);
      out.push({ tx: '0', rx: '0', req: '01' + p.slice(i, i + n).join(''), ms: PERIOD[rate] }); i += n;
    }
  }
  for (const d of defs) {
    if (std.includes(d)) continue;
    const have = out.find((x) => x.tx === d.tx && x.rx === d.rx && x.req === d.req);
    if (have) have.ms = Math.min(have.ms, PERIOD[d.rate]); else out.push({ tx: d.tx, rx: d.rx, req: d.req, ms: PERIOD[d.rate] });
  }
  // not more often than asked for; 0 = as fast as the car answers
  if (hz > 0) for (const p of out) p.ms = Math.max(p.ms, Math.round(1000 / hz));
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
/** The answer to several questions in one, as the answers to each. 62, first number, its bytes, second number, its bytes... Nobody says how long
 *  each is: go by what it brought when asked alone (len), else look for the next number. What the computer doesn't know it may leave out. */
export function split(req: string, b: number[], len: (req: string) => number | undefined, least: (req: string) => number = () => 1): { req: string; b: number[] }[] {
  const all = singles(req), out: { req: string; b: number[] }[] = [], is = (i: number, q: string) => b[i] === parseInt(q.slice(2, 4), 16) && b[i + 1] === parseInt(q.slice(4), 16);
  if (!positive(req, b)) return out;
  for (let i = 1, k = 0; k < all.length; k++) {
    if (!is(i, all[k])) continue;
    const rest = all.slice(k + 1), from = i + 2, n = len(all[k]);
    let end = b.length;
    if (n !== undefined && (from + n === b.length || rest.some((q) => is(from + n, q)))) end = from + n;
    else if (rest.length) { end = from + least(all[k]); while (end < b.length && !rest.some((q) => is(end, q))) end++; }
    out.push({ req: all[k], b: [0x62, b[i], b[i + 1], ...b.slice(from, end)] });
    i = Math.min(end, b.length);
  }
  return out;
}
/** The values in one answer. Mode 01 answers can hold several PIDs one after the other. */
export function decode(req: string, b: number[], defs: readonly Def[], len?: (req: string) => number | undefined): { def: Def; v: number }[] {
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
  const all = singles(req);
  if (all.length > 1) return split(req, b, (q) => len?.(q), (q) => Math.max(1, ...defs.filter((d) => d.req === q).map((d) => d.least ?? 1))).flatMap((x) => decode(x.req, x.b, defs));
  // a late answer to another question
  if (/^(21|22|1A)/.test(req)) for (let i = 1; i < req.length / 2; i++) if (b[i] !== parseInt(req.slice(2 * i, 2 * i + 2), 16)) return out;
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

/** The same value under the name each kind of car gives it. */
export const own = (x: string) => ['p987.' + x, 'f30.' + x, 'prime.' + x];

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
