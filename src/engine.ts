// The live side of the app: GPS source -> drag detector / lap timer -> saved recordings.
// It runs whatever screen is open; screens read it several times a second.
import * as Speech from 'expo-speech';
import { analyze, isBrake, RunDetector, type Pull } from './core/drag';
import { distM, gateCentre, makeGate } from './core/geo';
import { Mount, type Imu, type V3 } from './core/mount';
import { Clock, Nav, refine, type Refined } from './core/nav';
import { StillFilter } from './core/still';
import { gForces } from './core/trace';
import { Trail } from './core/trail';
import { LapTimer, lapSamples, nearestTrack, RefLap, type LapEvent } from './core/laps';
import { simLaps } from './core/sim';
import { lapTime, signed } from './core/units';
import type { DragRec, LapRec, Rec, Result, Sample, Track } from './core/types';
import { db, newId } from './io/db';
import { fetchWeather } from './io/online';
import { orbits } from './io/orbits';
import { BoardSource, DemoSource, PhoneSource, type Source, type SourceKind } from './io/sources';

export const FREE: Track = { id: '', name: 'Free drive', closed: true, start: makeGate(0, 0, 0, 1), finish: null, sectors: [] };
const IMU_KEEP = 200;       // s of motion readings kept, for the longest run
const RAW_MAX = 220000;     // lines of a raw recording: over half an hour, some 13 MB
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
  // motion sensor
  readonly nav = new Nav(new Mount(db.settings.mount));
  private clock = new Clock();
  private imu: Imu[] = [];
  private imuAt = 0;                // phone clock, ms
  private mountSaved = 0;
  private aiding = false;
  // raw recording: what the board sent, line by line, for working out later what the app should have made of it
  private raw: string[] | null = null;
  private rawFrom = 0;
  private fixT = NaN;               // newest sample with a position
  private lapId = '';
  private lapSaved = 0;

  connect(kind: SourceKind) {
    this.disconnect();
    this.det.reset();
    this.trail.clear(); this.pos.reset(); this.fixT = NaN; this.recent = []; this.times = []; this.last = null; this.wallOff = NaN; this.live = [];
    this.dropImu();
    this.nav.latency = db.settings.latency;
    void orbits.refresh();
    const on = (s: Sample, us?: number) => this.onSample(s, us);
    this.source = kind === 'board' ? new BoardSource(db.settings.url, on, (us, a, g) => this.onImu(us, a, g), () => { void this.aid(); }) : kind === 'phone' ? new PhoneSource(on) : new DemoSource(kind, on);
    if (kind === 'demo-lap' && !db.tracks.some((t) => t.id === 'demo')) db.saveTrack(simLaps({ pace: [1] }).track);
    if (kind === 'demo-lap') db.set({ trackId: 'demo' });
  }
  get rawSecs() { return this.raw ? (Date.now() - this.rawFrom) / 1000 : NaN; }
  startRaw() {
    const s = this.source;
    if (!(s instanceof BoardSource)) return;
    // what the app knew at the start belongs to it: without that, a replay would have to learn the mounting first
    const raw = this.raw = [`# apex-raw 1 mount=${JSON.stringify(this.nav.mount.state)} latency=${this.nav.latency.toFixed(4)}`];
    this.rawFrom = Date.now();
    s.onLine = (l) => { if (raw.length < RAW_MAX) raw.push(l); };
    s.send('h');
  }
  /** The recording, ready to share; '' when there is none. */
  stopRaw(): string {
    if (this.source instanceof BoardSource) this.source.onLine = null;
    const t = this.raw?.join('\n') ?? '';
    this.raw = null;
    return t;
  }
  disconnect() { if (this.lap) this.stopLaps(); this.det.finish(); this.source?.stop(); this.source = null; this.det.reset(); }
  get fresh() { return !!this.last && Date.now() - this.lastAt < 1500; }
  /** Readings from the motion sensor are coming in. */
  get imuOn() { return db.settings.imu && Date.now() - this.imuAt < 1000 && this.clock.ok; }
  /** GPS and sensor together drive the speed on screen. */
  get fused() { return this.imuOn && this.nav.ready && this.nav.age < 1; }
  /** Speed to show. */
  get speed() { return this.imuOn && this.nav.still ? 0 : this.fused ? this.nav.speed : this.last?.v ?? NaN; }
  /** Forward and leftward g to show, from the sensor when it can, else from the GPS readings. */
  get g(): { lon: number; lat: number } | null {
    if (this.fused) return { lon: this.nav.gLon, lat: this.nav.gLat };
    if (this.recent.length < 4) return null;
    const g = gForces(this.recent, 0.25), i = this.recent.length - 3;
    return { lon: g.lon[i], lat: g.lat[i] };
  }
  private dropImu() { this.imu = []; this.clock = new Clock(); this.nav.reset(); }
  private onImu(us: number, a: V3, g: V3) {
    if (!db.settings.imu || !this.clock.ok) return;
    this.imuAt = Date.now();
    const x = { t: this.clock.at(us, this.nav.latency), a, g };
    this.nav.feedImu(x);
    if (this.imu.length && x.t <= this.imu[this.imu.length - 1].t) return;
    this.imu.push(x);
    if (x.t - this.imu[0].t > IMU_KEEP + 20) { const from = x.t - IMU_KEEP; this.imu = this.imu.filter((q) => q.t > from); }
  }
  private saveMount() {
    if (this.nav.mount.levelled && Date.now() - this.mountSaved > 30000) { this.mountSaved = Date.now(); db.set({ mount: this.nav.mount.state }); }
  }
  forgetMount() { this.nav.mount.forget(); db.set({ mount: null }); }
  /** Give a searching board the satellite data the phone has. One message at a time: the board confirms each. */
  async aid(): Promise<string> {
    const s = this.source;
    if (this.aiding || s?.kind !== 'board') return '';
    this.aiding = true;
    try {
      const gone = () => this.source !== s || s.state !== 'open', until = async (f: () => boolean, ms: number) => { const t = Date.now(); while (!f() && !gone() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 15)); return f(); };
      await until(() => !!s.status.fw && this.fresh, 6000);
      const [, a, b] = /^apex-(\d+)\.(\d+)/.exec(s.status.fw) ?? [];
      if (gone() || !a || Number(a) < 1 || (Number(a) === 1 && Number(b) < 2)) return 'This needs firmware 1.2 on the board';
      if (this.last && this.last.fix >= 3) return 'The board already has a fix';
      if (!orbits.list.length) await orbits.refresh();
      const m = await orbits.messages(db.settings.place);
      if (!m.length) return orbits.error || 'No satellite data yet';
      const count = () => (s.status.aid ? s.status.aid.ok + s.status.aid.bad : 0);
      for (let i = -1; i < m.length && !gone(); i++) {
        if ((this.last?.fix ?? 0) >= 3 || this.det.state === 'accel') break;       // no longer needed, or busy timing
        const n = count();
        s.send(`U${i < 0 ? orbits.time() : m[i]}\n`);
        await until(() => count() !== n, 1500);
      }
      return '';
    } finally { this.aiding = false; }
  }
  /** One finished run (or the part driven so far) with the motion sensor worked in; null = GPS alone. */
  private refined(s: Sample[]): Refined | null {
    if (!db.settings.imu || !this.nav.mount.ready || !this.imu.length || s.length < 8) return null;
    try { return refine(s, this.imu, this.nav.mount.R, this.nav.latency, this.nav.mount.bias); } catch (e: any) { this.error = String(e?.message ?? e); return null; }
  }
  get good() { return this.fresh && this.last!.fix >= 3 && this.last!.sacc <= 0.5; }

  /** Position error to show, m. The receiver's own figure ignores reflections, so never better than the data sheet or than what was seen while parked. */
  get posError() { return this.last ? Math.max(BEST_ERROR, this.last.hacc, this.pos.wander || 0) : NaN; }

  private onSample(s: Sample, us?: number) {
    const now = Date.now();
    if (us !== undefined && db.settings.imu) {
      if (this.clock.feed(us, s.t)) this.dropImu(), this.clock.feed(us, s.t);
      this.nav.feedGps(s);
      if (this.imuOn) {
        this.saveMount();
        if (this.nav.still) s = { ...s, v: 0, vn: 0, ve: 0, vd: Number.isNaN(s.vd) ? NaN : 0 };         // the sensor knows better than a wandering GPS
        else if (s.fix < 3) s = this.nav.bridge(s) ?? s;
      }
    }
    if (s.fix >= 3 && s.hacc < 50 && now - (db.settings.place?.at ?? 0) > 600e3) db.set({ place: { lat: s.lat, lon: s.lon, at: now } });
    if (this.last && s.t < this.last.t) { this.det.reset(); this.trail.clear(); this.pos.reset(); this.fixT = NaN; this.recent = []; this.times = []; this.wallOff = NaN; if (this.lap) this.stopLaps(); }
    this.last = s; this.lastAt = now;
    const off = now / 1000 - s.t;
    if (!(off > this.wallOff)) this.wallOff = off;
    this.times.push(s.t);
    while (s.t - this.times[0] > 2) this.times.shift();
    this.hz = this.times.length > 2 ? (this.times.length - 1) / (s.t - this.times[0]) : 0;
    this.pos.feed(s, this.imuOn && this.nav.still, this.imuOn && this.nav.mount.shake > 0.7);
    if (s.fix >= 1) {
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
      const got = analyze(this.det.cur, tests, { rollout: db.settings.rollout, minHz: 8 });
      // spoken and shown at once, so already with the sensor worked in: the timeslip will say the same
      const fine = got.length ? this.refined(this.det.cur) : null, better = fine ? analyze(fine.samples, tests, { rollout: db.settings.rollout, minHz: 8 }) : [];
      for (const r of got.map((x) => better.find((y) => y.testId === x.testId) ?? x)) { this.live.push(r); this.say(`${spoken(r.label)}, ${r.time.toFixed(2)}`); }
    } else if (this.det.state === 'ready' && before !== 'ready' && this.good) this.say('Ready');
  }
  arm(on: boolean) { this.armed = on; this.det.finish(); this.det.reset(); this.live = []; }

  private onPull(p: Pull) {
    const tests = db.allTests, fine = this.refined(p.samples), of = (s: Sample[]) => analyze(s, tests.filter((t) => isBrake(t) === p.brake), { rollout: db.settings.rollout });
    const plain = of(p.samples), all = fine ? of(fine.samples) : plain, samples = fine?.samples ?? p.samples;
    if (fine && !p.brake && Math.abs(fine.latency - this.nav.latency) > 0.001) {              // the true GPS delay, a little better with every run
      this.nav.latency += 0.4 * (fine.latency - this.nav.latency); db.set({ latency: this.nav.latency });
    }
    if (!all.some((r) => db.settings.tests.includes(r.testId))) return;      // nothing the driver asked for
    const rec: DragRec = { ...this.base(p.samples), kind: 'drag', brake: p.brake, standing: p.standing, tests, results: all, samples, ...(fine ? { gpsOnly: Object.fromEntries(plain.map((r) => [r.testId, r.time])) } : {}) };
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
