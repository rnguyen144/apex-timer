// Where GPS samples come from: the board (WebSocket), the phone's own GPS, or a simulated drive.
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import type { Sample } from '../core/types';
import { GpsParser, LineSplitter, newStatus, parseImu, parseStatus, type Status } from '../core/stream';
import { simDrag, simLaps, toLine } from '../core/sim';
import type { V3 } from '../core/mount';
import { SimObd } from '../core/simcar';
import { hostFor, MapacheLink, statLines } from '../core/mapache';
import { log } from './log';
import { BOARD_URL, OLD_BOARD_URL } from './address';

export type SourceKind = 'board' | 'phone' | 'mapache' | 'demo-drag' | 'demo-lap';
export interface Source {
  kind: SourceKind; name: string;
  state: 'connecting' | 'open' | 'closed';
  error: string;
  status: Status;
  send(cmd: string): void;
  stop(): void;
}
type OnSample = (s: Sample, us?: number) => void;
type OnImu = (us: number, a: V3, g: V3) => void;
/** A line about the car or the GoPro: "O,...", "# car ..." or "# cam ...". */
type OnCar = (line: string) => void;

export class BoardSource implements Source {
  kind = 'board' as const; name = 'Apex GPS board'; state: Source['state'] = 'connecting'; error = ''; status = newStatus();
  private ws!: WebSocket;
  private stopped = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private lastMsg = 0;
  /** Every line as it came, for a raw recording. */
  onLine: ((l: string) => void) | null = null;
  /** Which lines go into the log. */
  wants: (l: string) => boolean = () => true;
  get corrected() { return this.parser.corrected; }
  private tries = 0;
  private parser = new GpsParser();
  constructor(private url: string, private onSample: OnSample, private onImu: OnImu, private onCar: OnCar, private onOpen: () => void) { this.open(); }

  private open() {
    this.state = 'connecting';
    const split = new LineSplitter();
    let ws: WebSocket;
    // with the standard address, a board on older firmware is found too: every other try goes to its address
    const at = this.url === BOARD_URL && this.tries % 2 ? OLD_BOARD_URL : this.url;
    try { ws = new WebSocket(at); } catch { this.state = 'closed'; this.error = 'That address is not valid'; return; }
    this.ws = ws;
    let ended = false;
    const end = (why: string, more = '') => {
      if (ended) return;
      ended = true;
      log.add('board', `${why} (${at}, was ${this.state})${more ? ` ${more}` : ''}`);
      clearTimeout(slow); clearInterval(quiet);
      try { ws.close(); } catch {}
      if (this.stopped) return;
      if (this.state !== 'open') this.tries++;            // a dropped connection is tried again where it was
      this.state = 'closed'; this.error = why;
      this.timers.push(setTimeout(() => { if (!this.stopped) this.open(); }, this.tries % 2 ? 300 : 2500));
    };
    const slow = setTimeout(() => end('No answer. Is the phone on the board\'s Wi-Fi?'), 5000);
    // the board sends a status line every second: silence means the link is dead, whatever the socket says
    const quiet = setInterval(() => { if (this.state === 'open' && Date.now() - this.lastMsg > 4000) end('Connection lost'); }, 1000);
    ws.onopen = () => { if (ended) return; clearTimeout(slow); this.state = 'open'; log.add('board', `connected ${at}`); this.error = ''; this.status.aid = null; this.lastMsg = Date.now(); this.onOpen(); };
    ws.onmessage = (e) => {
      if (ended || this.stopped || typeof e.data !== 'string') return;
      this.lastMsg = Date.now();
      split.feed(e.data, (l) => {
        this.onLine?.(l);
        if (this.wants(l)) log.line(l);
        if (l.startsWith('# car') || l.startsWith('# cam') || l.startsWith('O,')) this.onCar(l);
        else if (l.startsWith('#')) parseStatus(l, this.status);
        else if (l[0] === 'I') { const i = parseImu(l); if (i) this.onImu(i.us, i.a, i.g); }
        else { const s = this.parser.parse(l); if (s) this.onSample(s, this.parser.us); }
      });
    };
    ws.onerror = (e: any) => end('Could not connect. Is the phone on the board\'s Wi-Fi?', String(e?.message ?? '').slice(0, 160));
    ws.onclose = () => end('Disconnected');
  }
  send(cmd: string) { log.add('>', `${this.state === 'open' ? '' : 'not sent: '}${cmd.slice(0, 200)}`); if (this.state === 'open') this.ws.send(cmd); }
  stop() { this.stopped = true; this.timers.forEach(clearTimeout); try { this.ws?.close(); } catch {} }
}

