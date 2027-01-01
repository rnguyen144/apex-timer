// A stand-in for the GPS board: sends a simulated drive over WebSocket, in the firmware's own format.
//   node --no-warnings tools/fake-board.mjs [drag|lap|car] [port] [speed]
// car: with a motion sensor mounted askew. First some town driving, then drag runs. speed 8 = eight times as fast.
// With a camera board and a GoPro too, already paired; its live picture is on port + 1.
// Then set the board address in the app to ws://<this PC>:81/ .
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { SAMPLE, SAMPLE_SECS } from '../src/core/sample.ts';
import { SimObd } from '../src/core/simcar.ts';
import { mounting, simDrag, simImu, simLaps, simTown, toLine } from '../src/core/sim.ts';

const kind = process.argv[2] ?? 'drag', port = Number(process.argv[3] ?? 81);
const speed = Number(process.argv[4] ?? 1), askew = mounting(70, 12, -20);
let fast = true, aidOk = 0, fw = 'apex-1.5.0', obdFw = '', away = 0;
const obd = new SimObd(); obd.shy = !!process.env.SHY; obd.bmw = !!process.env.BMW; obd.deaf = process.env.BMW === 'deaf'; obd.long = Number(process.env.LONG ?? 0); obd.most = Number(process.env.MOST ?? 99);
if (process.env.GAPS) setInterval(() => { obd.mute = true; setTimeout(() => { obd.mute = false; }, 1200); }, 9000);
const clients = new Set();
const frame = (text) => {
  const p = Buffer.from(text), h = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 255]);
  return Buffer.concat([h, p]);
};
const all = (text) => clients.forEach((c) => c.write(frame(text)));
const header = () => `# cfg fw=${fw}-fake gps_hz=${fast ? 18 : 10} gnss=${fast ? 'gps_only' : 'gps_galileo'} gps=ok imu=${kind === 'car' ? 'lsm6dsv' : 'none'} id=FA4E\n`;

// ---- the camera board and a GoPro
const cam = { ack: 0, state: 'off', rec: 0, t0: 0, batt: 87, host: 1, want: 0, view: 'off', viewWant: false, err: '', kbps: 0 };
const camLine = () => all(`# cam fw=cam-1.0.0-fake ack=${cam.ack} state=${cam.state} rec=${cam.rec} busy=0 batt=${cam.state === 'ready' ? cam.batt : -1} left=${cam.state === 'ready' ? 7260 : 0} dur=${cam.rec ? Math.floor((Date.now() - cam.t0) / 1000) : 0} sd=0 hot=0 band=0 host=${cam.host} view=${cam.view} kbps=${cam.kbps} drop=0 miss=0 name="${cam.state === 'ready' ? 'HERO11 Black' : ''}" err="${cam.err}" video=ws://${host}:${port + 1}/\n`);
let host = 'localhost', recWant = null;
const camCmd = (l) => {
  const [n, c] = [parseInt(l), l.replace(/^\d+,/, '').trim()];
  if (process.env.CAMLOG) console.log('camera:', c);
  if (n !== cam.ack) {
    cam.ack = n;
    if (c === 'on') cam.want = Date.now(); else if (c === 'rec1' || c === 'rec0') { cam.want = Date.now(); recWant = c === 'rec1'; }
    else if (c === 'sleep' || c === 'off') { cam.want = 0; cam.rec = 0; cam.viewWant = false; } else if (c.startsWith('view')) { cam.viewWant = c === 'view1'; if (cam.viewWant) cam.want = Date.now(); } else if (c.startsWith('host')) cam.host = Number(c[4]);
  }
  camLine();
};
let camStep = 0;
setInterval(() => {
  const want = Date.now() - cam.want < 120000 || cam.rec;
  if (!want) { cam.state = 'off'; camStep = 0; } else if (cam.state !== 'ready') { camStep++; cam.state = camStep < 4 ? 'search' : camStep < 8 ? 'link' : 'ready'; }
  if (cam.state === 'ready' && recWant !== null) { cam.rec = recWant ? 1 : 0; cam.t0 = Date.now(); recWant = null; }
  const v = cam.state !== 'ready' || !cam.viewWant || !cam.host ? 'off' : cam.rec ? 'pause' : { off: 'wifi', wifi: 'join', join: 'start', start: 'play', play: 'play', pause: 'start' }[cam.view];
  if (v !== cam.view) { cam.view = v; camLine(); }
}, 400);
setInterval(camLine, 1000);
const viewers = new Set(), ts = Buffer.from(SAMPLE, 'base64'), packets = ts.length / 188; let vAt = 0, vT = Date.now();
setInterval(() => {
  const due = Math.min(400, Math.floor(((Date.now() - vT) / 1000 / SAMPLE_SECS) * packets)); if (!due) return; vT = Date.now(); if (cam.view !== 'play') return;
  for (let n = due; n > 0;) { const i = vAt % packets, k = Math.min(n, 21, packets - i), p = ts.subarray(i * 188, (i + k) * 188); viewers.forEach((c) => c.write(Buffer.concat([Buffer.from([0x82, 126, p.length >> 8, p.length & 255]), p]))); vAt += k; n -= k; }
}, 10);
const vsrv = createServer((_, r) => r.end('Apex fake camera'));
vsrv.on('upgrade', (q, s) => {
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  viewers.add(s); s.on('data', (b) => { if ((b[0] & 15) === 8) s.end(); }); s.on('close', () => viewers.delete(s)); s.on('error', () => viewers.delete(s));
});
vsrv.listen(port + 1);

