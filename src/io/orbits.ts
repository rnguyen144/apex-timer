// Gets the satellite orbits while there is internet, keeps them, and hands them to the board when it searches.
import * as Location from 'expo-location';
import { Gunzip } from 'fflate';
import { orbitUrls, placeMsg, plenty, RinexReader, timeMsg, usable, type Orbit } from '../core/orbits';
import { readText, writeText } from './files';

const FILE = 'orbits.json', AGAIN = 45 * 60e3;       // new ones are broadcast every two hours
interface Kept { at: number; list: Orbit[] }

class Orbits {
  busy = false;
  error = '';
  private kept: Kept = { at: 0, list: [] };
  constructor() { try { const k = JSON.parse(readText(FILE) ?? ''); if (Array.isArray(k?.list) && k.at <= Date.now()) this.kept = k; } catch {} }
  get at() { return this.kept.at; }
  get list() { return usable(this.kept.list, Date.now() / 1000); }

  /** Download when what we have is getting old. Quiet when there is no internet: it is only a head start. */
  async refresh(force = false): Promise<void> {
    if (this.busy || (!force && Date.now() - this.kept.at < AGAIN)) return;
    this.busy = true; this.error = '';
    try {
      let all: Orbit[] = [], err: any = null;
      for (const u of orbitUrls(Date.now())) {
        try { all = await this.read(u, all); } catch (e) { err = e; }
        if (plenty(all)) break;
      }
      if (all.length < 8) throw err ?? new Error('No satellite data found');
      this.kept = { at: Date.now(), list: all };
      writeText(FILE, JSON.stringify(this.kept));
    } catch (e: any) { this.error = /abort|network|fetch|load failed/i.test(String(e?.message ?? e)) ? 'No internet' : String(e?.message ?? e); }
    finally { this.busy = false; }
  }
  private async read(url: string, have: Orbit[]): Promise<Orbit[]> {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 30000);
    let gz: Uint8Array;
    try {
      const r = await fetch(url, { signal: c.signal });
      if (!r.ok) throw new Error(`The server answered ${r.status}`);
      gz = new Uint8Array(await r.arrayBuffer());
    } finally { clearTimeout(t); }
    const rd = new RinexReader(Date.now() / 1000);
    for (const o of have) rd.found.set(o.sys + o.sv, o);
    const text = (d: Uint8Array) => { let s = ''; for (let i = 0; i < d.length; i += 4096) s += String.fromCharCode(...d.subarray(i, i + 4096)); rd.feed(s); };
    // some systems unpack a download by themselves
    const packed = gz[0] === 0x1f && gz[1] === 0x8b, un = packed ? new Gunzip(text) : null, step = packed ? 8192 : 65536;
    // in small bites, so the screen doesn't stall
    for (let i = 0; i < gz.length; i += step) { const d = gz.subarray(i, i + step); if (un) un.push(d, i + step >= gz.length); else text(d); await new Promise((r) => setTimeout(r, 0)); }
    return rd.end();
  }

  /** What to send to a searching board: time, rough place, orbits. */
  async messages(place: { lat: number; lon: number; at: number } | null): Promise<string[]> {
    const list = this.list;
    if (!list.length) return [];
    let p: [number, number, number] | null = place && Date.now() - place.at < 3 * 864e5 ? [place.lat, place.lon, 200000] : null;
    try {
      // the phone's own idea of where it is, if the app may already use it
      if ((await Location.getForegroundPermissionsAsync()).granted) { const l = await Location.getLastKnownPositionAsync({ maxAge: 3600e3 }); if (l) p = [l.coords.latitude, l.coords.longitude, Math.max(5000, l.coords.accuracy ?? 0)]; }
    } catch {}
    return [...(p ? [placeMsg(...p)] : []), ...list.map((o) => o.hex)];
  }
  time() { return timeMsg(Date.now()); }
}
export const orbits = new Orbits();