/** About 1 fix a second: fine for the map and for trying things, too slow for valid times. */
export class PhoneSource implements Source {
  kind = 'phone' as const; name = 'Phone GPS'; state: Source['state'] = 'connecting'; error = ''; status = newStatus();
  private sub: Location.LocationSubscription | null = null;
  private stopped = false;
  constructor(onSample: OnSample) {
    let last = 0;
    (async () => {
      const p = await Location.requestForegroundPermissionsAsync();
      if (!p.granted) throw new Error('Location permission is off');
      const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 200, distanceInterval: 0 }, (x) => {
        const c = x.coords, t = x.timestamp / 1000;
        if (this.stopped || t <= last) return;
        last = t;
        log.add('P', JSON.stringify(x));
        onSample({ t, lat: c.latitude, lon: c.longitude, alt: c.altitude ?? 0, v: Math.max(0, c.speed ?? 0), hdg: c.heading && c.heading >= 0 ? c.heading : 0,
                   vd: NaN, hacc: c.accuracy ?? 99, sacc: 0.4, sats: 0, fix: (c.accuracy ?? 99) < 50 ? 3 : 0 });
      });
      if (this.stopped) sub.remove(); else { this.sub = sub; this.state = 'open'; }
    })().catch((e) => { this.state = 'closed'; this.error = String(e?.message ?? e); });
  }
  send() {}
  stop() { this.stopped = true; this.sub?.remove(); }
}

/** The OBD board on its older firmware: engine data from its own Wi-Fi, speed and place from the phone.
 *  Takes the stream when there is one, else asks the board's status page several times a second. */
export class MapacheSource implements Source {
  kind = 'mapache' as const; name = 'Mapache OBD board and phone GPS'; status = newStatus();
  private phone: PhoneSource; private board!: BoardSource; private host = ''; private stopped = false;
  private pageAt = 0; private why = ''; private looked = 0;
  private reads: number[] = [];
  /** rate(): how often to read the status page, times a second; 0 = as often as it answers. */
  constructor(onSample: OnSample, private onCar: OnCar, private rate: () => number) {
    this.phone = new PhoneSource(onSample);
    this.use('192.168.4.1');
    void this.pages();
  }
  private use(host: string) {
    this.board?.stop(); this.host = host;
    const link = new MapacheLink(), none = () => {};
    this.board = new BoardSource(`ws://${host}:81/`, none, none, none, none);
    this.board.wants = (l) => 'OS#'.includes(l[0]);         // not its motion sensors: hundreds of lines a second
    this.board.onLine = (l) => { const x = link.feed(l, Date.now()); if (x) this.onCar(x); };
  }
  /** How often the page was really read over the last seconds. */
  get hz() { const r = this.reads, n = r.length; return n > 2 && Date.now() - r[n - 1] < 3000 ? ((n - 1) * 1000) / (r[n - 1] - r[0]) : 0; }
  private async pages() {
    let link = new MapacheLink(), logged = 0;
    while (!this.stopped) {
      if (this.board.state === 'open') { await wait(1000); continue; }
      const t0 = Date.now(), r = await grab(`http://${this.host}/stats`, 3000), now = Date.now(), lines = r.text === undefined ? null : statLines(r.text, now);
      if (this.stopped) return;
      if (lines && (this.board.state as string) !== 'open') {
        if (now - this.pageAt > 5000) { link = new MapacheLink(); log.add('net', `reading http://${this.host}/stats`); }
        this.pageAt = now; this.reads = [...this.reads.filter((t) => now - t < 3000), now];
        if (now - logged > 1000) { logged = now; log.add('<', r.text!.slice(0, 600)); }
        for (const l of lines) { const x = link.feed(l, now); if (x) this.onCar(x); }
      } else if (!lines && now - this.looked > 15000) { await this.look(r); this.looked = Date.now(); }
      const hz = this.rate();
      await wait(lines ? Math.max(15, hz > 0 ? 1000 / hz - (Date.now() - t0) : 0) : 1500);
    }
  }
  /** Not reached: find out why, for the screen and the log. */
  private async look(stats: Grab) {
    const ip = await Network.getIpAddressAsync().catch((e) => String(e?.message ?? e)), net = await Network.getNetworkStateAsync().catch(() => null);
    const page = await grab(`http://${this.host}/`, 3000), ports: string[] = [];
    for (const p of [81, 5006]) ports.push(`${p}: ${await knock(`ws://${this.host}:${p}/`, 3000)}`);
    if (this.stopped) return;
    const say = (g: Grab) => `${g.ms} ms ${g.error ?? `${g.code} ${g.text?.slice(0, 160)}`}`;
    log.add('net', `phone ${ip} ${net?.type ?? ''} host ${this.host} | /stats ${say(stats)} | / ${say(page)} | ${ports.join(' | ')}`);
    const host = hostFor(ip), near = net?.type === Network.NetworkStateType.WIFI ? host : '';
    this.why = near === this.host ? 'The phone is on the board\'s Wi-Fi, but the board doesn\'t answer. Unplug it, plug it in again and rejoin.'
      : near ? `The phone has the address ${ip}, so the board may be at ${near}. Trying that.`
      : 'The phone has no address on the board\'s Wi-Fi. Join "Mapache" again, and turn off any VPN.';
    if (near && near !== this.host) this.use(near); else if (!near && this.host !== '192.168.4.1') this.use('192.168.4.1');
  }
  get state(): Source['state'] { return Date.now() - this.pageAt < 4000 ? 'open' : this.board.state; }
  get error() { return this.why || this.board.error || this.phone.error; }
  send() {}
  stop() { this.stopped = true; this.phone.stop(); this.board.stop(); }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Grab { ms: number; code?: number; text?: string; error?: string }
async function grab(url: string, ms: number): Promise<Grab> {
  const c = new AbortController(), t0 = Date.now(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, cache: 'no-store' }), text = await r.text(); return { ms: Date.now() - t0, code: r.status, text }; }
  catch (e: any) { return { ms: Date.now() - t0, error: String(e?.message ?? e).slice(0, 160) }; }
  finally { clearTimeout(t); }
}
/** What happens at a port: refused at once, silence, or something that listens. */
function knock(url: string, ms: number): Promise<string> {
  return new Promise((done) => {
    const t0 = Date.now(); let ws: WebSocket | null = null;
    const end = (s: string) => { clearTimeout(t); done(`${Date.now() - t0} ms ${s}`); try { ws?.close(); } catch {} }, t = setTimeout(() => end('silence'), ms);
    try { ws = new WebSocket(url); } catch (e: any) { end(String(e?.message ?? e)); return; }
    ws.onopen = () => end('open'); ws.onerror = (e: any) => end(String(e?.message ?? 'error').slice(0, 120)); ws.onclose = (e: any) => end(`closed ${e?.code ?? ''} ${e?.reason ?? ''}`);
  });
}

