// The page that plays the live picture. It runs in a web view, because that has the phone's video decoder: the picture arrives as
// H.264 in an MPEG transport stream, is taken apart here, decoded with WebCodecs and drawn at once, without the seconds of
// buffering a normal video player adds.

/** Transport stream -> pictures. onUnit({ key, pts (us), nals }) for every whole one; after a loss it waits for the next key picture. */
export const DEMUX_JS = String.raw`
function Demux(onUnit) {
  var pmt = -1, vid = -1, cc = -1, parts = [], size = 0, broken = true, self = this;
  this.lost = 0; this.units = 0; this.skipped = 0;
  function finish() {
    if (!size) return;
    var b = new Uint8Array(size), at = 0; parts.forEach(function (p) { b.set(p, at); at += p.length; }); parts = []; size = 0;
    if (b.length < 14 || b[0] || b[1] || b[2] !== 1) return;
    var pts = b[7] & 128 ? ((b[9] & 14) * 536870912 + (b[10] << 22) + ((b[11] & 254) << 14) + (b[12] << 7) + (b[13] >> 1)) / 0.09 : NaN;
    var nals = [], i = 9 + b[8], from = -1, n = b.length;
    for (; i + 2 < n; i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1) { if (from >= 0) nals.push(b.subarray(from, i)); from = i + 3; i += 2; }
    if (from >= 0) nals.push(b.subarray(from, n));
    nals = nals.map(function (x) { var e = x.length; while (e && !x[e - 1]) e--; return x.subarray(0, e); }).filter(function (x) { return x.length; });
    if (!nals.some(function (x) { var t = x[0] & 31; return t === 1 || t === 5; })) return;
    var key = nals.some(function (x) { return (x[0] & 31) === 5; });
    if (broken && !key) { self.skipped++; return; }
    broken = false; self.units++;
    onUnit({ key: key, pts: pts, nals: nals });
  }
  function table(p) { if (!(p[1] & 64)) return null; var at = 4; if (p[3] & 32) at += 1 + p[4]; at += 1 + p[at]; return at < 176 ? p.subarray(at) : null; }
  function end(s) { return Math.min(s.length, 3 + ((s[1] & 15) << 8 | s[2]) - 4); }
  this.wait = function () { broken = true; parts = []; size = 0; };
  this.reset = function () { cc = -1; self.wait(); };
  this.flush = finish;
  this.feed = function (b) {
    for (var o = 0; o + 188 <= b.length; o += 188) {
      if (b[o] !== 71) { while (o < b.length && b[o] !== 71) o++; o -= 188; continue; }
      var p = b.subarray(o, o + 188), pid = (p[1] & 31) << 8 | p[2], s, i, e;
      if (pid === 0) { s = table(p); if (s && s[0] === 0) for (i = 8, e = end(s); i + 4 <= e; i += 4) if (s[i] | s[i + 1]) { pmt = (s[i + 2] & 31) << 8 | s[i + 3]; break; } continue; }
      if (pid === pmt) { s = table(p); if (s && s[0] === 2) for (i = 12 + ((s[10] & 15) << 8 | s[11]), e = end(s); i + 5 <= e; i += 5 + ((s[i + 3] & 15) << 8 | s[i + 4])) if (s[i] === 27) { vid = (s[i + 1] & 31) << 8 | s[i + 2]; break; } continue; }
      if (pid !== vid || !(p[3] & 16)) continue;
      var c = p[3] & 15;
      if (cc >= 0 && c === cc) continue;
      if (cc >= 0 && c !== ((cc + 1) & 15)) { self.lost++; self.wait(); }
      cc = c;
      var at = p[3] & 32 ? 5 + p[4] : 4;
      if (p[1] & 64) finish(); else if (!size) continue;
      if (at < 188) { parts.push(p.slice(at)); size += 188 - at; }
      // a picture that says how long it is needn't wait for the next one to begin
      if (parts.length && parts[0].length > 6) { var len = parts[0][4] << 8 | parts[0][5]; if (len && size >= len + 6) finish(); }
    }
  };
}
/** What the decoder needs to know first, from the picture's own parameter sets. */
function avcC(sps, pps) {
  var d = new Uint8Array(11 + sps.length + pps.length); d.set([1, sps[1], sps[2], sps[3], 255, 225, sps.length >> 8, sps.length & 255]); d.set(sps, 8); d.set([1, pps.length >> 8, pps.length & 255], 8 + sps.length); d.set(pps, 11 + sps.length); return d;
}
/** Each piece with its length in front; the parameter sets go separately. */
function sized(nals) {
  nals = nals.filter(function (x) { var t = x[0] & 31; return t === 1 || t === 5 || t === 6; });
  var n = 0; nals.forEach(function (x) { n += 4 + x.length; });
  var b = new Uint8Array(n), at = 0; nals.forEach(function (x) { b.set([x.length >>> 24, x.length >> 16 & 255, x.length >> 8 & 255, x.length & 255], at); b.set(x, at + 4); at += 4 + x.length; }); return b;
}
`;

