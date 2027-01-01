// Saved recordings, cars, tracks and settings. An index keeps lists fast: samples are only
// read when a recording is opened.
import { BOARD_URL, OLD_BOARD_URL } from './address';
import { analyze, STANDARD_TESTS } from '../core/drag';
import { LATENCY } from '../core/nav';
import { bestLap } from '../core/laps';
import { pack, title, unpack } from '../core/export';
import type { Car, Clip, Rec, Test, Track, Weather } from '../core/types';
import type { Units } from '../core/units';
import type { Layer } from './layers';
import type { MountState } from '../core/mount';
import type { AutoRec } from '../core/camera';
import { listFiles, readText, removeFile, writeText } from './files';
import { log } from './log';


export interface Settings {
  units: Units; rollout: boolean; voice: boolean; url: string; driver: string; carId: string;
  tests: string[]; custom: Test[]; trackId: string; layer: Layer; weather: Weather | null; correct: boolean;
  /** Use the board's motion sensor. */
  imu: boolean;
  /** How the board sits in the car, and the GPS delay, as learned. */
  mount: MountState | null; latency: number;
  /** Where the board last had a good fix. */
  place: { lat: number; lon: number; at: number } | null;
  /** How often to read the car's quick values, times a second; 0 = as often as possible. Unset: as often as possible, 10 with the old firmware. */
  poll?: number;
  /** What to connect to when the app opens. */
  source: 'board' | 'phone' | 'mapache' | '';
  /** GoPro: when to film by itself, and whether to stay connected all the time. */
  camAuto: AutoRec; camKeep: boolean;
  /** The running log: keep one, with the motion sensor, and the PC it goes to. */
  log: boolean; logImu: boolean; pc: { base: string; key: string; id: string; name: string } | null;
  /** Log every drive by itself. */
  autoLog: boolean;
  /** Channels on the live screen, and those charted for a run, a lap session, a drive and while replaying. */
  dash: string[]; views: Partial<Record<'drag' | 'lap' | 'drive' | 'replay' | 'live', string[]>>; /** Live and replay: all signals in one graph, each on its own scale. */ together: boolean; axis: 't' | 'd'; colorBy: string;
}
const DEFAULTS: Settings = {
  units: 'imperial', rollout: true, voice: true, url: BOARD_URL, driver: '', carId: 'car1',
  tests: ['60ft', 'eighth', 'quarter', '0-60', '0-100', '60-130', '0-100k', '100-200k', '60-0', '100-0k'], custom: [], trackId: '', layer: 'satellite', weather: null, correct: false,
  imu: true, mount: null, latency: LATENCY, place: null, source: '', autoLog: true, camAuto: 'off', camKeep: false, log: true, logImu: true, pc: null, dash: [], views: {}, together: false, axis: 't', colorBy: 'speed',
};

export interface Best { on: number; off: number; end: number; dist: number; ok: boolean; label: string }
export interface Summary {
  id: string; kind: 'drag' | 'lap'; date: number; title: string; carId: string; carName: string; driver: string; mine: boolean; source: string;
  brake: boolean; res: Record<string, Best>;
  trackId: string; trackName: string; bestLap: number | null; laps: number; video: boolean; ratio: number | null;
  /** Newer recordings only: logged by itself, car values inside, length (s), distance (m), top speed (m/s). */
  auto?: boolean; car?: boolean; dur?: number; dist?: number; vmax?: number;
}

const json = <T,>(name: string, dflt: T): T => { try { const t = readText(name); return t ? JSON.parse(t) : dflt; } catch { return dflt; } };
const put = (name: string, v: unknown) => writeText(name, JSON.stringify(v));

export function summarize(r: Rec, custom: Test[] = []): Summary {
  const res: Summary['res'] = {};
  let best: number | null = null;
  if (r.kind === 'drag') {
    const tests = [...STANDARD_TESTS, ...r.tests.filter((t) => t.custom), ...custom.filter((c) => !r.tests.some((t) => t.id === c.id))];
    const on = analyze(r.samples, tests, { rollout: true }), off = analyze(r.samples, tests, { rollout: false });
    off.forEach((x, i) => { res[x.testId] = { on: on[i].time, off: x.time, end: x.endSpeed, dist: x.dist, ok: x.valid, label: x.label }; });
  } else best = bestLap(r.laps)?.time ?? null;
  return { id: r.id, kind: r.kind, date: r.date, title: title(r), carId: r.carId, carName: r.carName, driver: r.driver, mine: r.mine, source: r.source,
           brake: r.kind === 'drag' && r.brake, res, trackId: r.kind === 'lap' ? r.track.id : '', trackName: r.kind === 'lap' ? r.track.name : '',
           bestLap: best, laps: r.kind === 'lap' ? r.laps.length : 0, video: !!r.video, ratio: r.weather?.ratio ?? null,
           auto: r.kind === 'lap' && !!r.auto, car: !!r.ch, dur: r.samples[r.samples.length - 1].t - r.samples[0].t, dist: r.samples.reduce((a, x, i) => (i ? a + ((x.v + r.samples[i - 1].v) / 2) * (x.t - r.samples[i - 1].t) : 0), 0), vmax: r.samples.reduce((a, x) => Math.max(a, x.v), 0) };
}

