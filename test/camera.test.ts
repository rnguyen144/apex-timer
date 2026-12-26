import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoFilm, CamLink, newCam, parseCam, timeCmd, type AutoIn } from '../src/core/camera.ts';
import { base64, DEMUX_JS } from '../src/core/player.ts';
import { SAMPLE } from '../src/core/sample.ts';

const LINE = (ack: number, x = '') => `# cam fw=cam-1.0.0 ack=${ack} state=ready rec=0 busy=0 batt=87 left=7200 dur=0 sd=0 hot=0 band=0 host=1 view=play kbps=2510 drop=0 miss=2 name="HERO11 Black" err="start refused (1)"${x}`;
test('camera status line', () => {
  const s = newCam();
  assert.ok(parseCam(LINE(7), s));
  assert.deepEqual([s.state, s.batt, s.left, s.host, s.view, s.miss, s.name, s.err, s.ack, s.rec], ['ready', 87, 7200, true, 'play', 2, 'HERO11 Black', 'start refused (1)', 7, false]);
  assert.ok(!parseCam('# cam none', s)); assert.ok(!parseCam('# car fw=x', s));
});
test('commands are sent again until the board has them, newest wish first', () => {
  let t = 1e12; const out: string[] = [], c = new CamLink((l) => out.push(l.trim()), () => t), seq = () => Number(/^V(\d+)/.exec(out[out.length - 1])![1]);
  c.cmd('rec1'); const a = seq();
  t += 800; c.tick(false); assert.equal(out.length, 2); assert.equal(out[0], out[1]);
  c.cmd('rec0'); c.cmd('rec1'); c.cmd('rec0');                       // while the first is on its way
  c.line(LINE(a - 5).replace('ready', 'link')); assert.equal(seq(), a);
  c.line(LINE(a).replace('ready', 'link')); assert.match(out[out.length - 1], /,rec0$/); assert.equal(seq(), a + 1);
  c.line(LINE(a + 1).replace('ready', 'link')); assert.ok(!c.waiting);
  const n = out.length; c.line(LINE(a + 1)); assert.match(out[n], /,time,2001,/);                   // the clock, once, when it is connected
  c.line(LINE(a + 2)); c.line(LINE(a + 2)); assert.equal(out.length, n + 1);
  assert.ok(c.linked); t += 5000; assert.ok(!c.linked);
});
test('stays connected only while wanted; a dead link gives up', () => {
  let t = 1e12; const out: string[] = [], c = new CamLink((l) => out.push(l), () => t);
  const s = (n: number) => { for (let i = 0; i < n * 2; i++) { t += 500; if (i % 2) c.line(LINE(Number(/^V(\d+)/.exec(out[out.length - 1] ?? 'V0')![1]))); c.tick(true); } };
  s(95); assert.equal(out.filter((l) => l.includes(',on')).length, 4);
  out.length = 0; c.cmd('rec1'); for (let i = 0; i < 40; i++) { t += 500; c.tick(false); }
  assert.equal(out.length, 10); assert.ok(!c.waiting);
});
test('camera clock: local time, zone and summer time', () => {
  const p = timeCmd(new Date(2026, 6, 4, 15, 6, 7)).split(','); assert.deepEqual(p.slice(0, 7), ['time', '2026', '7', '4', '15', '6', '7']);
  assert.equal(Number(p[7]), -new Date(2026, 6, 4).getTimezoneOffset());
});
test('films by itself', () => {
  const film = (mode: AutoIn['mode'], steps: [number, Partial<AutoIn>][], stopAt = Infinity) => {
    const a = new AutoFilm(), ev: string[] = []; let x: AutoIn = { mode, runs: true, det: 'moving', lap: false, drive: false, rec: false };
    for (let t = 1; t < 400; t++) { for (const [at, p] of steps) if (at === t) x = { ...x, ...p }; if (t === stopAt) x.rec = false; const r = a.feed(t, x); if (r !== null) { x.rec = !!r; ev.push(`${t}:${r}`); } }
    return ev;
  };
  assert.deepEqual(film('timing', [[10, { det: 'ready' }], [30, { det: 'accel' }], [42, { det: 'moving' }]]), ['10:1', '49:0']);          // a run
  assert.deepEqual(film('timing', [[10, { det: 'ready' }]]), ['10:1', '107:0']);                                                         // parked: not for ever
  assert.deepEqual(film('timing', [[10, { lap: true }], [200, { lap: false }]]), ['10:1', '207:0']);
  assert.deepEqual(film('timing', [[10, { lap: true }], [200, { lap: false }], [210, { lap: true }], [220, { lap: false }]], 50), ['10:1', '210:1', '227:0']);          // stopped by hand: left alone until the next one
  assert.deepEqual(film('timing', [[10, { runs: false, det: 'ready', drive: true }]]), []);
  assert.deepEqual(film('drive', [[10, { drive: true }], [300, { drive: false }]]), ['10:1', '307:0']);
  assert.deepEqual(film('off', [[10, { drive: true, lap: true, det: 'accel' }]]), []);
  assert.deepEqual(film('timing', [[5, { rec: true }], [10, { lap: true }], [50, { lap: false }]]), []);                                 // the user's own film
});