/** Simulated drives, sent through the same text format as the board. */
export class DemoSource implements Source {
  state: Source['state'] = 'open'; error = ''; status = { ...newStatus(), fw: 'demo', gpsHz: 18, measuredHz: 18, gnss: 'gps_only' };
  readonly name: string;
  private timer: ReturnType<typeof setInterval>;
  constructor(readonly kind: 'demo-drag' | 'demo-lap', onSample: OnSample, onCar: OnCar, speed = 1) {
    this.name = kind === 'demo-lap' ? 'Demo laps' : 'Demo drag strip';
    const parser = new GpsParser();
    let round = 0, next: Sample[] = [], i = 0, tEnd = 100000;
    const clock0 = Date.now(), base = tEnd;
    const more = () => {
      round++;
      next = kind === 'demo-lap'
        ? simLaps({ t0: tEnd, noisePos: 0.15, noiseV: 0.03, seed: round, pace: Array.from({ length: 30 }, (_, k) => [0.95, 0.985, 1, 0.97, 0.99][k % 5] + ((k * 7) % 9) * 0.0015) }).samples
        : simDrag({ t0: tEnd, noisePos: 0.2, noiseV: 0.03, seed: round, power: 150 + ((round * 17) % 35), vmax: 64, slope: -0.2, hold: 4 }).samples;
      i = 0; tEnd = next[next.length - 1].t + 1 / 18;
    };
    more();
    let v = 0, a = 0, tv = NaN;
    this.timer = setInterval(() => {
      const now = base + ((Date.now() - clock0) / 1000) * speed;
      for (let n = 0; n < 400; n++) {
        if (i >= next.length) more();
        if (next[i].t > now) break;
        const s = parser.parse(toLine(next[i++], Date.now()));
        if (!s) continue;
        if (s.t - tv > 0.15 || !(s.t >= tv)) { a = Number.isFinite(tv) ? (s.v - v) / (s.t - tv) : 0; v = s.v; tv = s.t; }
        onSample(s);
      }
      if (Number.isFinite(tv)) for (const l of this.obd.tick(now, v, a, (t) => Math.round(t * 1e6))) onCar(l);
    }, 50);
  }
  private obd = new SimObd();
  send(cmd: string) { if (cmd[0] === 'X') this.obd.command(cmd.slice(1).trim()); }
  stop() { clearInterval(this.timer); this.state = 'closed'; }
}
