// The OBD board on its older firmware (XIAO-C6-OBD2 in Mapache mode, network "Mapache"). It asks the car for seven standard
// values by itself and can't be told to ask for anything else. This turns its lines into those of the Apex OBD board:
//   O,t_us,0C,rpm,2500.00   ->   O,<phone clock, us>,0,010C,410C2710
//   S,uptime,protocol,answers per second,...   ->   # car fw=mapache state=... rate=...
import { STD, type Def, type Poll } from './obd.ts';

const w1 = (x: number) => [x], w2 = (x: number) => [x / 256, x % 256];
/** PID -> the bytes the car must have sent for this value. */
const BACK: Record<string, (v: number) => number[]> = {
  '0C': (v) => w2(Math.round(v * 4)), '0D': w1, '11': (v) => w1(v * 2.55), '04': (v) => w1(v * 2.55), '05': (v) => w1(v + 40), '0F': (v) => w1(v + 40), '0B': w1,
};
/** What this firmware reads, and the same as a list of requests. */
export const MAPACHE: Def[] = STD.filter((d) => d.req.slice(2) in BACK);
export const MAPACHE_POLLS: Poll[] = MAPACHE.map((d) => ({ tx: '0', rx: '0', req: d.req, ms: 0 }));
const BUS: Record<string, string> = { 6: '500/11', 7: '500/29', 8: '250/11', 9: '250/29' };
const WRAP = 2 ** 32;

/** Names of the values in the board's status page. */
const NAME: Record<string, string> = { rpm: '0C', speed_kmh: '0D', throttle_pct: '11', load_pct: '04', coolant_C: '05', intake_C: '0F', map_kPa: '0B' };
/** The status page's data (http://192.168.4.1/stats), as lines like those of the stream; null when it is something else.
 *  Firmware from before 19 December 2026 has no stream a phone can open, but it has this. */
export function statLines(text: string, now: number): string[] | null {
  let s: any;
  try { s = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(s?.obd)) return null;
  const have = s.obd.filter((x: any) => x?.h && NAME[x.n] && Number.isFinite(x.v)), rate = Number(s.obdps ?? have.length) || 0, us = Math.round(now * 1000);
  // it keeps showing the last values when the car has gone quiet
  return [...(rate > 0 ? have.map((x: any) => `O,${us},${NAME[x.n]},${x.n},${x.v}`) : []), `S,${Number(s.up) || 0},${s.proto ?? '-'},${rate},0,0,0,0,0,0,${us}`];
}
/** The address a board would have that gave the phone this one: the first of its block. */
export function hostFor(ip: string): string { const m = /^(\d+\.\d+\.\d+)\.(\d+)$/.exec(ip); return m && !/^(0|127|169\.254)\./.test(ip) && m[2] !== '1' ? m[1] + '.1' : ''; }

export class MapacheLink {
  private raw = NaN; private turns = 0; private off = Infinity; private at = 0;
  /** Board clock to phone clock, us. The smallest gap seen is the one with the least delay; it may creep up, as two clocks drift apart. */
  private time(us: number, now: number): number {
    if (us < this.raw - 1e6) { if (this.raw - us > WRAP / 2) this.turns++; else { this.turns = 0; this.off = Infinity; } }     // the counter ran over, or the board started again
    this.raw = us;
    const t = us + this.turns * WRAP, gap = now * 1000 - t;
    this.off = Math.min(gap, this.off + (now - this.at) * 0.05);
    this.at = now;
    return Math.round(t + this.off);
  }
  /** One line of the board; now = phone clock, ms. Gives the line the rest of the app understands, '' when there is nothing in it for us. */
  feed(line: string, now: number): string {
    const p = line.split(',');
    if (p[0] === 'O' && p.length === 5) {
      const back = BACK[p[2]], v = Number(p[4]), us = Number(p[1]);
      if (!back || p[4] === '' || !Number.isFinite(v) || !Number.isFinite(us)) return '';
      const hex = back(v).map((x) => Math.max(0, Math.min(255, p[2] === '0C' ? Math.floor(x) : Math.round(x))).toString(16).toUpperCase().padStart(2, '0')).join('');
      return `O,${this.time(us, now)},0,01${p[2]},41${p[2]}${hex}`;
    }
    if (p[0] === 'S' && p.length >= 10) { const rate = Number(p[3]) || 0; return `# car fw=mapache state=${rate > 0 ? 'ok' : 'search'} bus=${BUS[p[2]] ?? '-'} rate=${rate} cfg=- err=0`; }
    return '';
  }
}
