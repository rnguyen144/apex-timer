// Which way of finding the launch instant works best over many kinds of launch? (node tools/launch-study.ts)
import { simDrag } from '../src/core/sim.ts';
const est: Record<string, (ts: number[], vs: number[], edge: number) => number> = {};
for (const p of [1, 1.15, 1.25, 1.35, 1.5]) est[`power ${p}`] = (ts, vs, edge) => {
  const r = Math.max(1.05, vs[1] / vs[0]) ** (1 / p) - 1;
  return Math.max(edge, Math.min(ts[0], ts[0] - (ts[1] - ts[0]) / r));
};
for (const thr of [0.15, 0.25, 0.4]) for (const [name, fn] of Object.entries(est)) {
  let line = `thr ${thr} ${name.padEnd(11)}`;
  for (const hz of [18, 10]) for (const ramp of [0, 0.12, 0.25, 0.4]) {
    let sum = 0, sq = 0, n = 0;
    for (const grip of [0.35, 0.6, 1.1]) for (let k = 0; k < 60; k++) {
      const { samples: s, truth } = simDrag({ hz, ramp, grip, phase: (k % 20) / 20, seed: k + 1, noiseV: 0.03, vmax: 12 });
      let i = 0; while (s[i].t < truth.t0 + 1) i++; while (s[i].v >= thr) i--;
      const e = fn([s[i + 1].t, s[i + 2].t], [s[i + 1].v, s[i + 2].v], s[i].t - 0.5 / hz) - truth.t0;
      sum += e; sq += e * e; n++;
    }
    line += ` | ${hz}Hz r${ramp}: ${(1000 * sum / n).toFixed(0).padStart(4)} rms ${(1000 * Math.sqrt(sq / n)).toFixed(0).padStart(3)}`;
  }
  console.log(line);
}