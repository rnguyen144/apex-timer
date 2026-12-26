// What the app makes of a raw recording (GPS device > Raw recording), worked out on the PC with the same code.
//   node --no-warnings tools/replay.ts <file> [--forget]      --forget: learn the mounting from nothing
import { readFileSync } from 'node:fs';
import { analyze, RunDetector, STANDARD_TESTS, type Pull } from '../src/core/drag.ts';
import { distM } from '../src/core/geo.ts';
import { Mount, type Imu, type MountState } from '../src/core/mount.ts';
import { Clock, LATENCY, Nav, refine } from '../src/core/nav.ts';
import { StillFilter } from '../src/core/still.ts';
import { GpsParser, parseImu } from '../src/core/stream.ts';
import type { LatLon, Sample } from '../src/core/types.ts';

const text = readFileSync(process.argv[2], 'utf8'), head = /^# apex-raw 1 mount=(\{.*\}) latency=([\d.]+)/.exec(text);
const known: MountState | null = head && !process.argv.includes('--forget') ? JSON.parse(head[1]) : null;
const p = new GpsParser(), clock = new Clock(), nav = new Nav(new Mount(known)), pos = new StillFilter(), imu: Imu[] = [], pulls: Pull[] = [];
nav.latency = head ? Number(head[2]) : LATENCY;
const det = new RunDetector((x) => pulls.push(x)), used: Sample[] = [], shown: LatLon[] = [];
let sensor = 0, corrected = 0, held = 0, letGo = 0, wasStill = false, ready = nav.mount.ready ? 0 : NaN, jump = 0;
for (const l of text.split(/\r?\n/)) {
  const i = parseImu(l);
  if (i) { sensor++; if (clock.ok) { const x = { t: clock.at(i.us, nav.latency), a: i.a, g: i.g }; nav.feedImu(x); if (!imu.length || x.t > imu[imu.length - 1].t) imu.push(x); } continue; }
  let s = p.parse(l);
  if (!s) continue;
  if (clock.feed(p.us, s.t)) { clock.feed(p.us, s.t); nav.reset(); imu.length = 0; }
  nav.feedGps(s);
  if (Number.isNaN(ready) && nav.mount.ready) ready = s.t - used[0].t;
  if (p.corrected) corrected++;
  if (nav.still) s = { ...s, v: 0, vn: 0, ve: 0 }; else if (s.fix < 3) s = nav.bridge(s) ?? s;
  const was = pos.at;
  pos.feed(s, nav.still, nav.mount.shake > 0.7);
  if (pos.at) { if (was) jump = Math.max(jump, distM(was, pos.at) - s.v * 0.15); shown.push(pos.at); }
  if (pos.still) held++; else if (wasStill) letGo++;
  wasStill = pos.still;
  used.push(s); det.feed(s);
}
det.finish();
if (used.length < 2) { console.log('No GPS lines in this file'); process.exit(1); }
const n = used.length, dur = used[n - 1].t - used[0].t, fix = used.filter((s) => s.fix >= 3), mean = (f: (s: Sample) => number) => fix.reduce((a, s) => a + f(s), 0) / fix.length;
const len = (a: LatLon[]) => a.reduce((d, q, i) => d + (i ? distM(a[i - 1], q) : 0), 0);
console.log(`${dur.toFixed(0)} s, ${n} GPS readings (${(n / dur).toFixed(1)}/s), ${sensor} sensor readings (${(sensor / dur).toFixed(0)}/s)`);
if (!fix.length) { console.log('Never had a 3D fix'); process.exit(0); }
console.log(`3D fix ${((100 * fix.length) / n).toFixed(0)} % of the time, ${mean((s) => s.sats).toFixed(1)} satellites, speed +-${mean((s) => s.sacc).toFixed(2)} m/s, place +-${mean((s) => s.hacc).toFixed(1)} m by its own account, WAAS ${((100 * corrected) / n).toFixed(0)} %`);
console.log(`Top speed ${Math.max(...fix.map((s) => s.v)).toFixed(1)} m/s. Map: held ${((100 * held) / n).toFixed(0)} % of the time, let go ${letGo} times, moved ${len(shown).toFixed(0)} m (speed adds up to ${fix.reduce((a, s, i) => a + (i && s.t - fix[i - 1].t < 1 ? s.v * (s.t - fix[i - 1].t) : 0), 0).toFixed(0)} m), largest jump ${jump.toFixed(1)} m`);
console.log(`Mounting: ${nav.mount.ready ? `known${ready ? ` after ${ready.toFixed(0)} s` : ' from the start'}, +-${nav.mount.yawStd.toFixed(1)} deg` : `not learned (${(100 * nav.mount.progress).toFixed(0)} %)`}`);
for (const x of pulls) {
  const o = { rollout: true }, g = analyze(x.samples, STANDARD_TESTS, o);
  if (!g.length) continue;
  const r = nav.mount.ready ? refine(x.samples, imu, nav.mount.R, nav.latency, nav.mount.bias) : null, f = r ? analyze(r.samples, STANDARD_TESTS, o) : [];
  console.log(`\n${x.brake ? 'Stop' : x.standing ? 'Standing start' : 'Rolling start'} at ${(x.samples[0].t - used[0].t).toFixed(0)} s: ${r ? `sensor worked in, GPS delay ${(1000 * r.latency).toFixed(0)} ms, differs from GPS speed by ${r.rms.toFixed(3)} m/s` : 'GPS alone'}`);
  for (const a of g) { const b = f.find((q) => q.testId === a.testId); console.log(`  ${a.label.padEnd(12)} GPS ${a.time.toFixed(3)}${b ? `   with sensor ${b.time.toFixed(3)}` : ''}${a.valid ? '' : `   not valid: ${a.why.join(', ')}`}`); }
}
