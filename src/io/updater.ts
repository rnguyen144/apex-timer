// Installs the app's firmware on a board, and only calls it done when the board itself reports the new version.
import { BUNDLED } from '../core/bundled';
import { BOARD_NAME, sameVersion, updateUrl, type Board } from '../core/firmware';
import { engine } from '../engine';
import { db } from './db';
import { fetchFirmware, sendFirmware } from './flash';
import { log } from './log';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Long enough for new firmware to prove itself: the boards keep it after 15 s (GPS) or 5 s on the network (OBD). */
const PROVE = 20000, BACK = 120000, SEND = 120000;

class Updater {
  /** Files that are on the phone. */
  ready: Record<Board, boolean> = { gps: false, obd: false };
  missing = '';
  board: Board | null = null;
  step: 'send' | 'restart' | 'check' | null = null;
  part = 0;
  result: { board: Board; ok: boolean; text: string } | null = null;
  private fetching: Promise<void> | null = null;

  /** While there is internet: when the app opens, and when the screen does. */
  prepare(): Promise<void> {
    if (this.ready.gps && this.ready.obd) return Promise.resolve();
    return (this.fetching ??= (async () => {
      this.missing = '';
      for (const b of ['gps', 'obd'] as const) try { await fetchFirmware(b); this.ready[b] = true; } catch (e: any) { this.missing = String(e?.message ?? e); log.add('firmware', `${b} not on the phone: ${this.missing}`); }
      this.fetching = null;
    })());
  }
  has(b: Board) { return b === 'gps' ? (engine.source?.kind === 'board' ? engine.source.status.fw : '') : engine.car.status.fw; }
  url(b: Board) { return updateUrl(b, db.settings.url, engine.car.status.ip); }
  linked(b: Board) { return engine.source?.kind === 'board' && engine.source.state === 'open' && (b === 'gps' || engine.car.linked); }
  /** Why not now; '' = go ahead. */
  blocked(b: Board) {
    if (!this.linked(b)) return `The ${BOARD_NAME[b]} isn't connected.`;
    if (!this.ready[b]) return 'The firmware isn\'t on the phone yet. Open Apex once with internet.';
    if (engine.speed > 2) return 'Stop the car first.';
    if (engine.lap) return 'Stop the lap timer first.';
    return '';
  }

  async install(b: Board) {
    if (this.board || this.blocked(b)) return;
    const want = BUNDLED[b].fw, before = this.has(b), url = this.url(b), c = new AbortController(), slow = setTimeout(() => c.abort(), SEND);
    this.board = b; this.step = 'send'; this.part = 0; this.result = null;
    log.add('firmware', `${b}: ${before} -> ${want}, ${url}`);
    const end = (ok: boolean, text: string) => { log.add('firmware', `${b}: ${text}`); this.result = { board: b, ok, text }; };
    try {
      let lost = '';
      try {
        const r = await sendFirmware(b, url, (p) => { this.part = p; }, c.signal);
        if (r.status !== 200) return end(false, r.body.startsWith('Update failed') ? r.body : `The board answered ${r.status}. The old firmware is still in place.`);
      } catch (e: any) { lost = String(e?.message ?? e); }          // the answer can get lost when the board restarts: look what it has
      if (lost && this.part < 0.99) return end(false, `The transfer broke off (${lost}). The old firmware is still in place. Try again.`);
      // forget what it said before, so that only the restarted board counts
      if (b === 'gps') { if (engine.source) engine.source.status.fw = ''; } else { engine.car.status.fw = ''; engine.car.status.at = 0; }
      this.step = 'restart';
      const from = Date.now();
      while (!(this.has(b) && this.linked(b))) { if (Date.now() - from > BACK) return end(false, 'The board didn\'t come back within 2 minutes. Check that the phone is still on the "Apex" Wi-Fi, then look at the version here.'); await wait(300); }
      if (this.has(b).split('-')[1] === want.split('-')[1]) { this.step = 'check'; const t = Date.now(); while (Date.now() - t < PROVE) await wait(300); while (!this.linked(b) && Date.now() - t < BACK) await wait(300); }
      const now = this.has(b);
      if (sameVersion(b, now, want) && this.linked(b)) end(true, `Done. It runs ${want}.`);
      else end(false, now ? `The board still runs ${now}. The new firmware didn't start properly, or didn't arrive whole.` : 'The board went quiet. Switch its power off and on, then look at the version here.');
    } finally { clearTimeout(slow); this.board = null; this.step = null; }
  }
}
export const updater = new Updater();
