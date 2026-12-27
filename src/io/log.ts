// A running log on the phone of what the board sent, what the app made of it, and what happened. pc.ts sends it to a PC.
import { AppState, Platform } from 'react-native';
import { ascii, logName, tooMuch } from '../core/logtext';
import { VERSION } from '../version';
import { appendLog, logList, removeLog } from './files';

const SEGMENT = 2e6, CAP = 150e6;       // bytes a file; bytes in all: some 5 hours with everything, then the oldest go
class Logbook {
  on = true;
  /** Also the motion sensor's lines, most of the volume. */
  imu = true;
  error = '';
  name = '';
  private t0 = 0; private size = 0; private buf: string[] = []; private lastMs = 0; private lag = 0;
  constructor() {
    setInterval(() => this.flush(), 2000);
    // how long the app was too busy to answer
    this.lastMs = Date.now();
    setInterval(() => { const t = Date.now(); this.lag = Math.max(this.lag, t - this.lastMs - 100); this.lastMs = t; }, 100);
    AppState.addEventListener('change', (s) => { this.add('app', s); this.lastMs = Date.now(); this.lag = 0; if (s !== 'active') this.flush(); });
    const G = globalThis as any, eu = G.ErrorUtils;
    if (eu?.setGlobalHandler) { const old = eu.getGlobalHandler?.(); eu.setGlobalHandler((e: any, fatal: boolean) => { this.add('error', `${fatal ? 'fatal ' : ''}${e?.message ?? e} ${String(e?.stack ?? '').slice(0, 1200)}`); this.flush(); old?.(e, fatal); }); }
    for (const k of ['error', 'warn'] as const) { const old = console[k]; console[k] = (...a: any[]) => { this.add('console.' + k, a.map((x) => String(x?.message ?? x)).join(' ').slice(0, 600)); old(...a); }; }
  }
  /** Longest hold-up since the last call, ms. */
  takeLag() { const l = this.lag; this.lag = 0; return l; }
  private begin() {
    const now = new Date();
    this.name = logName(now); this.t0 = now.getTime(); this.size = 0;
    this.buf = [`# apex-log 1 app=${VERSION} start=${this.t0} zone=${-now.getTimezoneOffset()} system=${Platform.OS} ${Platform.Version ?? ''}`];
  }
  add(kind: string, text = '') {
    if (!this.on) return;
    if (!this.name) this.begin();
    this.buf.push(`${Date.now() - this.t0} ${kind} ${text}`);
    if (this.buf.length > 20000) this.buf.splice(1, 10000);          // the disk doesn't take it
  }
  line(l: string) { if (this.imu || l[0] !== 'I') this.add('<', l); }
  flush() {
    if (!this.buf.length) return;
    const t = this.buf.map(ascii).join('\n') + '\n';
    try { appendLog(this.name, t); this.error = ''; } catch (e: any) { this.error = String(e?.message ?? e); return; }
    this.buf = []; this.size += t.length;
    if (this.size > SEGMENT) { this.name = ''; try { tooMuch(logList(), CAP).forEach(removeLog); } catch {} }
  }
  clear() { this.flush(); this.name = ''; this.buf = []; logList().forEach((f) => removeLog(f.name)); }
}
const g = globalThis as any;
export const log: Logbook = (g.__apexLog ??= new Logbook());
