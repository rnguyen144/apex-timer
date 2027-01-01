// Live values from the car: the newest of each, and a history that recordings take their part from.
import { singles, bytes, decode, type Def, type Poll, positive } from './obd.ts';
import { interp } from './trace.ts';

/** A value over time as kept in a recording. t is GPS time, s; v is in `unit`; NaN = nothing came for a while. */
export interface Channel { label: string; unit: string; digits: number; group?: string; t: number[]; v: number[] }
export type Channels = Record<string, Channel>;

export interface CarStatus { /** Tells boards of a kind apart, and where it takes an update; from firmware 1.3 on. */ id: string; ip: string; fw: string; /** nolink: board not heard; wait: no traffic on the car's bus; search: asking; ok: answers come in. */ state: 'nolink' | 'wait' | 'search' | 'ok'; bus: string; rate: number; cfg: string; at: number; errors: number; /** Longest question the board can ask one of BMW's computers, bytes. */ long: number }
const GAP = 6;             // s without a value: a hole in the line, not a straight stretch

interface Hist { def: Def; t: number[]; v: number[] }

export class CarData {
  status: CarStatus = { id: '', ip: '', fw: '', state: 'nolink', bus: '', rate: 0, cfg: '', at: 0, errors: 0, long: 6 };
  readonly now = new Map<string, { def: Def; v: number; at: number }>();
  readonly max = new Map<string, { hi: number; lo: number }>();
  /** Requests of the list that the car doesn't answer. */
  readonly dead = new Set<string>();
  /** Single questions that were answered, and when each computer last answered one of the maker's questions (ms). */
  readonly good = new Set<string>();
  /** How many bytes each single question brings. */
  readonly len = new Map<string, number>();
  /** Requests that fail right now: refused, or how many times there was no answer, and when last (ms). */
  readonly misses = new Map<string, { refused: boolean; n: number; at: number }>();
  /** Values that came in during the last second; the same one under two names counts once. */
  perSec = 0; private count = 0; private countFrom = 0; private twice = new Set<string>();
  readonly heard = new Map<string, number>();
  /** Raw answers to single questions, by tx/request. */
  onAnswer: ((tx: string, req: string, b: number[] | null, took: number) => void) | null = null;
  private hist = new Map<string, Hist>();
  private keepFrom = Infinity;
  private defs: Def[] = [];
  private byReq = new Map<string, Def[]>();

  setDefs(defs: Def[], polls: Poll[]) {
    this.defs = defs; this.byReq.clear();
    for (const p of polls) this.byReq.set(`${p.tx}/${p.req}`, p.tx === '0' && p.req.startsWith('01') ? defs.filter((d) => d.len) : defs.filter((d) => d.tx === p.tx && singles(p.req).includes(d.req)));
    for (const id of [...this.now.keys()]) if (!defs.some((d) => d.id === id)) this.now.delete(id);
    this.dead.clear(); this.misses.clear();
    this.twice = new Set(defs.filter((d) => !d.id.includes('.') && defs.some((x) => x.tx === d.tx && x.req === d.req && x.id.includes('.'))).map((d) => d.id));
  }
  get list() { return this.defs; }
  /** Values are coming in. */
  get on() { return this.status.state === 'ok' && Date.now() - this.status.at < 4000; }
  get linked() { return Date.now() - this.status.at < 4000; }