/** The board moved to a new address; whoever still has the old standard one follows it. */
const newAddress = (s: Settings): Settings => (s.url === OLD_BOARD_URL ? { ...s, url: BOARD_URL } : s);

class Db {
  settings: Settings = newAddress({ ...DEFAULTS, ...json<Partial<Settings>>('settings.json', {}) });
  cars: Car[] = json('cars.json', [{ id: 'car1', name: 'My car', year: '', power: '', weightKg: 1500, drive: 'RWD', tires: '', mods: '', photo: '' }]);
  tracks: Track[] = json('tracks.json', []);
  index: Summary[] = [];
  clips: Clip[] = json('clips.json', []);          // every video on the phone; recordings point at them
  // changes whenever something is saved: screens watch it
  private ver = 0;
  private subs = new Set<() => void>();
  get version() { return this.ver; }
  set version(x: number) { this.ver = x; this.subs.forEach((f) => f()); }
  sub = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  private cache = new Map<string, Rec>();

  constructor() {
    this.index = json<Summary[]>('index.json', []);
    // the index can always be rebuilt from the recordings
    const files = listFiles().filter((f) => /^rec_.+\.json$/.test(f)).map((f) => f.slice(4, -5));
    const have = new Set(this.index.map((s) => s.id)), onDisk = new Set(files);
    const lost = files.filter((id) => !have.has(id)), gone = this.index.some((s) => !onDisk.has(s.id));
    if (lost.length || gone) {
      this.index = this.index.filter((s) => onDisk.has(s.id));
      for (const id of lost) { const r = this.load(id); if (r) this.index.push(summarize(r, this.settings.custom)); }
      this.saveIndex();
    }
  }
  private saveIndex() { this.index.sort((a, b) => b.date - a.date); put('index.json', this.index); this.version++; }

  set(p: Partial<Settings>) { if (!('place' in p) && !('mount' in p)) log.add('set', JSON.stringify('pc' in p ? { pc: !!p.pc } : p).slice(0, 400)); Object.assign(this.settings, p); put('settings.json', this.settings); this.version++; }
  /** After a new test was added: work it out for the runs already saved. */
  reindexRuns() { this.index = this.index.map((s) => { const r = s.kind === 'drag' ? this.load(s.id) : null; return r ? summarize(r, this.settings.custom) : s; }); this.saveIndex(); }
  get car(): Car { return this.cars.find((c) => c.id === this.settings.carId) ?? this.cars[0]; }
  saveCar(c: Car) { const i = this.cars.findIndex((x) => x.id === c.id); if (i >= 0) this.cars[i] = c; else this.cars.push(c); put('cars.json', this.cars); this.version++; }
  deleteCar(id: string) { if (this.cars.length < 2) return; this.cars = this.cars.filter((c) => c.id !== id); put('cars.json', this.cars); if (this.settings.carId === id) this.set({ carId: this.cars[0].id }); this.version++; }
  get track(): Track | null { return this.tracks.find((t) => t.id === this.settings.trackId) ?? null; }
  saveTrack(t: Track) { const i = this.tracks.findIndex((x) => x.id === t.id); if (i >= 0) this.tracks[i] = t; else this.tracks.push(t); put('tracks.json', this.tracks); this.version++; }
  deleteTrack(id: string) { this.tracks = this.tracks.filter((t) => t.id !== id); put('tracks.json', this.tracks); this.version++; }
  get allTests(): Test[] { return [...STANDARD_TESTS, ...this.settings.custom]; }

