// Sums up a log from the app.   node tools/log-read.mjs [newest n files = 1 | file] [events | states | gps | board] [text to look for]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../apex-logs/logs'), [what = '1', show = '', find = ''] = process.argv.slice(2);
const files = fs.existsSync(what) && fs.statSync(what).isFile() ? [what] : fs.readdirSync(dir).filter((f) => f.startsWith('log_')).sort().slice(-Number(what)).map((f) => path.join(dir, f));
const q = (a, p) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN; }, f1 = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '--');
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111195, (a[1] - b[1]) * 111195 * Math.cos((a[0] * Math.PI) / 180));
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8'), start = Number(/start=(\d+)/.exec(text)?.[1] ?? 0), at = (ms) => new Date(start + ms).toLocaleTimeString();
  const g = [], st = [], ev = []; let imu = 0, car = 0, sky = '', end = 0;
  for (const l of text.split('\n')) {
    const m = /^(\d+) (\S+) ?(.*)$/.exec(l); if (!m) continue;
    const t = Number(m[1]), k = m[2], x = m[3]; end = t;
    if (k === '<') {
      if (show === 'board' && x.includes(find)) console.log(at(t), x);
      if (x[0] === 'G') { const p = x.split(',').map(Number); if (p.length > 15) g.push({ t, fix: p[3], sats: p[4], at: [p[5], p[6]], v: p[8], hacc: p[11], sacc: p[13] }); if (show === 'gps') console.log(at(t), x); }
      else if (x[0] === 'I') imu++; else if (x[0] === 'O') car++; else if (x.startsWith('# sky')) sky = x; else if (/^# (boot|ERR|WARN|cfg)/.test(x)) ev.push([t, 'board', x]);
    } else if (k === 'A') { try { const a = JSON.parse(x); st.push({ t, ...a }); if (show === 'states' && x.includes(find)) console.log(at(t), x); } catch {} } else if (k !== 'P') ev.push([t, k, x]);
  }
  console.log(`\n${path.basename(file)}  ${new Date(start).toLocaleString()} to ${at(end)}, ${(text.length / 1e6).toFixed(2)} MB, app version ${/ app=(\d+)/.exec(text.slice(0, 200))?.[1] ?? '?'}`);
  if (g.length > 1) {
    const s = (g[g.length - 1].t - g[0].t) / 1000, gaps = g.slice(1).map((x, i) => x.t - g[i].t), fix = g.filter((x) => x.fix >= 3);
    console.log(`GPS     ${g.length} readings, ${f1(g.length / s)} a second; pauses over 1 s: ${gaps.filter((x) => x > 1000).length}, longest ${f1(Math.max(...gaps) / 1000)} s`);
    console.log(`        fix ${f1((100 * fix.length) / g.length, 0)} % of the time; satellites ${q(g.map((x) => x.sats), 0.5)}; error the receiver claims ${f1(q(fix.map((x) => x.hacc), 0.5))} m, worst tenth ${f1(q(fix.map((x) => x.hacc), 0.9))} m; speed +-${f1(q(fix.map((x) => x.sacc), 0.5), 2)} m/s; fastest ${f1(Math.max(0, ...fix.map((x) => x.v)))} m/s`);
    console.log(`Sensor  ${f1(imu / s)} readings a second    Car ${f1(car / s)} answers a second${sky ? `\nLast    ${sky}` : ''}`);
  }
  const on = st.filter((a) => a.src), off = on.filter((a) => a.pos && a.gps).map((a) => metres(a.pos, a.gps)), mp = st.filter((a) => a.map);
  if (on.length) {
    const part = (f) => f1((100 * on.filter(f).length) / on.length, 0) + ' %';
    console.log(`App     ${on.length} s: sensor in use ${part((a) => a.fused)}, held still ${part((a) => a.still)}, sensor says parked ${part((a) => a.parked)}, mounting learned ${f1((on[on.length - 1].mount?.[0] ?? 0) * 100, 0)} %`);
    console.log(`Map     place shown vs raw GPS: ${f1(q(off, 0.5))} m, worst tenth ${f1(q(off, 0.9))} m; open ${mp.length} s, tiles missing in ${mp.filter((a) => a.map.wanted > 0).length} s, trail ${on[on.length - 1].trail?.[1]} parts`);
  }
  if (st.length) console.log(`Hold-ups  half of the seconds under ${f1(q(st.map((a) => a.lag), 0.5), 0)} ms, worst ${f1(Math.max(...st.map((a) => a.lag ?? 0)), 0)} ms, over 300 ms: ${st.filter((a) => a.lag > 300).map((a) => at(a.t)).slice(0, 8).join(', ') || 'never'}`);
  const list = show === 'events' ? ev.filter((e) => e.join(' ').includes(find)) : ev.filter((e) => /error|warn|tile/.test(e[1]) || (e[1] === 'board' && !/cfg/.test(e[2]))).slice(-15);
  if (list.length) console.log(show === 'events' ? 'What happened' : 'Problems and connections (newest 15; "events" shows all)'); for (const [t, k, x] of list) console.log(`  ${at(t)}  ${k}  ${x.slice(0, 300)}`);
}