const PLAY_JS = String.raw`
var cv = document.getElementById('c'), cx = cv.getContext('2d'), dec = null, conf = '', sps = null, pps = null, frame = null, ws = null, timers = [], started = {}, st = { out: 0, bytes: 0, late: 0, ms: 0, worst: 0, size: '', err: '' }, lastOut = 0, seq = 0;
function tell(m) { m = JSON.stringify(m); if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(m); else if (window.parent !== window) window.parent.postMessage(m, '*'); }
function fail(e) { st.err = String(e && e.message || e); try { if (dec && dec.state !== 'closed') dec.close(); } catch (x) {} dec = null; conf = ''; started = {}; dm.wait(); }
function draw() { if (frame) { if (cv.width !== frame.displayWidth || cv.height !== frame.displayHeight) { cv.width = frame.displayWidth; cv.height = frame.displayHeight; } cx.drawImage(frame, 0, 0); frame.close(); frame = null; } requestAnimationFrame(draw); }
function onFrame(f) { var now = performance.now(), t = started[f.timestamp]; delete started[f.timestamp]; if (t) st.ms += now - t; if (lastOut && now - lastOut > st.worst) st.worst = now - lastOut; lastOut = now; st.out++; st.size = f.displayWidth + 'x' + f.displayHeight; if (frame) frame.close(); frame = f; }
var dm = new Demux(function (u) {
  try {
    u.nals.forEach(function (x) { var t = x[0] & 31; if (t === 7) sps = x; else if (t === 8) pps = x; });
    if (!sps || !pps) { dm.wait(); return; }
    if (u.key) {
      var c = sps.join() + '/' + pps.join();
      if (!dec || c !== conf) {
        if (dec && dec.state !== 'closed') dec.close();
        dec = new VideoDecoder({ output: onFrame, error: fail }); conf = c; started = {};
        dec.configure({ codec: 'avc1.' + [sps[1], sps[2], sps[3]].map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''), description: avcC(sps, pps), optimizeForLatency: true });
      }
    }
    if (!dec) { dm.wait(); return; }
    if (dec.decodeQueueSize > 12 && !u.key) { st.late++; dm.wait(); return; }          // too slow: go on at the next key picture, rather than falling behind
    var ts = ++seq * 1000; started[ts] = performance.now();
    dec.decode(new EncodedVideoChunk({ type: u.key ? 'key' : 'delta', timestamp: ts, data: sized(u.nals) }));
  } catch (e) { fail(e); }
});
function bytesOf(s) { s = atob(s); var b = new Uint8Array(s.length); for (var i = 0; i < b.length; i++) b[i] = s.charCodeAt(i); return b; }
function take(b) { st.bytes += b.length; dm.feed(b); }
window.feed = function (s) { take(bytesOf(s)); };
window.halt = function () { timers.forEach(clearInterval); timers = []; if (ws) { ws.onclose = null; ws.close(); ws = null; } dm.reset(); };
window.play = function (url) {
  window.halt();
  (function open() {
    var s = ws = new WebSocket(url), was = false; s.binaryType = 'arraybuffer';
    s.onopen = function () { was = true; dm.reset(); tell({ link: 'open' }); };
    s.onmessage = function (e) { if (typeof e.data !== 'string') take(new Uint8Array(e.data)); };
    s.onclose = function () { if (ws !== s) return; tell({ link: was ? 'closed' : 'failed' }); setTimeout(function () { if (ws === s) open(); }, 1500); };
  })();
};
/** Play a clip round and round at its own speed. */
window.loop = function (s, secs) {
  window.halt(); var b = bytesOf(s), t0 = performance.now(), sent = 0, n = Math.floor(b.length / 188);
  timers.push(setInterval(function () { var due = Math.floor((performance.now() - t0) / 1000 / secs * n); while (sent < due) { var i = sent % n; if (!i) { dm.flush(); dm.reset(); } var k = Math.min(due - sent, n - i, 21); take(b.subarray(i * 188, (i + k) * 188)); sent += k; } }, 10));
};
setInterval(function () { tell({ fps: st.out, kbps: Math.round(st.bytes * 8 / 1000), lost: dm.lost, skipped: dm.skipped + st.late, ms: st.out ? Math.round(st.ms / st.out) : 0, worst: Math.round(st.worst), size: st.size, err: st.err }); st.out = st.bytes = st.ms = st.worst = 0; }, 1000);
draw();
tell({ hello: 1, secure: !!window.isSecureContext, decoder: typeof VideoDecoder !== 'undefined' });
`;
export interface PlayerInfo { fps: number; kbps: number; lost: number; skipped: number; ms: number; worst: number; size: string; err: string }
export type PlayerMsg = Partial<PlayerInfo> & { hello?: 1; secure?: boolean; decoder?: boolean; link?: 'open' | 'closed' | 'failed' };
export const PLAYER_PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}canvas{width:100%;height:100%;object-fit:contain;display:block}</style></head><body><canvas id="c" width="1280" height="720"></canvas><script>${DEMUX_JS}${PLAY_JS}</script></body></html>`;

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64(b: Uint8Array): string {
  const out: string[] = [];
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const x = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += A[x >> 18] + A[(x >> 12) & 63] + (i + 1 < b.length ? A[(x >> 6) & 63] : '=') + (i + 2 < b.length ? A[x & 63] : '=');
    if (s.length > 2000) { out.push(s); s = ''; }
  }
  out.push(s);
  return out.join('');
}
