// The live side of the app: GPS source -> drag detector / lap timer -> saved recordings.
// It runs whatever screen is open; screens read it several times a second.
import * as Speech from 'expo-speech';
import { analyze, isBrake, RunDetector, type Pull } from './core/drag';
import { distM, gateCentre, makeGate } from './core/geo';
import { StillFilter } from './core/still';
import { Trail } from './core/trail';
import { LapTimer, lapSamples, nearestTrack, RefLap, type LapEvent } from './core/laps';
import { simLaps } from './core/sim';
import { lapTime, signed } from './core/units';
import type { DragRec, LapRec, Rec, Result, Sample, Track } from './core/types';
import { db, newId } from './io/db';
import { fetchWeather } from './io/online';
import { BoardSource, DemoSource, PhoneSource, type Source, type SourceKind } from './io/sources';

export const FREE: Track = { id: '', name: 'Free drive', closed: true, start: makeGate(0, 0, 0, 1), finish: null, sectors: [] };
const BEST_ERROR = 1.5;    // m: what the receiver's data sheet promises under open sky

class Engine {
  source: Source | null = null;
  last: Sample | null = null;
  lastAt = 0;                       // phone clock, ms
  hz = 0;
  readonly pos = new StillFilter();     // for the map only; timing uses the raw samples
  readonly trail = new Trail();
  recent: Sample[] = [];                // the last few with a position, for the live g
  wallOff = NaN;                    // phone clock (s) minus GPS time, smallest seen = least delay
  armed = true;
  live: Result[] = [];              // finished in the pull in progress
  lastRun: DragRec | null = null;
  lap: LapTimer | null = null;
  lapStarted = 0;
  lapMsg = '';
  error = '';
  readonly det = new RunDetector((p) => this.onPull(p));
  private times: number[] = [];
  private fixT = NaN;               // newest sample with a position
  private lapId = '';
  private lapSaved = 0;

  connect(kind: SourceKind) {
    this.disconnect();
    this.det.reset();
    this.trail.clear(); this.pos.reset(); this.fixT = NaN; this.recent = []; this.times = []; this.last = null; this.wallOff = NaN; this.live = [];
    const on = (s: Sample) => this.onSample(s);
    this.source = kind === 'board' ? new BoardSource(db.settings.url, on) : kind === 'phone' ? new PhoneSource(on) : new DemoSource(kind, on);
    if (kind === 'demo-lap' && !db.tracks.some((t) => t.id === 'demo')) db.saveTrack(simLaps({ pace: [1] }).track);
    if (kind === 'demo-lap') db.set({ trackId: 'demo' });
  }
  disconnect() { if (this.lap) this.stopLaps(); this.det.finish(); this.source?.stop(); this.source = null; this.det.reset(); }
  get fresh() { return !!this.last && Date.now() - this.lastAt < 1500; }
  get good() { return this.fresh && this.last!.fix >= 3 && this.last!.sacc <= 0.5; }

  /** Position error to show, m. The receiver's own figure ignores reflections, so never better than the data sheet or than what was seen while parked. */
  get posError() { return this.last ? Math.max(BEST_ERROR, this.last.hacc, this.pos.wander || 0) : NaN; }

  private onSample(s: Sample) {
    const now = Date.now();
    if (this.last && s.t < this.last.t) { this.det.reset(); this.trail.clear(); this.pos.reset(); this.fixT = NaN; this.recent = []; this.times = []; this.wallOff = NaN; if (this.lap) this.stopLaps(); }
    this.last = s; this.lastAt = now;
    const off = now / 1000 - s.t;
    if (!(off > this.wallOff)) this.wallOff = off;
    this.times.push(s.t);
    while (s.t - this.times[0] > 2) this.times.shift();
    this.hz = this.times.length > 2 ? (this.times.length - 1) / (s.t - this.times[0]) : 0;
    this.pos.feed(s);
    if (s.fix >= 2) {
      if (s.t - this.fixT > 3) this.trail.gap();
      this.fixT = s.t;
      this.recent = [...this.recent.slice(-7), s];
      this.trail.add(this.pos.at!, this.pos.still ? 0 : s.v);
    }
    try {
      if (this.lap) this.lap.feed(s);
      else if (this.armed) this.feedDrag(s);
    } catch (e: any) { this.error = String(e?.message ?? e); }
  }

  // ---- drag
  private feedDrag(s: Sample) {
    const before = this.det.state;
    this.det.feed(s);
    if (this.det.state === 'accel') {
      if (before !== 'accel') this.live = [];
      const tests = db.allTests.filter((t) => db.settings.tests.includes(t.id) && !isBrake(t) && !this.live.some((r) => r.testId === t.id));
      for (const r of analyze(this.det.cur, tests, { rollout: db.settings.rollout, minHz: 8 })) { this.live.push(r); this.say(`${spoken(r.label)}, ${r.time.toFixed(2)}`); }
    } else if (this.det.state === 'ready' && before !== 'ready' && this.good) this.say('Ready');
  }
  arm(on: boolean) { this.armed = on; this.det.finish(); this.det.reset(); this.live = []; }

  private onPull(p: Pull) {
    const tests = db.allTests, all = analyze(p.samples, tests.filter((t) => isBrake(t) === p.brake), { rollout: db.settings.rollout });
    if (!all.some((r) => db.settings.tests.includes(r.testId))) return;      // nothing the driver asked for
    const rec: DragRec = { ...this.base(p.samples), kind: 'drag', brake: p.brake, standing: p.standing, tests, results: all, samples: p.samples };
    this.keep(rec);
    this.lastRun = rec;
    if (p.brake) { const r = all.find((x) => db.settings.tests.includes(x.testId))!; this.say(`${spoken(r.label)}, ${r.time.toFixed(2)} seconds`); }
  }

