import test from 'node:test';
import assert from 'node:assert/strict';
import { bytes, chosen, customDef, customProblem, decode, defsFor, dtcs, plan, pollText, positive, PROFILES, shown, STD, sum, supported, vinOf, type Custom } from '../src/core/obd.ts';
import { CarData, chAt, parseCar } from '../src/core/cardata.ts';
import { SimObd } from '../src/core/simcar.ts';
import { OwnFirst } from '../src/core/ownfirst.ts';
import { broadcast, fromCar, mixedDefs, group, LONGEST, ownDefs, split, toCar } from '../src/core/obd.ts';
import { hostFor, statLines, MapacheLink, MAPACHE, MAPACHE_POLLS } from '../src/core/mapache.ts';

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
  assert.deepEqual(p.map((x) => x.req), ['010C110D0B0E10', '0104', '0105', '2104', '2105', '2106', '2127']);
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

const B = PROFILES.find((p) => p.id === 'f30')!.defs;
test('BMW F30: values where the DBC puts them, addresses, and the list fits the board', () => {
  const v = (req: string, hex: string, id: string) => val(req, hex, 'f30.' + id, B);
  near(v('224205', '62 4205 6400', 'boost'), 200, 1e-9); near(v('224AB0', '62 4AB0 C800', 'boostset'), 200, 1e-9);
  near(v('22DBE4', '62 DBE4 2710 2711 2712 FFFF', 'wfl') * 3.6, 100, 1e-9); near(v('22DBE4', '62 DBE4 2710 2711 2712 FFFF', 'wrr') * 3.6, -0.01, 1e-9);
  near(v('22DBE5', '62 DBE5 01F4', 'brake'), 50, 1e-9); near(v('224408', '62 4408 03E8', 'oil'), 100, 1e-9); near(v('22DA12', '62 DA12 0088', 'atf'), 88, 1e-9);
  near(v('22DC99', '62 DC99 00000000 01 6009 14', 'tp1'), 2.4, 1e-9); assert.equal(v('22DC99', '62 DC99 00000000 01 6009 14', 'tt1'), 20);
  assert.ok(Number.isNaN(v('22DBE4', '62 DBE4 2710', 'wfr')), 'a short answer gives no value'); assert.ok(Number.isNaN(v('224205', '7F2231', 'boost')));
  for (const d of B) { assert.match(d.tx, /^6F1[0-9A-F]{2}$/); assert.equal(d.rx, `6${d.tx.slice(3)}F1`); assert.match(d.req, /^22[0-9A-F]{4}$/); }
  const all = plan(defsFor({ profile: 'f30' }), { single: true });
  assert.ok(all.length <= 80, String(all.length)); assert.ok(pollText(all).length < 1400, String(pollText(all).length));
  assert.ok(chosen({ profile: 'f30' }).some((d) => d.id === 'f30.brake')); assert.equal(new Set(B.map((d) => d.id)).size, B.length);
  const c: Custom = { id: 'x', label: 'a', unit: '', tx: '6F112', rx: '612F1', req: '224408', at: 0, bytes: 2, signed: false, little: false, scale: 0.1, offset: 0, rate: 'slow' };
  assert.equal(customProblem(c), ''); assert.notEqual(customProblem({ ...c, rx: '612' }), ''); assert.notEqual(customProblem({ ...c, req: '22440844094410' }), '');
});

