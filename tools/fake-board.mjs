// A stand-in for the GPS board: sends a simulated drive over WebSocket, in the firmware's own format.
//   node --no-warnings tools/fake-board.mjs [drag|lap|car] [port] [speed]
// car: with a motion sensor mounted askew. First some town driving, then drag runs. speed 8 = eight times as fast.
// Then set the board address in the app to ws://<this PC>:81/ .
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { SimObd } from '../src/core/simcar.ts';
import { mounting, simDrag, simImu, simLaps, simTown, toLine } from '../src/core/sim.ts';

const kind = process.argv[2] ?? 'drag', port = Number(process.argv[3] ?? 81);
const speed = Number(process.argv[4] ?? 1), askew = mounting(70, 12, -20);
let fast = true, aidOk = 0;
const obd = new SimObd();
const clients = new Set();
const frame = (text) => {
  const p = Buffer.from(text), h = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 255]);
  return Buffer.concat([h, p]);
};
const all = (text) => clients.forEach((c) => c.write(frame(text)));
const header = () => `# cfg fw=apex-1.4.0-fake gps_hz=${fast ? 18 : 10} gnss=${fast ? 'gps_only' : 'gps_galileo'} gps=ok imu=${kind === 'car' ? 'lsm6dsv' : 'none'}\n`;

const srv = createServer((_, r) => r.end('Apex fake board'));
srv.on('upgrade', (q, s) => {
  const key = createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  clients.add(s); s.write(frame(header()));
  s.on('data', (b) => {                       // one-character commands, masked by the client
    const op = b[0] & 15, long = (b[1] & 127) === 126, n = long ? b.readUInt16BE(2) : b[1] & 127, at = long ? 4 : 2;
    if (op === 8) return s.end();
    if (op !== 1) return;
    const text = Buffer.from(b.subarray(at + 4, at + 4 + n)).map((c, i) => c ^ b[at + (i % 4)]).toString();
    if (text[0] === 'X') return obd.command(text.slice(1).trim());           // to the OBD board
    if ((b[at + 4] ^ b[at]) === 85) { aidOk++; return all(`# aid ok=${aidOk} bad=0\n`); }       // U...: satellite data
    for (let i = 0; i < n; i++) { const c = String.fromCharCode(b[at + 4 + i] ^ b[at + (i % 4)]); if (c === 'F' || c === 'N') fast = c === 'F'; if ('hFN'.includes(c)) all(header()); }
  });
  s.on('close', () => clients.delete(s)); s.on('error', () => clients.delete(s));
});

let run = [], imu = [], k = 0, i = 0, tEnd = 200000, seed = 0;
const more = () => {
  seed++; i = 0;
  const o = { t0: tEnd, noisePos: 0.2, noiseV: 0.03, seed };
  if (kind === 'car') {
    const o2 = { ...o, noiseV: 0.04 }, d = seed === 1 ? simTown(150, { ...o2, hz: 18 }) : simDrag({ ...o2, power: 150 + ((seed * 17) % 35), vmax: 50 });
    run = d.samples; tEnd = run[run.length - 1].t + 1 / 18; k = 0;
    imu = simImu(d.v ?? d.vAt, d.h ?? (() => 0), run[0].t, tEnd, { R: askew, seed });
    return;
  }
  run = (kind === 'lap' ? simLaps({ ...o, pace: Array.from({ length: 30 }, (_, k) => 0.95 + ((k * 3) % 5) * 0.012) }) : simDrag({ ...o, power: 150 + ((seed * 17) % 35), vmax: 64 })).samples;
  tEnd = run[run.length - 1].t + 1 / 18;
};
more();
const t0 = Date.now(), base = 200000;
let sent = 0;
setInterval(() => {
  const now = base + ((Date.now() - t0) / 1000) * speed;
  for (;;) {
    // the sensor is sent at once, a GPS reading 50 ms after its moment
    while (k < imu.length && imu[k].t <= Math.min(now, (run[i]?.t ?? Infinity) + 0.05)) { const x = imu[k++]; all(`I,${Math.round(x.t * 1e6) % 4294967296},${x.a.map((q) => q.toFixed(3)).join()},${x.g.map((q) => q.toFixed(2)).join()}\n`); } if (i >= run.length) more(); if (run[i].t + (kind === 'car' ? 0.05 : 0) > now) break; const x = run[i++]; if (fast || i % 2) { const p = run[Math.max(0, i - 4)]; if (x.t > p.t) for (const l of obd.tick(x.t, x.v, (x.v - p.v) / (x.t - p.t))) all(l + '\n'); all(toLine(x, Date.now()).replace(/^G,\d+/, `G,${Math.round((x.t + (kind === 'car' ? 0.05 : 0)) * 1e6) % 4294967296}`) + '\n'); sent++; } }
}, 15);
setInterval(() => { all(`# stat gps_hz=${sent} loop_max_us=900\n# wifi clients=${clients.size} drop_kBps=0\n`); sent = 0; }, 1000);
srv.listen(port, () => {
  const ip = Object.values(networkInterfaces()).flat().filter((x) => x.family === 'IPv4' && !x.internal).map((x) => x.address);
  console.log(`Fake board (${kind}) at ${[...ip, 'localhost'].map((x) => `ws://${x}:${port}/`).join('  ')}`);
});
