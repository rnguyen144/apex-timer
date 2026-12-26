import test from 'node:test';
import assert from 'node:assert/strict';
import { clampWin, linePath, lower, nice, tickText, visible } from '../src/core/plot.ts';

test('steps and tick labels', () => {
  assert.equal(nice(100, 5), 20); assert.equal(nice(7, 4), 2); assert.equal(nice(0.37, 4), 0.1);
  assert.equal(tickText(0.30000000000000004, 0.1), '0.3'); assert.equal(tickText(1500, 500), '1500'); assert.equal(tickText(-0.0001, 0.1), '0.0'); assert.equal(tickText(20, 20), '20');
});
test('the shown part, with the line cut at its edges', () => {
  const x = [0, 1, 2, 3, 4], y = [0, 10, 20, 30, 40];
  assert.equal(lower(x, 2.5), 3);
  const v = visible(x, y, 1.5, 2.5); assert.deepEqual([v.from, v.to, v.min, v.max], [1, 3, 15, 25]);
  assert.equal(visible(x, [NaN, NaN, NaN, NaN, NaN], 0, 4).max, -Infinity);
});
test('no peak is lost however long the recording, and holes stay holes', () => {
  const n = 50000, x = Array.from({ length: n }, (_, i) => i), y = x.map(() => 1); y[31234] = 99; y[12345] = -7;
  const d = linePath(x, y, 0, n - 1, (v) => (v / n) * 300, (v) => v, 300);
  assert.ok(d.includes(' 99.0') && d.includes(' -7.0')); assert.ok(d.split('L').length < 1300);
  y.fill(NaN, 20000, 25000); assert.equal(linePath(x, y, 0, n - 1, (v) => (v / n) * 300, (v) => v, 300).split('M').length - 1, 2);
});
test('the window stays inside the recording', () => {
  assert.equal(clampWin([0, 100], -5, 120), null);
  assert.deepEqual(clampWin([0, 100], -10, 10), [0, 20]); assert.deepEqual(clampWin([0, 100], 95, 115), [80, 100]);
  const w = clampWin([0, 100], 50, 50)!; assert.ok(Math.abs(w[1] - w[0] - 0.25) < 1e-9);
});