test('the old Mapache firmware: its seven values, its clock, and nothing else', () => {
  const k = new MapacheLink(), d = new CarData(); d.setDefs(MAPACHE, MAPACHE_POLLS);
  const T0 = 1798761600000, at: number[] = [], feed = (l: string, now: number) => { const x = k.feed(l, now); if (x.startsWith('#')) parseCar(x, d.status); else if (x) assert.ok(d.line(x, (us) => { at.push(us / 1e6); return us / 1e6; })); return x; };
  assert.equal(MAPACHE.length, 7);
  const say: [string, string, number, string][] = [['0C', 'rpm', 2500.25, 'rpm'], ['0D', 'speed_kmh', 97, 'carspeed'], ['11', 'throttle_pct', 14.9, 'throttle'], ['04', 'load_pct', 35.29, 'load'], ['05', 'coolant_C', 92, 'coolant'], ['0F', 'intake_C', -7, 'iat'], ['0B', 'map_kPa', 181, 'map']];
  for (const [p, n, v, id] of say) { feed(`O,5000000,${p},${n},${v.toFixed(2)}`, T0); near(d.get(id) * (id === 'carspeed' ? 3.6 : 1), v, 0.006, n); }
  feed('O,5000000,0C,rpm,0.00', T0); assert.equal(d.get('rpm'), 0);
  feed('S,12,6,38,0,0,9,0,0,0,5000000', T0); assert.ok(d.on && d.status.rate === 38 && d.status.bus === '500/11');
  feed('S,12,-,0,0,0,9,0,0,0,5000000', T0); assert.equal(d.status.state, 'search');
  for (const l of ['# Mapache central', 'A,1,0.0,0.0,1.0', 'N,FL,0,0,0,0,0,1', 'O,1,0C,rpm,', 'O,1,99,x,1', 'O,1,0C', '']) assert.equal(k.feed(l, T0), '', l);
  // a late line doesn't move the clock; the counter running over and a restart don't either
  const t = (us: number, now: number) => Number(k.feed(`O,${us},0D,speed_kmh,1.00`, now).split(',')[1]) / 1e6 - T0 / 1000;
  near(t(6000000, T0 + 1300), 1, 1e-3); near(t(7000000, T0 + 2000), 2, 1e-3);
  const j = new MapacheLink(), q = (us: number, now: number) => Number(j.feed(`O,${us},0D,speed_kmh,1.00`, now).split(',')[1]) / 1e6 - T0 / 1000;
  near(q(4294000000, T0), 0, 1e-3); near(q(1032704, T0 + 2000), 2, 1e-3); near(q(900000000, T0 + 900967), 900.967, 0.06); near(q(200000, T0 + 950000), 950, 1e-3);
});

test('the older Mapache firmware without a stream: its status page', () => {
  const d = new CarData(), k = new MapacheLink(), T0 = 1798761600000; d.setDefs(MAPACHE, MAPACHE_POLLS);
  const page = (ps: number) => `{"up":93,"proto":"6","obdps":${ps},"tcp":false,"ovf":0,"obd":[{"n":"rpm","h":true,"v":812.25},{"n":"speed_kmh","h":true,"v":0.00},{"n":"coolant_C","h":true,"v":91.00},{"n":"map_kPa","h":false,"v":0.00}],"nodes":[]}`;
  const feed = (t: string, now: number) => { const l = statLines(t, now)!; for (const x of l.map((y) => k.feed(y, now))) if (x.startsWith('#')) parseCar(x, d.status); else if (x) assert.ok(d.line(x, (us) => us / 1e6)); return l.length; };
  assert.equal(feed(page(41), T0), 4); near(d.get('rpm'), 812.25, 1e-9); near(d.get('coolant'), 91, 1e-9); assert.ok(Number.isNaN(d.get('map'))); assert.ok(d.on && d.status.rate === 41);
  feed(page(41), T0 + 250); near(d.tail('rpm', 9).t[1] - d.tail('rpm', 9).t[0], 0.25, 1e-3);
  assert.equal(feed(page(0), T0 + 500), 1, 'old values of a sleeping car are not passed on'); assert.equal(d.status.state, 'search');
  for (const x of ['', '<html>', '{}', 'null', '[]']) assert.equal(statLines(x, T0), null, x);
  assert.equal(hostFor('192.168.4.2'), '192.168.4.1'); assert.equal(hostFor('10.0.0.7'), '10.0.0.1'); for (const x of ['169.254.3.4', '0.0.0.0', '127.0.0.1', '192.168.4.1', 'oops']) assert.equal(hostFor(x), '', x);
});