  private base(s: Sample[]) {
    const c = db.car, w = db.settings.weather;
    return { id: newId(), date: Math.round((s[0].t + this.wallOff) * 1000), wallOff: this.wallOff, carId: c.id, carName: c.name, driver: db.settings.driver, note: '',
             source: this.source?.name ?? '', mine: true, video: null, weather: w && Date.now() - w.at < 3 * 3600e3 ? w : null };
  }
  private keep(r: Rec) { try { db.save(r); this.error = ''; } catch (e: any) { this.error = 'Could not save: ' + String(e?.message ?? e); } }

  // ---- laps
  startLaps(track: Track | null) {
    if (this.lap) this.stopLaps();
    this.det.finish(); this.det.reset(); this.live = [];
    this.lap = new LapTimer(track ?? FREE, (e) => this.onLap(e));
    this.lapStarted = this.lapSaved = Date.now(); this.lapId = newId();
    this.lapMsg = track ? 'Cross the start line to begin' : 'Recording without a track';
    if (track) this.useBest(track);
  }
  /** Reference = my best lap ever here; this session's laps replace it when they beat it. */
  useBest(track: Track) {
    const b = db.index.filter((s) => s.kind === 'lap' && s.mine && s.trackId === track.id && s.bestLap).sort((x, y) => x.bestLap! - y.bestLap!)[0];
    const r = b && db.load(b.id);
    if (!r || r.kind !== 'lap' || JSON.stringify(r.track.start) !== JSON.stringify(track.start)) return;
    const l = r.laps.filter((x) => x.valid).sort((x, y) => x.time - y.time)[0];
    if (l) this.useRef(r, l.n, false);
  }
  useRef(r: LapRec, n: number, fixed = true) {
    const l = r.laps.find((x) => x.n === n);
    if (l && this.lap) this.lap.setRef(new RefLap(lapSamples(r.samples, l.t0, l.t1), l.t0, l.t1), fixed);
  }
  refOf(s: Sample[], t0: number, t1: number) { return new RefLap(s, t0, t1); }
  stopLaps(): LapRec | null {
    const lt = this.lap;
    this.lap = null;
    return lt && lt.samples.length >= 20 ? this.saveLaps(lt) : null;
  }
  private saveLaps(lt: LapTimer): LapRec {
    const rec: LapRec = { ...this.base(lt.samples), id: this.lapId, kind: 'lap', track: lt.track, laps: [...lt.laps], samples: [...lt.samples] };
    this.keep(rec);
    this.lapSaved = Date.now();
    return rec;
  }
  /** Put a start line right here, square to the way the car is going, and start timing. */
  lineHere(name: string): Track | null {
    const s = this.last;
    if (!s || !this.fresh || s.v < 2) return null;
    const t: Track = { id: newId(), name, closed: true, start: makeGate(s.lat, s.lon, s.hdg, 40), finish: null, sectors: [] };
    db.saveTrack(t); db.set({ trackId: t.id });
    this.startLaps(t);
    return t;
  }
  nearest(): Track | null { return this.last && this.fresh ? nearestTrack(db.tracks, [this.last.lat, this.last.lon]) : null; }
  toLine(): number { return this.last && this.lap?.track.id ? distM([this.last.lat, this.last.lon], gateCentre(this.lap.track.start)) : NaN; }

  private onLap(e: LapEvent) {
    const best = e.type === 'lap' && e.best;
    if (e.type === 'start') this.lapMsg = 'Lap started';
    else if (e.type === 'sector') { this.lapMsg = `Sector ${e.sector! + 1}: ${e.time!.toFixed(2)}${e.best ? ' (best)' : ''}`; if (Number.isFinite(this.lap?.delta ?? NaN)) this.say(`${signed(this.lap!.delta, 1).replace('+', 'plus ').replace('-', 'minus ')}`); }
    else { this.lapMsg = `Lap ${e.lap!.n}: ${lapTime(e.lap!.time)}${best ? ' (best)' : ''}`; this.say(`${best ? 'Best lap. ' : ''}${spokenLap(e.lap!.time)}`); }
    // a crash or a flat battery then costs a minute at most
    if (e.type === 'lap' && this.lap && Date.now() - this.lapSaved > 60000) { const lt = this.lap; setTimeout(() => { if (this.lap === lt) this.saveLaps(lt); }, 0); }
  }

  // ---- other
  say(text: string) { if (db.settings.voice) try { Speech.speak(text, { rate: 1.05 }); } catch {} }
  async updateWeather(lat?: number, lon?: number) {
    const s = this.last;
    const la = lat ?? s?.lat, lo = lon ?? s?.lon;
    if (la === undefined || lo === undefined) throw new Error('No position yet');
    const w = await fetchWeather(la, lo);
    db.set({ weather: w });
    return w;
  }
  dispose() { this.disconnect(); }
}

const spoken = (l: string) => l.replace('-', ' to ').replace('1/4 mile', 'quarter mile').replace('1/8 mile', 'eighth mile').replace('1/2 mile', 'half mile').replace(/ ft$/, ' foot').replace(/ (mph|km\/h)$/, '');
const spokenLap = (s: number) => { const n = Math.round(s * 100), m = Math.floor(n / 6000); return `${m ? `${m} ${((n % 6000) / 100).toFixed(2)}` : (n / 100).toFixed(2)}`; };

// Fast Refresh re-runs this file after an edit: shut the old engine down first.
const g = globalThis as any;
g.__apexEngine?.dispose();
export const engine: Engine = (g.__apexEngine = new Engine());
