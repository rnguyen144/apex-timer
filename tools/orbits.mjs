// Satellite data from the internet for the board on this PC's USB: a quick start for the GPS.
//   node --no-warnings tools/orbits.mjs COM3              (the board plugged in, no serial monitor open)
//   node --no-warnings tools/orbits.mjs --print           (only the messages, one a line)
import { closeSync, openSync, writeSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { orbitUrls, plenty, RinexReader, timeMsg, usable } from '../src/core/orbits.ts';

const to = process.argv[2] ?? 'COM3', now = Date.now() / 1000, log = (...a) => console.error(...a);
let all = [];
for (const u of orbitUrls(Date.now())) {
  const r = await fetch(u);
  if (!r.ok) { log(r.status, u.split('/').pop()); continue; }
  const rd = new RinexReader(now);
  for (const o of all) rd.found.set(o.sys + o.sv, o);
  rd.feed(gunzipSync(Buffer.from(await r.arrayBuffer())).toString('latin1'));
  all = rd.end();
  log(u.split('/').pop(), 'GPS', all.filter((o) => o.sys === 'G').length, 'Galileo', all.filter((o) => o.sys === 'E').length);
  if (plenty(all)) break;
}
const lines = usable(all, now).map((o) => `U${o.hex}\n`);
if (to === '--print') process.stdout.write(lines.join(''));
else {
  const f = openSync(`\\\\.\\${to}`, 'r+');
  writeSync(f, `U${timeMsg(Date.now())}\n`);
  for (const l of lines) { writeSync(f, l); await new Promise((r) => setTimeout(r, 60)); }
  closeSync(f);
  log(`${lines.length} satellites sent to ${to}`);
}