test('the chosen polling rate caps the quick values only', () => {
  const d = chosen({ pids: ['0C', '0D', '11', '0B', '05', '0E'] }), ms = (hz?: number) => plan(d, undefined, hz).map((x) => x.ms);
  assert.deepEqual(ms(0), ms()); assert.equal(Math.min(...ms()), 0);
  assert.equal(Math.min(...ms(10)), 100); assert.equal(Math.max(...ms(10)), 2000); assert.ok(ms(2).every((x) => x >= 500));
  assert.deepEqual(plan(d, undefined, 5).map((x) => x.req), plan(d).map((x) => x.req));
});

test('a car that answers standard questions only when asked of everyone (BMW)', () => {
  const o = { profile: 'f30', std: broadcast('500/11'), pids: ['0C', '0D', '11', '04', '05', '0F', '0B', '42'] }, defs = chosen(o), polls = plan(defs, o, 10), text = toCar(pollText(polls), o.std);
  assert.ok(!/(^|;)0,0,/.test(text) && text.includes('7DF,7E8,010C')); assert.ok(text.includes('6F112,612F1,'));
  for (const p of polls.filter((x) => x.tx === '0')) assert.ok(1 + p.req.slice(2).match(/../g)!.reduce((a, x) => a + 1 + STD.find((d) => d.req === '01' + x)!.len!, 0) <= 7, p.req);
  assert.deepEqual(new Set(polls.filter((x) => x.tx === '0').flatMap((x) => x.req.slice(2).match(/../g)!)), new Set(o.pids));
  const b = new SimObd(), d = new CarData(); b.shy = true; d.setDefs(defs, polls); b.command(`P${sum(text)};${text}`);
  for (let t = 0; t < 5; t += 0.05) for (const l of b.tick(t, 10, 0)) if (l[0] === 'O') d.line(fromCar(l, o.std), (us) => us / 1e6);
  for (const id of ['rpm', 'carspeed', 'throttle', 'load', 'coolant', 'iat', 'map']) assert.ok(Number.isFinite(d.get(id)), id);
  assert.equal(fromCar('O,1,6F112,224205,62', o.std), 'O,1,6F112,224205,62'); assert.equal(toCar('0,0,010C,0'), '0,0,010C,0'); assert.equal(broadcast('500/29'), '18DB33F1,18DAF110');
});

test('BMW answers of a real car, parked', () => {
  const v = (id: string, hex: string) => { const d = PROFILES.find((p) => p.id === 'f30')!.defs.find((x) => x.id === 'f30.' + id)!; return decode(d.req, bytes(hex)!, [d])[0]?.v; };
  near(v('boost', '624205324D'), 100.6, 0.1); near(v('oil', '62440803AC'), 94, 0.1); near(v('oilp', '62586F0CDF'), 3.295, 1e-3); assert.equal(v('egstq', '62442FFFF3'), -13);
  near(v('tp0', '62DC9824F9143B00FC0816150921020200000000000000FFFF6B0308FFFF0000'), 2.3, 1e-3); assert.equal(v('tt0', '62DC9824F9143B00FC0816150921020200000000000000FFFF6B0308FFFF0000'), 22);
  for (const id of ['tp0', 'tt0']) assert.ok(!Number.isFinite(v(id, '62DC9824F9143B009C187F150921020200000000030000FFFF6B03FFFFFF0000') ?? NaN), id);
});