  save(r: Rec) {
    if (r.video === null && r.mine) {
      const a = r.samples[0].t + r.wallOff, b = r.samples[r.samples.length - 1].t + r.wallOff;
      r.video = this.clips.find((c) => c.startWall > 0 && c.startWall < b && c.startWall + c.dur > a) ?? null;
    }
    const t0 = Date.now();
    writeText(`rec_${r.id}.json`, pack(r));
    log.add('save', `${r.id} ${title(r)}, ${r.samples.length} samples, ${Date.now() - t0} ms`);
    this.remember(r);
    this.index = [...this.index.filter((s) => s.id !== r.id), summarize(r, this.settings.custom)];
    this.saveIndex();
  }
  private remember(r: Rec) { this.cache.delete(r.id); this.cache.set(r.id, r); if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value!); }
  load(id: string): Rec | null {
    const c = this.cache.get(id);
    if (c) return c;
    try { const t = readText(`rec_${id}.json`); if (!t) return null; const r = unpack(t); this.remember(r); return r; } catch { return null; }
  }
  remove(id: string) {
    removeFile(`rec_${id}.json`); this.cache.delete(id);
    this.index = this.index.filter((s) => s.id !== id); this.saveIndex();
  }
  /** Keep a video, and tie it to everything timed while it ran. Returns how many recordings that was. */
  addClip(c: Clip): number {
    this.clips.push(c); this.addClipList();
    let n = 0;
    for (const s of this.index.filter((x) => x.mine && Math.abs(x.date / 1000 - c.startWall) < 6 * 3600)) {
      const r = this.load(s.id);
      if (!r || r.video) continue;
      const a = r.samples[0].t + r.wallOff, b = r.samples[r.samples.length - 1].t + r.wallOff;
      if (c.startWall < b && c.startWall + c.dur > a) { r.video = { ...c }; this.save(r); n++; }
    }
    this.version++;
    return n;
  }
  addClipList() { put('clips.json', this.clips); this.version++; }
  removeClip(uri: string) {
    for (const s of this.index.filter((x) => x.video)) { const r = this.load(s.id); if (r?.video?.uri === uri) { r.video = undefined; this.save(r); } }
    this.clips = this.clips.filter((c) => c.uri !== uri); put('clips.json', this.clips);
    removeFile(uri); this.version++;
  }

  /** Everything but map tiles and videos, as one text. */
  backup(): string {
    return JSON.stringify({ apexBackup: 1, settings: { ...this.settings, pc: null }, cars: this.cars.map((c) => ({ ...c, photo: '' })), tracks: this.tracks, recs: this.index.map((s) => readText(`rec_${s.id}.json`)).filter(Boolean) });
  }
  /** Adds what isn't here yet; nothing already on the phone is replaced. Returns the number of recordings added. */
  restore(text: string): number {
    const o = JSON.parse(text);
    if (o?.apexBackup !== 1 || !Array.isArray(o.recs)) throw new Error('Not an Apex backup');
    let n = 0;
    for (const t of o.recs) { const r = unpack(t); if (this.index.some((s) => s.id === r.id)) continue; r.video = undefined; this.save(r); n++; }
    for (const c of o.cars ?? []) if (!this.cars.some((x) => x.id === c.id && x.name !== 'My car')) this.saveCar(c);
    for (const t of o.tracks ?? []) if (!this.tracks.some((x) => x.id === t.id)) this.saveTrack(t);
    const have = new Set(this.settings.custom.map((t) => t.id));
    this.set({ custom: [...this.settings.custom, ...(o.settings?.custom ?? []).filter((t: Test) => !have.has(t.id))], driver: this.settings.driver || o.settings?.driver || '' });
    return n;
  }
  /** Files picked by the user: recordings or whole backups. */
  importText(text: string): string {
    let o: any;
    try { o = JSON.parse(text); } catch { throw new Error('Not an Apex file'); }
    if (o?.apexBackup) return `${this.restore(text)} recordings restored`;
    return `Added ${title(this.importRec(text))}`;
  }

  /** Add someone else's recording (or our own back from another phone). */
  importRec(text: string): Rec {
    const r = unpack(text), mine = this.index.some((s) => s.id === r.id && s.mine);
    if (mine) throw new Error('This recording is already here');
    r.mine = false; r.video = undefined;
    this.save(r);
    if (r.kind === 'lap' && r.track.id && !this.tracks.some((t) => t.id === r.track.id)) this.saveTrack(r.track);
    return r;
  }
  timeOf(b: Best) { return this.settings.rollout ? b.on : b.off; }
}
export const db = new Db();
log.on = db.settings.log; log.imu = db.settings.logImu;
export const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