interface Unit { key: boolean; pts: number; nals: Uint8Array[] }
const { Demux, avcC, sized } = new Function(`${DEMUX_JS}; return { Demux, avcC, sized };`)() as { Demux: new (f: (u: Unit) => void) => { feed(b: Uint8Array): void; flush(): void; lost: number; skipped: number }; avcC(a: Uint8Array, b: Uint8Array): Uint8Array; sized(n: Uint8Array[]): Uint8Array };
const ts = new Uint8Array(Buffer.from(SAMPLE, 'base64')), run = (parts: Uint8Array[]) => { const u: Unit[] = [], d = new Demux((x) => u.push(x)); parts.forEach((p) => d.feed(p)); d.flush(); return { u, d }; };
test('picture stream: every picture comes out whole, in order', () => {
  const { u, d } = run([ts]);
  assert.equal(u.length, 60); assert.equal(d.lost, 0); assert.deepEqual(u.map((x, i) => (x.key ? i : -1)).filter((i) => i >= 0), [0, 30]);
  for (let i = 1; i < u.length; i++) assert.ok(Math.abs(u[i].pts - u[i - 1].pts - 1e6 / 30) < 20);
  const sps = u[0].nals.find((n) => (n[0] & 31) === 7)!, pps = u[0].nals.find((n) => (n[0] & 31) === 8)!, c = avcC(sps, pps);
  assert.deepEqual([...c.slice(0, 8)], [1, sps[1], sps[2], sps[3], 255, 225, 0, sps.length]); assert.equal(c.length, 11 + sps.length + pps.length);
  const z = sized(u[1].nals); let at = 0, n = 0; while (at < z.length) { at += 4 + ((z[at] << 24) | (z[at + 1] << 16) | (z[at + 2] << 8) | z[at + 3]); n++; } assert.equal(at, z.length); assert.ok(n >= 1);
  const cut: Uint8Array[] = []; for (let i = 0; i < ts.length; i += 188 * 21) cut.push(ts.subarray(i, i + 188 * 21));
  assert.equal(run(cut).u.length, 60);
});
test('picture stream: after a loss it goes on at the next key picture', () => {
  const at = 188 * Math.floor(ts.length / 188 / 4), { u, d } = run([ts.subarray(0, at), ts.subarray(at + 188 * 3)]);
  assert.equal(d.lost, 1); assert.ok(d.skipped > 3); assert.ok(u.length > 32 && u.length < 55);
  const jump = u.findIndex((x, i) => i > 0 && x.pts - u[i - 1].pts > 40000); assert.ok(u[jump].key);
});
test('base64', () => { for (const n of [0, 1, 2, 3, 4000]) { const b = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255); assert.equal(base64(b), Buffer.from(b).toString('base64')); } });