test('BMW: its own questions bring the standard values, two in one', () => {
  const o = { profile: 'f30', pids: ['0C'] }, defs = ownDefs(o), one = plan(defs, o);
  assert.ok(defs.every((d) => d.tx !== '0')); for (const id of ['rpm', 'throttle', 'carspeed', 'map', 'load', 'coolant', 'iat', 'volts', 'f30.boost', 'f30.wfl']) assert.ok(defs.some((d) => d.id === id), id);
  const b = new SimObd(), d = new CarData(), run = (p: typeof one, t0: number) => { const text = pollText(p); d.setDefs(defs, p); b.command(`P${sum(text)};${text}`); for (let t = t0; t < t0 + 6; t += 0.05) for (const l of b.tick(t, 0, 0)) if (l[0] === 'O') d.line(l, (us) => us / 1e6); };
  b.bmw = true; run(one, 0); near(d.get('rpm'), 780, 5); near(d.get('oil'), 94, 1e-6); near(d.get('coolant'), 94.5, 1e-6); near(d.get('volts'), 14.2, 1e-6); assert.ok(d.heard.has('6F112'));
  const two = group(one, new Map([['6F112', 2]]), d.good, d.len), long = two.filter((p) => p.req.length === 10);
  assert.ok(long.length >= 2 && two.length < one.length && long.every((p) => p.req.length <= 12)); assert.ok(one.every((p) => p.req.length === 6), 'the single list is left as it was');
  d.now.clear(); run(two, 6); near(d.get('rpm'), 780, 5); near(d.get('volts'), 14.2, 1e-6); near(d.get('throttle'), 13, 2); assert.ok(![...d.dead].some((k) => k.length === 16));
  // the number of the second value also turns up inside the first one's bytes
  const x = defs.filter((e) => e.id === 'rpm' || e.id === 'throttle'); assert.deepEqual(decode('2248074600', bytes('62480746004600' + '0680')!, x).map((r) => [r.def.id, r.v]), [['rpm', 8960], ['throttle', 13]]);
  assert.deepEqual(decode('2248074600', bytes('7F2213')!, x), []);
  // four in one: with known lengths nothing is mistaken for the next number; what is left out costs only itself
  const q = '224807460043004205', ln = (k: string) => ({ '224807': 2, '224600': 2, '224300': 1, '224205': 2 })[k], a = bytes('62' + '48074600' + '46004300' + '4300BE' + '4205324D')!;
  assert.deepEqual(split(q, a, ln).map((y) => y.b.slice(3)), [[0x46, 0], [0x43, 0], [0xbe], [0x32, 0x4d]]);
  assert.deepEqual(split(q, bytes('62' + '48070640' + '4205324D')!, ln).map((y) => y.req), ['224807', '224205']);
  // a late answer to another question brings no value, and no wrong length
  assert.deepEqual(decode('224600', bytes('6248070640')!, x), []); const l0 = new Map(d.len); d.setDefs(defs, one); d.line('O,1,6F112,224600,6243000DAA580F90', () => 1); assert.deepEqual(d.len, l0);
  const four = group(one, new Map([['6F112', 4]]), d.good, d.len); assert.ok(four.some((p) => p.req.length === 18) && four.length < two.length); assert.deepEqual(new Set(four.flatMap((p) => p.req.slice(2).match(/.{4}/g)!)), new Set(one.map((p) => p.req.slice(2))));
  const fastest = four.find((p) => p.req.includes('4807'))!; assert.equal(fastest.ms, one.find((p) => p.req === '224807')!.ms); assert.ok(!fastest.req.includes('4408'), 'slow ones don\'t ride along with the quick ones');
  const big = new Map(d.len); for (const k of big.keys()) big.set(k, 30); assert.ok(group(one, new Map([['6F112', 8]]), d.good, big).every((p) => (p.req.length - 2) / 4 <= 2), `no more than ${LONGEST} bytes`);
  b.long = 24; d.now.clear(); run(four, 12); near(d.get('rpm'), 780, 5); near(d.get('coolant'), 94.5, 1e-6);
  assert.ok(mixedDefs({ ...o, chans: ['f30.boost'], pids: ['0C', '0D', '11'] }).some((e) => e.id === 'rpm') === false); assert.ok(mixedDefs({ ...o, chans: ['rpm', 'f30.boost'], pids: ['0C', '0D', '11'] }).some((e) => e.id === 'rpm' && e.tx === '0'));
});
test('BMW: standard questions only when its own stay unanswered', () => {
  const w = new OwnFirst(); let t = 0; const go = (s: number, ok: boolean, heard: () => number) => { for (let i = 0; i < s; i++) w.step(t += 1000, ok, heard()); };
  go(60, true, () => t); assert.equal(w.mixed, false);
  const last = t; go(22, true, () => last); assert.equal(w.mixed, false, 'a pause the board makes itself'); go(8, true, () => last); assert.equal(w.mixed, true);
  go(2, false, () => last); assert.equal(w.mixed, true, 'a short drop'); go(3, false, () => last); assert.equal(w.mixed, false, 'ignition off: try again');
  go(5, true, () => last); assert.equal(w.mixed, false); go(4, true, () => last); assert.equal(w.mixed, true);
  w.reset(); for (let i = 0; i < 5; i++) { go(4, true, () => NaN); go(1, false, () => NaN); } assert.equal(w.mixed, true, 'the board losing the car in between doesn\'t start it over');
});

