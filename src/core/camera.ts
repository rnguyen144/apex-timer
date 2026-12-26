// The camera board (XIAO-C6-Apex-CAM): what it reports, commands that arrive for certain, and recording by itself.
export interface CamStatus {
  fw: string; state: 'off' | 'unpaired' | 'pairing' | 'search' | 'link' | 'ready' | ''; rec: boolean; busy: boolean; batt: number; left: number; dur: number;
  /** 0 good, 1 full, 2 none, 3 needs formatting, 4 busy, -1 unknown. */
  sd: number; hot: boolean; band: number; host: boolean; view: 'off' | 'wifi' | 'join' | 'start' | 'play' | 'pause' | ''; kbps: number; drop: number; miss: number; name: string; err: string; ack: number; video: string;
}
export const newCam = (): CamStatus => ({ fw: '', state: '', rec: false, busy: false, batt: -1, left: 0, dur: 0, sd: -1, hot: false, band: -1, host: false, view: '', kbps: 0, drop: 0, miss: 0, name: '', err: '', ack: 0, video: '' });
export function parseCam(l: string, s: CamStatus): boolean {
  if (!l.startsWith('# cam ') || !l.includes(' fw=')) return false;
  const kv: Record<string, string> = {};
  for (const m of l.matchAll(/(\w+)=(?:"([^"]*)"|(\S*))/g)) kv[m[1]] = m[2] ?? m[3];
  const n = (k: string, d: number) => { const x = Number(kv[k]); return kv[k] === undefined || !Number.isFinite(x) ? d : x; };
  Object.assign(s, { fw: kv.fw, state: kv.state ?? '', rec: kv.rec === '1', busy: kv.busy === '1', batt: n('batt', -1), left: n('left', 0), dur: n('dur', 0), sd: n('sd', -1), hot: kv.hot === '1', band: n('band', -1),
    host: kv.host === '1', view: kv.view ?? '', kbps: n('kbps', 0), drop: n('drop', 0), miss: n('miss', 0), name: kv.name ?? '', err: kv.err ?? '', ack: n('ack', 0), video: kv.video ?? '' });
  return true;
}
/** Local time as the camera wants it: with the zone and whether summer time is on. */
export function timeCmd(d: Date): string {
  const off = -d.getTimezoneOffset(), y = d.getFullYear(), std = -Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset());
  return `time,${y},${d.getMonth() + 1},${d.getDate()},${d.getHours()},${d.getMinutes()},${d.getSeconds()},${off},${off > std ? 1 : 0}`;
}

/** Commands are numbered and sent again until the board repeats the number. */
export class CamLink {
  status = newCam();
  private at = 0; private seq: number; private queue: string[] = []; private sentAt = 0; private tries = 0; private onAt = 0; private was = '';
  private send: (line: string) => void; private now: () => number;
  constructor(send: (line: string) => void, now: () => number = Date.now) { this.send = send; this.now = now; this.seq = Math.floor(now() / 1000) % 1e9; }
  get linked() { return !!this.at && this.now() - this.at < 4000; }
  get ready() { return this.linked && this.status.state === 'ready'; }
  get waiting() { return this.queue.length > 0; }
  /** Seconds of the recording that is running. */
  get dur() { return this.status.dur + (this.linked ? (this.now() - this.at) / 1000 : 0); }
  clear() { this.status = newCam(); this.at = 0; this.queue = []; this.sentAt = this.onAt = 0; this.was = ''; }
  line(l: string) {
    if (!parseCam(l, this.status)) { if (l.startsWith('# cam none')) this.at = 0; return; }
    this.at = this.now();
    if (this.queue.length && this.status.ack === this.seq && this.sentAt) { this.queue.shift(); this.sentAt = 0; this.pump(); }
    if (this.status.state === 'ready' && this.was !== 'ready') this.cmd(timeCmd(new Date(this.now())));
    this.was = this.status.state;
  }
  cmd(c: string) {
    // the newest wish about the same thing replaces older ones that weren't sent yet
    const kind = (x: string) => x.replace(/[01]$/, '').split(',')[0], first = this.sentAt ? 1 : 0;
    this.queue = [...this.queue.slice(0, first), ...this.queue.slice(first).filter((x) => kind(x) !== kind(c)), c];
    if (!this.sentAt) this.pump();
  }
  private pump() { if (!this.queue.length) return; this.seq++; this.tries = 0; this.fire(); }
  private fire() { this.sentAt = this.now(); this.tries++; this.send(`V${this.seq},${this.queue[0]}\n`); }
  /** Call about twice a second. wanted: stay connected to the camera. */
  tick(wanted: boolean) {
    const t = this.now();
    if (this.queue.length && this.sentAt && t - this.sentAt > 700) { if (this.tries < 10) this.fire(); else { this.queue.shift(); this.sentAt = 0; this.pump(); } }
    if (wanted && this.linked && (t - this.onAt > 30000 || (this.status.state === 'off' && t - this.onAt > 3000))) { this.onAt = t; this.cmd('on'); }
  }
}

export type AutoRec = 'off' | 'timing' | 'drive';
export interface AutoIn { mode: AutoRec; /** The runs screen is open and timing is on. */ runs: boolean; det: string; lap: boolean; drive: boolean; rec: boolean }
/** Decides when to film. It only stops what it started, and leaves a film alone that the user stopped. */
export class AutoFilm {
  private mine = false; private since = 0; private seen = false; private skip = false; private readyAt = 0; private endAt = 0;
  /** t in s. Returns 1 to start, 0 to stop, null for nothing. */
  feed(t: number, x: AutoIn): 0 | 1 | null {
    if (x.det !== 'ready' || !x.runs) this.readyAt = 0; else if (!this.readyAt) this.readyAt = t;
    const run = x.runs && (x.det === 'accel' || x.det === 'brake' || (x.det === 'ready' && t - this.readyAt < 90));
    const now = x.mode === 'drive' ? x.drive || x.lap : x.mode === 'timing' ? x.lap || run : false;
    if (now) this.endAt = t;
    const want = now || (this.mine && x.mode !== 'off' && t - this.endAt < 8);        // some seconds more, for the end of the run
    if (!want) { this.skip = false; if (!this.mine) return null; this.mine = false; return x.rec || !this.seen ? 0 : null; }
    if (this.mine) {
      if (x.rec) this.seen = true;
      else if (this.seen) { this.mine = false; this.skip = true; }                     // stopped by hand, or the card is full
      return null;
    }
    if (this.skip || x.rec || !now) return null;
    this.mine = true; this.seen = false; this.since = t;
    return 1;
  }
}
