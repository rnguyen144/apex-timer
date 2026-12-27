import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ascii, brief, logName, nearby, pcAddress, tooMuch } from '../src/core/logtext.ts';

test('log text: one line, plain characters', () => {
  assert.equal(ascii('a\nb\u00b0 "x"'), 'a | b\\u00b0 "x"'); assert.equal(brief({ a: 1.123456789, b: NaN, c: 1766000000123.456, d: [33.12345678] }), '{"a":1.1234568,"b":null,"c":1766000000123.46,"d":[33.1234568]}');
  assert.match(logName(new Date(2026, 0, 2, 3, 4, 5)), /^log_20260102_030405\.txt$/);
});
test('oldest logs go first, never the newest', () => {
  const l = [1, 2, 3].map((i) => ({ name: 'f' + i, size: 10 }));
  assert.deepEqual(tooMuch(l, 30), []); assert.deepEqual(tooMuch(l, 15), ['f1', 'f2']); assert.deepEqual(tooMuch(l, 0), ['f1', 'f2']);
});
test('where to look for the PC', () => {
  const a = nearby('192.168.5.20'); assert.equal(a.length, 4 * 254 - 1); assert.ok(a.slice(0, 253).every((x) => x.startsWith('192.168.5.'))); assert.ok(a.includes('192.168.4.96') && a.includes('192.168.7.1'));
  for (const x of ['192.168.77.10', '25.3.4.5', '', '0.0.0.0']) assert.deepEqual(nearby(x), []);
});
test('address or link of the PC', () => {
  const k = 'ab'.repeat(24);
  assert.deepEqual(pcAddress(' 192.168.4.96 ', 8765), { base: 'http://192.168.4.96:8765', key: '' }); assert.deepEqual(pcAddress('http://pc:99/', 8765), { base: 'http://pc:99', key: '' });
  assert.deepEqual(pcAddress(`https://a-b.trycloudflare.com/#${k}`, 8765), { base: 'https://a-b.trycloudflare.com', key: k });
  for (const x of ['', 'https://a.b.com', `http://a.b.com/#${k}`, 'a b', `https://a.b.com/#${k.slice(0, 9)}`]) assert.equal(pcAddress(x, 8765), null);
});
test('receiver: goes on where it was, takes no odd names', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexlog-')), port = 18765 + Math.floor(Math.random() * 1000), p = spawn(process.execPath, ['tools/log-server.mjs', String(port), dir]), u = `http://127.0.0.1:${port}`;
  try {
    await new Promise((r) => p.stdout.once('data', r));
    const post = async (x: string, body: string) => { const r = await fetch(u + x, { method: 'POST', body }); return [r.status, (await r.json() as any).size]; }, n = 'log_20260102_030405.txt';
    assert.equal((await (await fetch(u + '/apex')).json() as any).apex, 1);
    assert.deepEqual(await post(`/log?name=${n}&from=0`, 'abc\n'), [200, 4]); assert.deepEqual(await post(`/log?name=${n}&from=0`, 'abc\n'), [200, 4]); assert.deepEqual(await post(`/log?name=${n}&from=4`, 'de\n'), [200, 7]);
    assert.equal(fs.readFileSync(path.join(dir, 'logs', n), 'utf8'), 'abc\nde\n');
    assert.deepEqual(await post('/file?name=rec_a1.json', '{"\u00b0":1}'), [200, 8]);
    assert.equal((await post('/file?name=../x.json', 'x'))[0], 404); assert.equal((await post('/log?name=..%2Fid.txt&from=0', 'x'))[0], 404);
    const h = await (await fetch(u + '/have')).json() as any; assert.deepEqual([h.logs, h.files], [{ [n]: 7 }, { 'rec_a1.json': 8 }]);
  } finally { p.kill(); await new Promise((r) => p.once('exit', r)); fs.rmSync(dir, { recursive: true, force: true }); }
});
