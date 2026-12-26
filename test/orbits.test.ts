import test from 'node:test';
import assert from 'node:assert/strict';
import { orbitUrls, placeMsg, RinexReader, timeMsg, usable } from '../src/core/orbits.ts';

// from BRDC00WRD_R_20263590000_01D_MN.rnx (BKG), G17 at 22:00
const REC = `G17 2026 12 25 22 00 00-2.243951894343e-04-1.023181539495e-12 0.000000000000e+00
     2.200000000000e+01 1.246875000000e+01 4.596977196838e-09 2.370146399894e+00
     8.959323167801e-07 1.245344046038e-02 1.062825322151e-05 5.153765907288e+03
     5.112000000000e+05 1.434236764908e-07 3.087587811157e+00 3.911554813385e-08
     9.555948836769e-01 1.674375000000e+02-1.025399370102e+00-7.713535585433e-09
    -7.853898574972e-10 1.000000000000e+00 2.450000000000e+03 0.000000000000e+00
     2.000000000000e+00 0.000000000000e+00-1.117587089539e-08 2.200000000000e+01
     5.040180000000e+05 4.000000000000e+00                                      
`;
const NOW = Date.UTC(2026, 11, 25, 23, 0, 0);
const read = (t: string, now = NOW, step = 97) => { const r = new RinexReader(now / 1000); for (let i = 0; i < t.length; i += step) r.feed(t.slice(i, i + step)); return r.end(); };
const bytes = (hex: string) => Buffer.from(hex, 'hex');

test('a published orbit becomes the receiver message with the same numbers', () => {
  const o = read('header line\n' + REC + 'R01 2026 12 25 22 15 00 1 2 3\n     1 2 3 4\n');
  assert.equal(o.length, 1);
  const m = bytes(o[0].hex), p = m.subarray(6, -2);
  assert.deepEqual([...m.subarray(0, 6)], [0xb5, 0x62, 0x13, 0x00, 68, 0]);
  let a = 0, b = 0; for (const x of m.subarray(2, -2)) { a = (a + x) & 255; b = (b + a) & 255; }
  assert.deepEqual([...m.subarray(-2)], [a, b]);
  const near = (x: number, y: number, tol: number) => assert.ok(Math.abs(x - y) <= tol, `${x} ${y}`), P = Math.PI;
  assert.equal(p[2], 17); assert.equal(p[6], 0); assert.equal(p.readUInt16LE(8), 22);
  near(p.readInt32LE(16) * 2 ** -31, -2.243951894343e-4, 2 ** -32);
  near(p.readUInt32LE(32) * 2 ** -33, 1.245344046038e-2, 2 ** -34);
  near(p.readUInt32LE(36) * 2 ** -19, 5153.765907288, 2 ** -20);
  near(p.readInt32LE(24) * 2 ** -31 * P, 2.370146399894, 1e-9);
  near(p.readInt32LE(44) * 2 ** -31 * P, 3.087587811157, 1e-9);
  near(p.readInt32LE(60) * 2 ** -43 * P, -7.713535585433e-9, 1e-13);
  assert.equal(p.readUInt16LE(40) * 16, 511200); assert.equal(p.readUInt16LE(10) * 16, 511200);
});

test('sick, old and damaged records are left out', () => {
  assert.equal(read(REC.replace(' 2.000000000000e+00 0.000000000000e+00-1.1', ' 2.000000000000e+00 6.300000000000e+01-1.1')).length, 0);
  assert.equal(read(REC, NOW + 2 * 3600e3).length, 0);
  assert.equal(read(REC.split('\n').slice(0, 4).join('\n')).length, 0);
  const o = read(REC);
  assert.equal(usable(o, NOW / 1000).length, 1); assert.equal(usable(o, NOW / 1000 + 5 * 3600).length, 0);
});

test('time, place and file names', () => {
  const t = bytes(timeMsg(Date.UTC(2026, 11, 26, 0, 1, 2, 250))), p = t.subarray(6, -2);
  assert.deepEqual([p[0], p.readInt8(3), p.readUInt16LE(4), p[6], p[7], p[8], p[9], p[10], p.readUInt32LE(12)], [16, 18, 2026, 12, 26, 0, 1, 2, 250e6]);
  const q = bytes(placeMsg(35, -117.5, 5000)).subarray(6, -2);
  assert.deepEqual([q.readInt32LE(4), q.readInt32LE(8), q.readUInt32LE(16)], [35e7, -1175e6, 500000]);
  assert.match(orbitUrls(Date.UTC(2027, 0, 1, 1))[1], /2026\/365\/BRDC00WRD_S_20263650000/);
  assert.equal(orbitUrls(Date.UTC(2026, 11, 25, 12)).length, 2);
});
