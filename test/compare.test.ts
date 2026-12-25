import test from 'node:test';
import assert from 'node:assert/strict';
import { simDrag } from '../src/core/sim.ts';
import { alignRuns, runDelta } from '../src/core/compare.ts';
import { analyze, STANDARD_TESTS } from '../src/core/drag.ts';
import { interp } from '../src/core/trace.ts';

const run = (power: number, t0: number, extra = {}) => ({ brake: false, samples: simDrag({ t0, power, vmax: 50, ...extra }).samples });

test('standing runs line up at the launch, and the delta equals the ET difference', () => {
  const a = run(260, 1000), b = run(220, 5000.013), [A, B] = alignRuns([a, b]);
  const q = STANDARD_TESTS.filter((t) => t.id === 'eighth');
  const ta = analyze(a.samples, q, { rollout: false })[0], tb = analyze(b.samples, q, { rollout: false })[0];
  const { d, delta } = runDelta(A, B);
  assert.ok(Math.abs(interp(d, delta, 1609.344 / 8) - (tb.time - ta.time)) < 0.004);
  assert.ok(tb.time > ta.time);
  assert.ok(Math.abs(delta[0]) < 0.02);
});

test('rolling runs line up at the lowest speed they share', () => {
  const cut = (r: ReturnType<typeof run>, v: number) => ({ ...r, samples: r.samples.slice(r.samples.findIndex((s) => s.v > v)) });
  const al = alignRuns([cut(run(260, 0), 15), cut(run(230, 900), 20)]);
  const v = al.map((a) => interp(a.t, a.v, 0));
  assert.ok(Math.abs(v[0] - v[1]) < 0.05 && v[0] > 19.9, String(v));
});

test('braking runs line up at the highest speed they share', () => {
  const stop = (v0: number, t0: number) => ({ brake: true, samples: run(200, t0).samples.slice(0, 150).map((s, i) => ({ ...s, t: t0 + i / 18, v: Math.max(0, i < 18 ? v0 : v0 - ((i - 18) / 18) * 9) })) });
  const al = alignRuns([stop(30, 10), stop(27, 500)]);
  const v = al.map((a) => interp(a.t, a.v, 0));
  assert.ok(Math.abs(v[0] - v[1]) < 0.05 && Math.abs(v[0] - 26.95) < 0.1, String(v));
  assert.ok(al.every((a) => a.s[a.s.length - 1].v < 0.4));
});