test('BMW Z4: answers of a real one, warm and idling', () => {
  const o = ownDefs({ profile: 'z4', chans: ['coolant', 'oil', 'iat', 'rpm'] }), v = (id: string, hex: string) => { const d = o.find((x) => x.id === id)!; return decode(d.req, bytes(hex)!, [d])[0]?.v; };
  near(v('coolant', '6243000E33'), 90.35, 1e-6); near(v('oil', '6244080E4C'), 92.85, 1e-6); near(v('iat', '62580F9E'), 70.5, 1e-9); assert.equal(v('coolant', '6244080E4C'), undefined);
});
test('a lost answer and a refusal are told apart', () => {
  const o = { profile: 'f30', chans: ['rpm', 'coolant'] }, defs = ownDefs(o), one = plan(defs, o), d = new CarData(); d.setDefs(defs, one);
  d.line('O,1,6F112,224807,', () => 1); d.line('O,1,6F112,224807,,1200', () => 1); assert.deepEqual([d.misses.get('6F112/224807')!.n, d.misses.get('6F112/224807')!.refused], [2, false]);
  d.line('O,1,6F112,224300,7F2231', () => 1); assert.ok(d.misses.get('6F112/224300')!.refused); d.line('O,1,6F112,224300,7F2221', () => 1); assert.ok(!d.misses.get('6F112/224300')!.refused);
  let took = 0; d.onAnswer = (_, __, ___, t) => { took = t; }; d.line('O,1,6F112,224807,6248070640,203', () => 1); assert.equal(took, 20.3); assert.ok(!d.misses.has('6F112/224807')); near(d.get('rpm'), 800, 1e-9);
  parseCar('# car fw=obd-1.2.0 state=ok bus=500/11 rate=46 items=6 cfg=ccbc1640 err=0 ecu=7E8 long=24', d.status); assert.equal(d.status.long, 24); parseCar('# car fw=obd-1.1.0 state=ok bus=500/11 rate=46 cfg=a err=0', d.status); assert.equal(d.status.long, 6);
});

test('BMW Z4: its own formulas where they differ from the 3 Series', () => {
  const Z = PROFILES.find((p) => p.id === 'z4')!.defs, v = (id: string, hex: string, l = Z) => { const d = l.find((x) => x.id === id)!; return decode(d.req, bytes(hex)!, [d])[0]?.v; };
  assert.equal(new Set(Z.map((d) => d.id)).size, Z.length); near(v('f30.oil', '6244080E58'), 94.05, 1e-6); near(v('f30.steer', '6104FFF8000000000000'), -1, 1e-9); near(v('f30.alat', '610400000000099300'), 1, 1e-3);
  near(v('f30.tp0', '62DC98' + '0000000000' + '0910' + '4D' + '0000'), 2.32, 1e-9); near(v('f30.tt0', '62DC98' + '0000000000' + '0910' + '4D' + '0000'), 25, 1e-9); assert.equal(v('f30.tp0', '62DC98' + '0000000000' + 'FFFF' + 'FF'), undefined);
  const o = defsOwn('z4'); near(v('oil', '6244080E58', o), 94.05, 1e-6); near(v('rpm', '6248070640', o), 800, 1e-9); near(v('ambient', '62D11278', o), 20, 1e-9); assert.equal(o.find((d) => d.id === 'ambient')!.tx, '6F160'); assert.ok(!o.some((d) => d.id === 'throttle'));
  near(v('oil', '62440803AC', defsOwn('f30')), 94, 1e-6); assert.ok(plan(o).every((p) => p.req.length <= 12 && p.tx.length === 5));
});
const defsOwn = (profile: string) => ownDefs({ profile, chans: ['oil', 'rpm', 'ambient', 'throttle', 'f30.steer'] });

