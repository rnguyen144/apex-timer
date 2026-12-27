// Takes the log, recordings and settings from the app and keeps them in C:\Ryan\apex-logs (beside this project, in no repo:
// they show where you were). Start it with logs.cmd. In the app: Setup > Log to a PC.
//   node tools/log-server.mjs [port] [folder]
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.argv[2] ?? 8765), dir = path.resolve(process.argv[3] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../apex-logs'));
const logs = path.join(dir, 'logs'), data = path.join(dir, 'data'), idFile = path.join(dir, 'id.txt');
fs.mkdirSync(logs, { recursive: true }); fs.mkdirSync(data, { recursive: true });
if (!fs.existsSync(idFile)) fs.writeFileSync(idFile, randomUUID());
const id = fs.readFileSync(idFile, 'utf8').trim(), LOG = /^log_\d{8}_\d{6}\.txt$/, FILE = /^[\w-]{1,80}\.json$/, MAX = 100e6;
const sizes = (d, re) => Object.fromEntries(fs.readdirSync(d).filter((f) => re.test(f)).map((f) => [f, fs.statSync(path.join(d, f)).size]));
const home = (a = '') => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(a) || a === '::1' || /^fe80:/i.test(a);
const body = (q) => new Promise((ok, no) => { const p = []; let n = 0; q.on('data', (b) => { n += b.length; if (n > MAX) { no(new Error('too large')); q.destroy(); } else p.push(b); }); q.on('end', () => ok(Buffer.concat(p))); q.on('error', no); });
let told = 0;
const srv = createServer(async (q, r) => {
  const say = (code, o) => { r.writeHead(code, { 'content-type': 'application/json', ...(process.env.APEX_LOG_CORS ? { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } : {}) }); r.end(JSON.stringify(o)); };
  try {
    if (!home(q.socket.remoteAddress)) return say(403, {});
    const u = new URL(q.url, 'http://x'), name = u.searchParams.get('name') ?? '';
    if (q.method === 'GET' && u.pathname === '/apex') return say(200, { apex: 1, id, name: os.hostname() });
    if (q.method === 'GET' && u.pathname === '/have') return say(200, { id, logs: sizes(logs, LOG), files: sizes(data, FILE) });
    if (q.method === 'POST' && u.pathname === '/log' && LOG.test(name)) {
      const b = await body(q), f = path.join(logs, name), have = fs.existsSync(f) ? fs.statSync(f).size : 0;
      if (Number(u.searchParams.get('from')) !== have) return say(200, { size: have });         // sent twice, or a piece is missing: the app goes on from here
      fs.appendFileSync(f, b);
      if (Date.now() - told > 10000) { told = Date.now(); console.log(`${new Date().toLocaleTimeString()}  ${name}  ${((have + b.length) / 1e6).toFixed(2)} MB`); }
      return say(200, { size: have + b.length });
    }
    if (q.method === 'POST' && u.pathname === '/file' && FILE.test(name)) {
      const b = await body(q), f = path.join(data, name);
      fs.writeFileSync(f + '.tmp', b); fs.renameSync(f + '.tmp', f);
      console.log(`${new Date().toLocaleTimeString()}  ${name}  ${(b.length / 1e3).toFixed(0)} kB`);
      return say(200, { size: b.length });
    }
    say(q.method === 'OPTIONS' ? 200 : 404, {});
  } catch (e) { try { say(500, { error: String(e.message) }); } catch {} }
});
srv.on('error', (e) => { console.log(e.code === 'EADDRINUSE' ? 'The receiver is running already.' : e.message); process.exit(1); });
srv.listen(port, '0.0.0.0', () => {
  const ip = Object.entries(os.networkInterfaces()).filter(([n]) => !/vmware|vethernet|virtual/i.test(n)).flatMap(([, x]) => x).filter((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.')).map((x) => `${x.address}:${port}`);
  console.log(`Apex log receiver. In the app: Setup > Log to a PC > Find my PC, or type ${ip.join(' or ')}\nFiles go to ${dir}\nKeep this window open.`);
});