// takes an update as the boards do; BADFW=1: the new one doesn't start and the old one comes back
obdFw = process.env.OBDFW ?? 'obd-1.3.0';
const srv = createServer((q, r) => {
  r.setHeader('Access-Control-Allow-Origin', '*');
  if (q.method !== 'POST') return r.end('Apex fake board');
  const parts = []; q.on('data', (d) => parts.push(d)); q.on('end', () => {
    const obdToo = q.url.startsWith('/obd'), v = (obdToo ? /obd-\d+\.\d+\.\d+/ : /apex-\d+\.\d+\.\d+/).exec(Buffer.concat(parts).toString('latin1'))?.[0];
    if (!v) { r.statusCode = 500; return r.end('Update failed: this file is not for this board. The old firmware is still in place.'); }
    r.end('Done. The board is restarting.');
    if (obdToo) { obdAway = Date.now() + 4000; if (!process.env.BADFW) obdFw = v; }
    else { away = Date.now() + 4000; if (!process.env.BADFW) fw = v; setTimeout(() => clients.forEach((c) => c.destroy()), 300); }
  });
});
let obdAway = 0;
srv.on('upgrade', (q, s) => {
  if (Date.now() < away) return s.destroy();
  host = (q.headers.host ?? 'localhost').replace(/:\d+$/, '');          // the address the phone knows this PC by
  const key = createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  clients.add(s); s.write(frame(header()));
  s.on('data', (b) => {                       // one-character commands, masked by the client
    const op = b[0] & 15, long = (b[1] & 127) === 126, n = long ? b.readUInt16BE(2) : b[1] & 127, at = long ? 4 : 2;
    if (op === 8) return s.end();
    if (op !== 1) return;
    const text = Buffer.from(b.subarray(at + 4, at + 4 + n)).map((c, i) => c ^ b[at + (i % 4)]).toString();
    if (text[0] === 'V') return camCmd(text.slice(1));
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
    while (k < imu.length && imu[k].t <= Math.min(now, (run[i]?.t ?? Infinity) + 0.05)) { const x = imu[k++]; all(`I,${Math.round(x.t * 1e6) % 4294967296},${x.a.map((q) => q.toFixed(3)).join()},${x.g.map((q) => q.toFixed(2)).join()}\n`); } if (i >= run.length) more(); if (run[i].t + (kind === 'car' ? 0.05 : 0) > now) break; const x = run[i++]; if (fast || i % 2) { const p = run[Math.max(0, i - 4)]; if (x.t > p.t) for (const l of obd.tick(x.t, x.v, (x.v - p.v) / (x.t - p.t))) if (Date.now() > obdAway) all((l.startsWith('# car') ? l.replace('fw=sim', `fw=${obdFw}`) + ` id=0BD1 ip=localhost:${port}/obd` : l) + '\n'); all(toLine(x, Date.now()).replace(/^G,\d+/, `G,${Math.round((x.t + (kind === 'car' ? 0.05 : 0)) * 1e6) % 4294967296}`) + '\n'); sent++; } }
}, 15);
setInterval(() => { all(`# stat gps_hz=${sent} loop_max_us=900\n# wifi clients=${clients.size} drop_kBps=0\n`); sent = 0; }, 1000);
srv.listen(port, () => {
  const ip = Object.values(networkInterfaces()).flat().filter((x) => x.family === 'IPv4' && !x.internal).map((x) => x.address);
  console.log(`Fake board (${kind}) at ${[...ip, 'localhost'].map((x) => `ws://${x}:${port}/`).join('  ')}`);
});