  /** "O,t_us,tx,request,answer", from OBD firmware 1.2 on with how long it took, in tenths of a millisecond. time(): GPS time of a board clock reading, NaN while unknown. */
  line(l: string, time: (us: number) => number): boolean {
    const p = l.split(',');
    if (p[0] !== 'O' || p.length < 5) return false;
    const [, us, tx, req, hex, took] = p, b = bytes(hex.trim()), key = `${tx}/${req}`;
    if (!b) return false;
    const good = positive(req, b);
    this.onAnswer?.(tx, req, b.length ? b : null, took ? Number(took) / 10 : NaN);
    const defs = this.byReq.get(key);
    if (!defs) return true;
    if (!good) {
      const busy = b[2] === 0x21 || b[2] === 0x22;
      this.dead.add(key); this.misses.set(key, { refused: b.length > 2 && !busy, n: (this.misses.get(key)?.n ?? 0) + 1, at: Date.now() });
      return true;
    }
    const parts = singles(req);
    // the answer to another question, too late: nothing learned from it
    if (b[0] === 0x62 && b.length > 2 && !parts.some((q) => b[1] === parseInt(q.slice(2, 4), 16) && b[2] === parseInt(q.slice(4, 6), 16))) return true;
    this.misses.delete(key);
    if (parts.length === 1) this.len.set(key, b.length - req.length / 2);
    this.dead.delete(key); for (const q of parts) { this.dead.delete(`${tx}/${q}`); this.good.add(`${tx}/${q}`); }
    const t = time(Number(us)), at = Date.now();
    if (tx !== '0') this.heard.set(tx, at);
    for (const { def, v } of decode(req, b, defs, (q) => this.len.get(`${tx}/${q}`))) { this.put(def, v, t, at); if (!this.twice.has(def.id)) this.count++; }
    if (at - this.countFrom >= 1000) { this.perSec = at - this.countFrom < 4000 ? Math.round((this.count * 1000) / (at - this.countFrom)) : 0; this.count = 0; this.countFrom = at; }
    return true;
  }
  put(def: Def, v: number, t: number, at = Date.now()) {
    this.now.set(def.id, { def, v, at });
    const m = this.max.get(def.id);
    if (m) { m.hi = Math.max(m.hi, v); m.lo = Math.min(m.lo, v); } else this.max.set(def.id, { hi: v, lo: v });
    if (!Number.isFinite(t)) return;
    let h = this.hist.get(def.id);
    if (!h || h.def.unit !== def.unit) this.hist.set(def.id, (h = { def, t: [], v: [] }));
    const n = h.t.length;
    if (n && t <= h.t[n - 1]) { if (h.t[n - 1] - t < 5) return; h.t = []; h.v = []; }          // the clock started again
    if (n && t - h.t[n - 1] > GAP) { h.t.push(h.t[n - 1] + 0.01); h.v.push(NaN); }
    h.t.push(t); h.v.push(v);
    // cut off the old part now and then, not every time
    const from = Math.min(this.keepFrom, t - 240);
    if (h.t.length > 1500 && h.t[Math.floor(h.t.length / 3)] < from) { const i = h.t.findIndex((x) => x >= from); h.t = h.t.slice(i); h.v = h.v.slice(i); }
  }
  /** Don't forget anything after this moment: a recording is running. Infinity = keep only the last minutes. */
  keep(from: number) { this.keepFrom = from; }
  /** The newest value, NaN when it is missing or old. */
  get(id: string): number { const x = this.now.get(id); return x && Date.now() - x.at < 5000 ? x.v : NaN; }
  tail(id: string, secs: number): { t: number[]; v: number[] } {
    const h = this.hist.get(id);
    if (!h || !h.t.length) return { t: [], v: [] };
    const from = h.t[h.t.length - 1] - secs; let i = h.t.length - 1;
    while (i > 0 && h.t[i - 1] >= from) i--;
    return { t: h.t.slice(i), v: h.v.slice(i) };
  }
  resetPeaks() { this.max.clear(); }
  clear() { this.now.clear(); this.max.clear(); this.hist.clear(); this.dead.clear(); this.good.clear(); this.heard.clear(); this.keepFrom = Infinity; this.len.clear(); this.misses.clear(); this.perSec = this.count = 0; this.status = { id: '', ip: '', fw: '', state: 'nolink', bus: '', rate: 0, cfg: '', at: 0, errors: 0, long: 6 }; }

  /** The part between two moments, for a recording. Points that say nothing new are left out. */
  slice(t0: number, t1: number, minStep = 0): Channels | undefined {
    const out: Channels = {};
    for (const [id, h] of this.hist) {
      const t: number[] = [], v: number[] = [], k = 10 ** (h.def.digits + 1), end = t1 + 0.5;
      let i = 0; while (i < h.t.length && h.t[i] < t0 - 2.5) i++;
      for (; i < h.t.length && h.t[i] <= end; i++) {
        const x = Math.round(h.v[i] * k) / k, n = t.length, hole = Number.isNaN(x) || Number.isNaN(v[n - 1]);
        if (n && !hole && h.t[i] - t[n - 1] < minStep) continue;
        if (n > 1 && v[n - 1] === x && v[n - 2] === x) t[n - 1] = Math.round(h.t[i] * 1000) / 1000;        // still the same: stretch it
        else { t.push(Math.round(h.t[i] * 1000) / 1000); v.push(x); }
      }
      if (v.some(Number.isFinite)) out[id] = { label: h.def.label, unit: h.def.unit, digits: h.def.digits, group: h.def.group, t, v };
    }
    return Object.keys(out).length ? out : undefined;
  }
}

/** Value of a channel at a time; NaN outside it and in its holes. */
export function chAt(c: { t: readonly number[]; v: readonly number[] }, t: number, reach = 2.5): number {
  const n = c.t.length;
  if (!n || t < c.t[0] - reach || t > c.t[n - 1] + reach) return NaN;
  return interp(c.t, c.v, t);
}

/** "# car fw=1.0.0 state=ok bus=500/11 rate=38 cfg=ab12cd34 err=0" */
export function parseCar(line: string, st: CarStatus) {
  const kv = (k: string) => new RegExp(`\\b${k}=(\\S+)`).exec(line)?.[1] ?? '';
  st.id = kv('id'); st.ip = kv('ip'); st.fw = kv('fw'); st.bus = kv('bus'); st.rate = Number(kv('rate')) || 0; st.cfg = kv('cfg'); st.errors = Number(kv('err')) || 0; st.long = Number(kv('long')) || 6; st.at = Date.now();
  const s = kv('state'); st.state = s === 'ok' || s === 'wait' || s === 'search' ? s : 'search';
}
