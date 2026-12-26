import test from 'node:test';
import assert from 'node:assert/strict';
import { bytes, chosen, customDef, customProblem, decode, defsFor, dtcs, plan, pollText, positive, PROFILES, shown, STD, sum, supported, vinOf, type Custom } from '../src/core/obd.ts';
import { CarData, chAt, parseCar } from '../src/core/cardata.ts';
import { SimObd } from '../src/core/simcar.ts';

const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, want ${b}`);
const val = (req: string, hex: string, id: string, defs = STD) => decode(req, bytes(hex.replace(/ /g, ''))!, defs).find((x) => x.def.id === id)?.v ?? NaN;

test('standard values, one and several in an answer', () => {
  assert.equal(val('010C', '410C1AF8', 'rpm'), 1726);
  assert.equal(val('0105', '41057B', 'coolant'), 83);
  near(val('0106', '410680', 'stft1'), 0, 1e-9);
  const all = decode('010C0D110B', bytes('410C1AF80D64113F0B60')!, STD);
  assert.deepEqual(all.map((x) => x.def.id), ['rpm', 'carspeed', 'throttle', 'map']);
  near(all[1].v * 3.6, 100, 1e-6);
  assert.deepEqual(decode('010C11', bytes('410C1AF8000000')!, STD).map((x) => x.def.id), ['rpm'], 'padding is not data');
  assert.deepEqual(decode('010C', bytes('7F0112')!, STD), []);
});

// answers of a real 987, engine idling, from PIWIS-9x7-decode
const P = PROFILES[1].defs;
const A2106 = '61069b0a89031c06130b14da1ad4124e13015efb12490707c69924a000d13e00bf6db57cb8675005180544edff2900f2003602c7ff3bff00000000a10015015800b91ffa4c087ab7a64520f04c017a26a75500492900000000ceffdcff00000000000080808080dd040081333ff200bffe0000b1ff9d34';
test('Porsche 987 values match what the PIWIS decode says', () => {
  for (const [id, v] of [['load', 21.2109], ['thrset', 2.8458], ['maf', 16 / 3.6], ['ign', 3.75], ['oil', 90], ['coolant', 87.75], ['iat', 33.75], ['cat', 465], ['egt', 350], ['cam1', -0.3906], ['cam2', -0.2812]] as const) near(val('2106', A2106, 'p987.' + id, P), v, 1e-4, id);
  const psm = '61 04 00 00 00 00 00 00 00 00 00 00 00 00 36 00 02 00 b3 b5 00 00';
  near(val('2104', psm, 'p987.brake', P), 17.577, 1e-3); assert.equal(val('2104', psm, 'p987.wfl', P), 0);
  near(val('2127', '61 27 46 47 ff a1 a1 48 4c 2d 00', 'p987.oilp', P), 188, 1e-9);
  assert.equal(val('2109', '6109000000fc0000', 'p987.knock4', P), -3);
});

test('a list asks for everything with few requests', () => {
  const d = chosen({ profile: 'p987', pids: ['0C', '0D', '11', '0B', '05', '0E', '10', '04'] }), p = plan(d);
  assert.deepEqual(p.map((x) => x.req), ['010C110B0E10', '0104', '0105', '2104', '2105', '2106', '2127']);
  assert.equal(p[3].tx, '5F2'); assert.equal(p[3].ms, 0); assert.equal(p[5].ms, 250);
  assert.ok(plan(d, { single: true }).filter((x) => x.req.startsWith('01')).every((x) => x.req.length === 4));
  assert.ok(pollText(plan(defsFor({ profile: 'p987' }))).length < 1100);
  assert.equal(sum(''), '811c9dc5'); assert.equal(sum('a'), 'e40c292c');
});

test('supported PIDs, fault codes, VIN', () => {
  assert.deepEqual(supported(bytes('4100BE1FA813')!), ['01', '03', '04', '05', '06', '07', '0C', '0D', '0E', '0F', '10', '11', '13', '15', '1C', '1F', '20']);
  assert.deepEqual(dtcs(bytes('4302013304A3')!), ['P0133', 'P04A3']);
  assert.deepEqual(dtcs(bytes('4300')!), []); assert.deepEqual(dtcs(bytes('43C1000000')!), ['U0100']);
  assert.equal(vinOf(bytes('4902014150455844454D304341523030303030' + '31')!), 'APEXDEM0CAR000001');
});

test('typed-in values, and only reading is allowed', () => {
  const c: Custom = { id: 'x1', label: 'Gearbox oil', unit: '°C', tx: '7E1', rx: '7E9', req: '221940', at: 0, bytes: 2, signed: true, little: false, scale: 0.0625, offset: 0, rate: 'mid' };
  assert.equal(customProblem(c), '');
  assert.equal(decode('221940', bytes('6219400500')!, [customDef(c)])[0].v, 80);
  assert.equal(decode('221940', bytes('621940FF00')!, [customDef(c)])[0].v, -16);
  assert.deepEqual(decode('221940', bytes('62194005')!, [customDef(c)]), []);
  for (const req of ['04', '0400', '2E1234FF', '3101FF00', '1101', '27010203']) assert.notEqual(customProblem({ ...c, req }), '', req);
  assert.notEqual(customProblem({ ...c, tx: '7E' }), '');
});

test('units', () => {
  const c = shown('°C', 0, 'imperial'); assert.equal(100 * c.k + c.o, 212);
  near(shown('kPa', 0, 'imperial').k * 101.325, 14.696, 0.01);
});

test('the virtual board: list handed over, values, history, a part for a recording', () => {
  const d = new CarData(), b = new SimObd(), defs = chosen({ pids: ['0C', '0D', '11', '05', '0B'] }), polls = plan(defs), text = pollText(polls);
  d.setDefs(defs, polls);
  b.command(`P${sum(text)};${text}`); b.command('Pdeadbeef;0,0,0101,0'); b.command('Q0,0,0902');
  let vin = ''; d.onAnswer = (_, req, x) => { if (req === '0902' && x) vin = vinOf(x); };
  for (let t = 100; t < 160; t += 0.05) { const v = Math.max(0, Math.min(40, (t - 110) * 4)); for (const l of b.tick(t, v, t > 110 && t < 120 ? 4 : 0)) if (l[0] === '#') parseCar(l, d.status); else assert.ok(d.line(l, (us) => us / 1e6)); }
  assert.equal(vin, 'APEXDEM0CAR000001'); assert.equal(d.status.cfg, sum(text)); assert.ok(d.on && d.status.rate >= 20);
  assert.ok(d.get('rpm') > 1000); assert.ok(Number.isNaN(d.get('nothing')));
  const s = d.slice(108, 125)!;
  assert.ok(s.rpm.t.length > 100 && s.rpm.t[0] >= 105.4 && s.rpm.t[s.rpm.t.length - 1] <= 125.51);
  near(chAt(s.rpm, 108.5), 780, 5); assert.ok(chAt(s.rpm, 112) > 1500); assert.ok(Number.isNaN(chAt(s.rpm, 140)));
  assert.ok(s.coolant.t.length < 12, 'flat stretches take little space');
});

test('history: holes, old values dropped, kept while recording', () => {
  const d = new CarData(), def = STD[0];
  for (let t = 0; t < 600; t += 0.1) if (t < 500 || t > 520) d.put(def, 1000 + (t % 7), t);
  assert.ok(d.tail('rpm', 1e9).t[0] > 100);
  assert.ok(Number.isNaN(interpAt(d, 510)));
  const k = new CarData(); k.keep(5); for (let t = 0; t < 1000; t += 0.1) k.put(def, t, t);
  assert.ok(k.tail('rpm', 1e9).t[0] <= 5);
});
function interpAt(d: CarData, t: number) { const s = d.slice(480, 540)!; return chAt(s.rpm, t); }
test('refusals are not values', () => { assert.ok(!positive('2104', [0x7f, 0x21, 0x12])); assert.ok(positive('2104', [0x61, 4])); });
