// Takes the log, recordings and settings from the app and keeps them in C:\Ryan\apex-logs (beside this project, in no repo:
// they show where you were). Start it with logs.cmd. In the app: Setup > Log to a PC.
//   node tools/log-server.mjs [port] [folder] [outside]
// outside: also takes it over the internet, through a Cloudflare tunnel to a second port that only answers to the key in the link.
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outside = process.argv.includes('outside'), args = process.argv.slice(2).filter((x) => x !== 'outside'), port = Number(args[0] ?? 8765), dir = path.resolve(args[1] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../apex-logs'));
const logs = path.join(dir, 'logs'), data = path.join(dir, 'data'), idFile = path.join(dir, 'id.txt');
fs.mkdirSync(logs, { recursive: true }); fs.mkdirSync(data, { recursive: true });
if (!fs.existsSync(idFile)) fs.writeFileSync(idFile, randomUUID());
const id = fs.readFileSync(idFile, 'utf8').trim(), LOG = /^log_\d{8}_\d{6}\.txt$/, FILE = /^[\w-]{1,80}\.json$/, MAX = 100e6, FULL = 20e9;
const keyFile = path.join(dir, 'key.txt');
if (outside && !fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(24).toString('hex'));
const key = outside ? Buffer.from(fs.readFileSync(keyFile, 'utf8').trim()) : null;
const right = (k) => { const b = Buffer.from(String(k ?? '')); return b.length === key.length && timingSafeEqual(b, key); };
const sizes = (d, re) => Object.fromEntries(fs.readdirSync(d).filter((f) => re.test(f)).map((f) => [f, fs.statSync(path.join(d, f)).size]));
const home = (a = '') => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(a) || a === '::1' || /^fe80:/i.test(a);
const body = (q) => new Promise((ok, no) => { const p = []; let n = 0; q.on('data', (b) => { n += b.length; if (n > MAX) { no(new Error('too large')); q.destroy(); } else p.push(b); }); q.on('end', () => ok(Buffer.concat(p))); q.on('error', no); });
let told = 0;
const answer = (far) => async (q, r) => {
  const say = (code, o) => { r.writeHead(code, { 'content-type': 'application/json', ...(process.env.APEX_LOG_CORS ? { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } : {}) }); r.end(JSON.stringify(o)); };
  try {
    if (far ? !right(q.headers['x-apex-key']) : !home(q.socket.remoteAddress)) { r.setHeader('connection', 'close'); return say(403, {}); }          // before anything is read
    if (q.method === 'POST' && [logs, data].flatMap((d) => Object.values(sizes(d, /./))).reduce((a, b) => a + b, 0) > FULL) return say(507, {});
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
};
const srv = createServer(answer(false));
srv.on('error', (e) => { console.log(e.code === 'EADDRINUSE' ? 'The receiver is running already.' : e.message); process.exit(1); });
srv.listen(port, '0.0.0.0', () => {
  const ip = Object.entries(os.networkInterfaces()).filter(([n]) => !/vmware|vethernet|virtual/i.test(n)).flatMap(([, x]) => x).filter((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.')).map((x) => `${x.address}:${port}`);
  console.log(`Apex log receiver. In the app: Setup > Log to a PC > Find my PC, or type ${ip.join(' or ')}\nFiles go to ${dir}\nKeep this window open.`);
});

if (outside) {
  const link = path.join(dir, 'link.txt'), far = createServer(answer(true));
  fs.rmSync(link, { force: true });
  far.listen(port + 1, '127.0.0.1', () => {
    const exe = fileURLToPath(new URL('../../tools/cloudflared/cloudflared.exe', import.meta.url));
    let c, seen = '';
    const open = () => {
      seen = '';
      c = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port + 1}`], { windowsHide: true });
      c.stderr.on('data', (d) => { const m = !seen && /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(d)); if (m) { seen = m[0]; fs.writeFileSync(link, `${seen}/#${key}`); console.log(`\nFrom anywhere, paste this link in the app (it holds the key, so keep it to yourself):\n${seen}/#${key}\n`); } });
      c.on('error', (e) => console.log('No link for outside:', e.message));
      c.on('exit', () => { console.log('The link for outside ended. Opening a new one.'); setTimeout(open, 10000); });
    };
    open();
    process.on('exit', () => c?.kill());
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));
  });
}