test('Toyota Prius Prime: answers recorded from a 2020 car (OBDb, CC BY-SA 4.0)', () => {
  const P = PROFILES.find((p) => p.id === 'prime')!.defs, v = (req: string, hex: string, id: string) => val(req, hex, 'prime.' + id, P);
  const hv = '62 1F9A 0E00 4F80 02BA 000000';
  near(v('221F9A', hv, 'hvv'), 318, 1e-9); near(v('221F9A', hv, 'hva'), 69.8, 1e-9); near(v('221F9A', hv, 'hvkw'), 22196, 1);
  near(v('221F5B', '621F5B3D', 'soc'), 23.92, 0.01);                                    // this one from a 2017 car
  const mg = '62 10A1 8BC4 81BF 0200 81B1'; assert.equal(v('2210A1', mg, 'mgrpm'), 3012); near(v('2210A1', mg, 'mgtq'), 54.125, 1e-9);
  const w = '62 1075 81D0 8201 8206 81C9'; near(v('221075', w, 'wfr') * 3.6, 4.64, 1e-6); near(v('221075', w, 'wfl') * 3.6, 5.13, 1e-6); near(v('221075', w, 'wrr') * 3.6, 5.18, 1e-6); near(v('221075', w, 'wrl') * 3.6, 4.57, 1e-6);
  near(v('2147', '6147 00FE 80 8037 000000', 'steer'), 5.5, 1e-6); near(v('2147', '6147 00FE 80 8037 000000', 'alon'), -0.04, 1e-9); assert.equal(v('2147', '6147 00FE 80 8037 000000', 'yaw'), 0);
  assert.ok(Number.isNaN(v('2130', '6130 0000 0000 00', 'tp0'))); near(v('2130', '6130 00BA C0BA 00', 'tp1'), 2.7069, 1e-3); assert.equal(v('2116', '6116 003C 3E3E 00', 'tt1'), 20);
  assert.equal(new Set(P.map((d) => d.id)).size, P.length);
});
test('Toyota Prius Prime: standard questions to everyone, its own to each computer', () => {
  const o = { profile: 'prime', std: broadcast('500/11'), pids: ['0C', '0D', '11', '05'] }, defs = chosen(o), polls = plan(defs, o), text = toCar(pollText(polls), o.std);
  assert.ok(text.length < 1400 && polls.length <= 40); assert.match(text, /(^|;)7DF,7E8,01/); assert.doesNotMatch(text, /(^|;)0,0,/); assert.match(text, /;7D2,7DA,221F9A,0/); assert.match(text, /;7B0,7B8,2147,0/); assert.match(text, /;7502A,7582A,2130,2000/);
  assert.equal(polls.filter((p) => p.req === '221F9A').length, 1);
  const c = new CarData(); c.setDefs(defs, polls);
  c.line('O,1000000,7502A,2130,613000BAC0BA00,120', (us) => us / 1e6); c.line('O,1100000,7D2,221F9A,621F9A0E004F8002BA000000,120', (us) => us / 1e6);
  near(c.get('prime.tp3'), 2.7069, 1e-3); near(c.get('prime.hvkw'), 22196, 1); assert.ok(Number.isNaN(c.get('prime.tp0')));
});
