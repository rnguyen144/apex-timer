// Sends the log, the recordings and the settings to a PC in the same network that runs tools/log-server.mjs (logs.cmd).
// The PC says what it has, so nothing needs remembering here: whatever is missing there is sent, a bit at a time.
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { nearby } from '../core/logtext';
import { db } from './db';
import { fileSizes, logList, logPart, readText } from './files';
import { log } from './log';

export const PC_PORT = 8765;
const PIECE = 200_000, SEND = /^(rec_[\w-]+|index|settings|cars|tracks|clips)\.json$/;
interface Hello { apex: 1; id: string; name: string }
async function get(url: string, ms: number, body?: string): Promise<any> {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, ...(body === undefined ? {} : { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } }) });
    if (!r.ok) throw new Error(`The PC answered ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}
class Pc {
  state: 'none' | 'away' | 'sending' | 'live' = 'none';
  /** Share done while finding or sending, 0 to 1. */
  part = NaN;
  error = ''; sentAt = 0; finding = false;
  private busy = false; private stop = false; private full = 0; private have: { logs: Record<string, number>; files: Record<string, number> } = { logs: {}, files: {} };
  start() { const go = async () => { if (this.stop) return; await this.sync(); setTimeout(go, this.state === 'live' ? 2000 : 15000); }; setTimeout(go, 3000); }
  dispose() { this.stop = true; }
  private async hello(host: string, ms: number): Promise<Hello> { const h = await get(`http://${host}/apex`, ms); if (h?.apex !== 1 || !h.id) throw new Error('That is not the Apex log receiver'); return h; }
  async use(address: string) {
    const host = address.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''), at = host.includes(':') ? host : `${host}:${PC_PORT}`;
    const h = await this.hello(at, 4000);
    db.set({ pc: { host: at, id: h.id, name: h.name } }); this.full = 0; void this.sync();
  }
  /** Look through the home network. */
  async find(): Promise<void> {
    if (this.finding) return;
    this.finding = true; this.part = 0;
    try {
      const list = nearby(await Network.getIpAddressAsync());
      if (!list.length) throw new Error('The phone must be on the same home Wi-Fi as the PC, not on the Apex Wi-Fi.');
      let hit = '', at = 0;
      await Promise.all(Array.from({ length: 48 }, async () => { while (!hit && at < list.length) { const ip = list[at++]; this.part = at / list.length; try { await this.hello(`${ip}:${PC_PORT}`, 1200); hit ||= ip; } catch {} } }));
      if (!hit) throw new Error('No PC found. Is logs.cmd running there? You can also type the address it shows.');
      await this.use(hit);
    } finally { this.finding = false; this.part = NaN; }
  }
  async sync() {
    const pc = db.settings.pc;
    if (!pc) { this.state = 'none'; return; }
    if (this.busy || AppState.currentState === 'background') return;
    this.busy = true;
    const u = `http://${pc.host}`;
    try {
      if (this.state !== 'live' || Date.now() - this.full > 30000) {
        const h = await get(`${u}/have`, 2500);
        if (h.id !== pc.id) throw new Error('Another PC has that address now. Find yours again.');
        this.have = h; this.full = Date.now();
        const files = fileSizes().filter((f) => SEND.test(f.name) && this.have.files[f.name] !== f.size);
        for (const [i, f] of files.entries()) { this.state = 'sending'; this.part = i / files.length; const t = readText(f.name); if (t) this.have.files[f.name] = (await get(`${u}/file?name=${f.name}`, 60000, t)).size; }
      }
      log.flush();
      for (const f of logList()) {
        let from = this.have.logs[f.name] ?? 0;
        while (from < f.size) {
          if (f.size - from > PIECE) { this.state = 'sending'; this.part = from / f.size; }
          const t = logPart(f.name, from, Math.min(PIECE, f.size - from));
          if (!t) break;
          const r = await get(`${u}/log?name=${f.name}&from=${from}`, 20000, t);
          if (r.size === from) throw new Error('The PC doesn\'t take the log');
          from = this.have.logs[f.name] = r.size;                  // where the PC is, also when that isn't where we thought
        }
      }
      this.state = 'live'; this.sentAt = Date.now(); this.error = '';
    } catch (e: any) { this.state = 'away'; this.error = e?.name === 'AbortError' || /network/i.test(String(e?.message)) ? '' : String(e?.message ?? e); }
    this.part = NaN; this.busy = false;
  }
}
const g = globalThis as any;
g.__apexPc?.dispose();
export const pc: Pc = (g.__apexPc = new Pc());
