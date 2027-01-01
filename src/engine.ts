// The live side of the app: GPS source -> drag detector / lap timer -> saved recordings.
// It runs whatever screen is open; screens read it several times a second.
import * as Speech from 'expo-speech';
import { OwnFirst } from './core/ownfirst';
import { group, isBmw, LONGEST, mixedDefs, ownDefs, singles, split, type Poll } from './core/obd';
import { broadcast, bytes, chosen, decode, fromCar, toCar, defsFor, dtcs, plan, pollText, sum, supported, vinOf, own, type CarObd, type Def } from './core/obd';
import { CarData, parseCar } from './core/cardata';
import { MAPACHE, MAPACHE_POLLS } from './core/mapache';
import { AutoFilm, CamLink } from './core/camera';
import { BOOSTED, findGears, gearOf, wheelPower } from './core/channels';
import { alarm, ALARMS, BASE, DASH, WORKED } from './core/live';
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
import { brief } from './core/logtext';
import { db, newId } from './io/db';
import { log } from './io/log';
import { pc } from './io/pc';
import { tileStats } from './io/tiles';
import { mapSeen } from './ui/MapView';
import { fetchWeather } from './io/online';
import { orbits } from './io/orbits';
import { BoardSource, DemoSource, MapacheSource, PhoneSource, type Source, type SourceKind } from './io/sources';

export const FREE: Track = { id: '', name: 'Free drive', closed: true, start: makeGate(0, 0, 0, 1), finish: null, sectors: [] };
const IMU_KEEP = 200;       // s of motion readings kept, for the longest run
const RAW_MAX = 220000;     // lines of a raw recording: over half an hour, some 13 MB
const DRIVE = { start: 3, step: 0.08, rest: 120, gap: 30, max: 3600, min: 200 };      // logging drives: m/s, s, s, s, s, m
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

  // car
  readonly car = new CarData();         // from the OBD board
  readonly base = new CarData();        // from GPS and sensor, for the live charts
  scanning = false;
  /** The OBD board has the old Mapache firmware: seven values, and no questions. */
  fixedCar = false;
  private carKey = ''; private carSent = 0; private carText = ''; private scanned = '';
  // the drive being logged by itself
  drive: { id: string; samples: Sample[]; rest: number; saved: number } | null = null;
  private lead: Sample[] = [];          // the seconds before it
  private warned: Record<string, number> = {};

  // GoPro, through the camera board
  readonly cam = new CamLink((l) => this.source?.send(l));
  camOpen = 0;                          // screens showing that need it
  runsOpen = false;                     // the runs screen shows
  private film = new AutoFilm();
  private camTimer = setInterval(() => this.camTick(), 500);

  // the log: once a second what the app makes of the readings
  private logTimer = setInterval(() => this.logState(), 1000);
  private logged = { err: '', at: 0 };
  private logState() {
    const l = this.last, n = this.nav, d = this.det.state, lag = log.takeLag(), now = Date.now();
    if (this.error !== this.logged.err) { this.logged.err = this.error; if (this.error) log.add('error', this.error); }
    if (!this.source && lag < 300 && now - this.logged.at < 30000) return;
    this.logged.at = now;
    const p = this.pos, m = now - mapSeen.at < 1500 ? { z: mapSeen.z, at: [mapSeen.lat, mapSeen.lon], layer: mapSeen.layer, follows: mapSeen.follows, tiles: mapSeen.tiles, wanted: mapSeen.wanted, traces: mapSeen.traces } : undefined;
    log.add('A', brief({ src: this.source?.kind, st: this.source?.state, age: now - this.lastAt, hz: this.hz, fix: l?.fix, sats: l?.sats, err: this.posError, v: this.speed, gps: l && [l.lat, l.lon, l.v], pos: p.at, still: p.still, stray: p.wander, hdg: p.hdg,
      trail: [this.trail.version, this.trail.chunks.length, this.trail.tail.pts.length], g: this.g, imu: this.imuOn, fused: this.fused, parked: n.still, mount: [n.mount.progress, n.mount.ready], delay: n.latency, det: d, armed: this.armed, lap: this.lap ? [this.lap.laps.length, this.lap.running] : undefined,
      drive: this.drive?.samples.length, car: this.car.linked ? [this.car.status.state, this.car.status.rate] : undefined, cam: this.cam.linked ? [this.cam.status.state, this.cam.status.view, this.cam.status.rec] : undefined, map: m, dl: [tileStats.pending, tileStats.failed], lag }));
  }

  constructor() { db.sub(() => this.setCar()); pc.start(); }

  /** When the app opens: the same as last time. */
  resume() { if (!this.source && db.settings.source) this.connect(db.settings.source); }

  connect(kind: SourceKind) {
    this.disconnect();
    log.add('source', kind);
    this.fixedCar = kind === 'mapache';
    if (kind === 'board' || kind === 'phone' || kind === 'mapache') { if (db.settings.source !== kind) db.set({ source: kind }); }
    this.car.clear(); this.cam.clear(); this.base.clear(); this.base.setDefs([...BASE], []); this.carKey = ''; this.scanned = ''; this.own.reset(); this.size.clear(); this.tried.clear(); this.ones = []; this.lead = []; this.setCar();
    this.det.reset();
    this.trail.clear(); this.pos.reset(); this.fixT = NaN; this.recent = []; this.times = []; this.last = null; this.wallOff = NaN; this.live = [];
    this.dropImu();
    this.nav.latency = db.settings.latency;
    void orbits.refresh();
    const on = (s: Sample, us?: number) => this.onSample(s, us);
    this.source = kind === 'board' ? new BoardSource(db.settings.url, on, (us, a, g) => this.onImu(us, a, g), (l) => this.onCar(l), () => { void this.aid(); }) : kind === 'phone' ? new PhoneSource(on) : kind === 'mapache' ? new MapacheSource(on, (l) => this.onCar(l), () => this.pollHz) : new DemoSource(kind, on, (l) => this.onCar(l));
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
  /** The user's own wish: don't come back by itself next time. */
  leave() { this.disconnect(); if (db.settings.source) db.set({ source: '' }); }
  disconnect() { if (this.lap) this.stopLaps(); this.endDrive(); this.det.finish(); this.source?.stop(); this.source = null; this.det.reset(); }
  get fresh() { return !!this.last && Date.now() - this.lastAt < 1500; }
  /** Readings from the motion sensor are coming in. */
  get imuOn() { return db.settings.imu && Date.now() - this.imuAt < 1000 && this.clock.ok; }
  /** GPS and sensor together drive the speed on screen. */
  get fused() { return this.imuOn && this.nav.ready && this.nav.age < 1; }
  /** Speed to show. */
  get speed() { return this.imuOn && this.nav.still ? 0 : this.fused ? this.nav.speed : this.last?.v ?? NaN; }
  /** Forward and rightward g to show, from the sensor when it can, else from the GPS readings. */
  get g(): { lon: number; lat: number } | null {
    if (this.fused) return { lon: this.nav.gLon, lat: -this.nav.gLat };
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
    if (us !== undefined && this.clock.feed(us, s.t)) this.dropImu(), this.clock.feed(us, s.t);
    if (us !== undefined && db.settings.imu) {
      this.nav.feedGps(s);
      if (this.imuOn) {
        this.saveMount();
        if (this.nav.still) s = { ...s, v: 0, vn: 0, ve: 0, vd: Number.isNaN(s.vd) ? NaN : 0 };         // the sensor knows better than a wandering GPS
        else if (s.fix < 3) s = this.nav.bridge(s) ?? s;
      }
    }
    if (s.fix >= 3 && s.hacc < 50 && now - (db.settings.place?.at ?? 0) > 600e3) db.set({ place: { lat: s.lat, lon: s.lon, at: now } });
    if (this.last && s.t < this.last.t) { this.det.reset(); this.trail.clear(); this.pos.reset(); this.fixT = NaN; this.recent = []; this.times = []; this.wallOff = NaN; if (this.lap) this.stopLaps(); this.endDrive(); this.base.clear(); this.base.setDefs([...BASE], []); }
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
    this.feedBase(s);
    try {
      if (this.lap) this.lap.feed(s);
      else { this.feedDrive(s); if (this.armed) this.feedDrag(s); }
    } catch (e: any) { this.error = String(e?.message ?? e); }
  }

  // ---- values
  private feedBase(s: Sample) {
    const g = this.g, at = Date.now(), put = (id: string, v: number) => { if (Number.isFinite(v)) this.base.put(DEF[id], v, s.t, at); };
    put('sats', s.sats); put('hacc', this.posError); put('sacc', s.sacc);
    if (s.fix < 1) return;
    const v = this.speed; put('speed', v); put('alt', s.alt); if (s.v > 1) put('hdg', s.hdg);
    if (g) { put('glon', g.lon); put('glat', g.lat); put('power', wheelPower([{ ...s, v }], [g.lon], db.car.weightKg)[0]); }
    const rpm = this.rpm, gears = db.car.obd?.gears;
    if (gears?.length && Number.isFinite(rpm)) put('gear', gearOf(rpm, v, gears));
    const map = this.car.get('map'); if (Number.isFinite(map)) { const b = this.car.get('baro'), x = map - (Number.isFinite(b) ? b : 101); if (x > BOOSTED || this.base.now.has('boost')) put('boost', x); }
    const lam = [this.car.get('lam1'), this.car.get('lam1b')].find(Number.isFinite); if (lam !== undefined) put('afr', lam * 14.7);
    for (const id in ALARMS) if (alarm(id, this.car.get(id), rpm) && at - (this.warned[id] ?? 0) > 60000) { this.warned[id] = at; this.say(ALARMS[id].say); }
    const rear = (x: string) => own(x).map((id) => this.car.get(id)).find(Number.isFinite) ?? NaN;
    if (v > 3) put('slipr', ((rear('wrl') + rear('wrr')) / 2 / v - 1) * 100);
  }
  get rpm() { const x = this.car.get('rpm'); return Number.isFinite(x) ? x : this.car.get('p987.rpm'); }
  private of(id: string) { return id in DEF ? this.base : this.car; }
  value(id: string) { return this.of(id).get(id); }
  tail(id: string, secs: number) { return this.of(id).tail(id, secs); }
  peak(id: string) { return this.of(id).max.get(id) ?? null; }
  resetPeaks() { this.car.resetPeaks(); this.base.resetPeaks(); }
  /** Everything the live screen can show right now. */
  get liveDefs(): Def[] {
    const has = (id: string) => this.base.now.has(id);
    return [...BASE, ...WORKED.filter((d) => has(d.id)), ...this.car.list];
  }
  get dash(): string[] { const d = this.liveDefs, ok = (id: string) => d.some((x) => x.id === id && (id in DEF || this.car.now.has(id))); return db.settings.dash.length ? db.settings.dash : (this.fixedCar ? ['carspeed', 'throttle', 'load', 'map', 'boost', 'coolant', 'iat', 'glon', 'glat'] : DASH).filter(ok).slice(0, 9); }

  // ---- car: the board asks, the app says what
  private setCar() {
    const o = db.car.obd, key = db.car.id + JSON.stringify([o?.profile, o?.pids, o?.chans, o?.custom, o?.single, o?.std, db.settings.poll, this.ownOnly, this.own.mixed, [...this.size]]);
    if (key === this.carKey) return;
    this.carKey = key;
    if (this.fixedCar) { this.car.setDefs(MAPACHE, MAPACHE_POLLS); return; }
    const hz = db.settings.poll;
    if (this.ownOnly) {
      const defs = ownDefs(o), polls = this.polls = group((this.ones = plan(defs, o, hz)), this.size, this.car.good, this.car.len);
      this.car.setDefs(defs, polls); this.std = o?.std ?? broadcast(''); this.carText = pollText(polls); this.carSent = 0;
      return;
    }
    const defs = this.bmw ? mixedDefs(o) : chosen(o), polls = this.polls = plan(defs, o, hz);
    this.car.setDefs(defs, polls);
    // before the car has said what it supports, ask only for what practically every car has
    this.std = o?.std ?? (this.bmw ? broadcast('') : '');
    this.carText = toCar(pollText(o?.pids ? polls : plan(defs.filter((d) => ['rpm', 'throttle', 'coolant', 'iat'].includes(d.id) || d.tx !== '0'), o, hz)), this.std);
    this.carSent = 0;
  }
  private carTime = (us: number) => (this.fixedCar || this.source?.kind.startsWith('demo') ? us / 1e6 : this.clock.ok ? this.clock.at(us, this.nav.latency) : NaN);
  /** A BMW answers its own questions or the standard ones: its own come first, which bring the standard values too. */
  readonly own = new OwnFirst();
  polls: Poll[] = [];
  get bmw() { return !this.fixedCar && isBmw(db.car.obd?.profile); }
  get ownOnly() { return this.bmw && !this.own.mixed; }
  /** How many questions each computer gets in one, and up to how many that was tried out (Infinity: no more than that works). */
  private size = new Map<string, number>(); private tried = new Map<string, number>(); private trying = false;
  /** The questions one by one, before they are put together. */
  private ones: Poll[] = [];
  private bmwStep() {
    const was = this.own.mixed;
    this.own.step(Date.now(), this.car.status.state === 'ok', this.car.heard.get('6F112') ?? NaN);
    // answers, but refuses the question for rpm: then the standard ones are needed after all
    if (this.ownOnly && Date.now() - (this.car.heard.get('6F112') ?? 0) < 3000 && this.polls.some((p) => p.req === '224807') && this.car.dead.has('6F112/224807')) this.own.mixed = true;
    if (this.own.mixed !== was) { log.add('car', this.own.mixed ? 'engine computer silent: standard questions' : 'asking BMW\'s own questions only'); this.setCar(); }
    for (const p of this.polls) {
      const n = singles(p.req).length, m = this.car.misses.get(`${p.tx}/${p.req}`);
      // refused, or silent time after time while the same computer answers others. One lost answer is no reason: cars have short breaks.
      if (n < 2 || !m || !(m.refused || (m.n >= 3 && (this.car.heard.get(p.tx) ?? 0) > m.at))) continue;
      this.size.set(p.tx, n - 1); this.tried.set(p.tx, Infinity);
      log.add('car', `${p.tx} doesn't take ${p.req} (${m.refused ? 'refused' : 'silent'}): ${n - 1} at once`); this.setCar(); break;
    }
    if (this.ownOnly && this.car.on && !this.trying) void this.tune();
  }
  /** Try out how many questions in one bring the most values a second, for each computer. */
  private async tune() {
    for (const tx of this.car.heard.keys()) {
      const mine = this.ones.filter((p) => p.tx === tx && /^22.{4}$/.test(p.req)), key = (p: Poll) => `${tx}/${p.req}`, list = mine.filter((p) => this.car.good.has(key(p)));
      if (!mine.every((p) => this.car.good.has(key(p)) || this.car.dead.has(key(p)))) continue;         // not before each had its turn
      const top = Math.min(list.length, Math.floor((this.car.status.long - 1) / 2)), steps = [1, 2, 3, 4, 6, 8, 11].filter((n) => n <= top);
      if (steps.length < 2 || (this.tried.get(tx) ?? 0) >= steps[steps.length - 1]) continue;
      this.trying = true; this.tried.set(tx, steps[steps.length - 1]);
      let best = 1, speed = 0; const said: string[] = [], source = this.source;
      for (const n of steps) {
        const part = list.slice(0, n), req = '22' + part.map((p) => p.req.slice(2)).join(''), ms: number[] = [];
        if (n > 2 && part.reduce((s, p) => s + 2 + (this.car.len.get(key(p)) ?? 2), 1) > LONGEST) break;
        let no = '';
        for (let k = 0; k < 7 && ms.length < 5; k++) {
          const [b, took] = await this.askTimed(tx, mine[0].rx, req);
          if (this.source !== source) { this.trying = false; return; }
          if (b && split(req, b, (q) => this.car.len.get(`${tx}/${q}`)).length === n) ms.push(took);
          else { no = b ? b.slice(0, 3).map((x) => x.toString(16).padStart(2, '0')).join('') : 'silent'; if (b?.[0] === 0x7f && b[2] !== 0x21 && b[2] !== 0x22) break; }
        }
        if (ms.length < 3) { said.push(`${n}: ${no}`); this.tried.set(tx, Infinity); break; }
        ms.sort((a, b) => a - b);
        // the board's firmware 1.1 doesn't say how long it took; two in one took as long as one in every car seen
        const mid = Number.isFinite(ms[0]) ? ms[ms.length >> 1] : 20, v = n / mid;
        said.push(`${n}: ${mid} ms`);
        if (v > speed * 1.1) { best = n; speed = v; }
      }
      log.add('car', `at once ${tx} ${said.join(', ')} -> ${best}`);
      if (best !== (this.size.get(tx) ?? 1)) { this.size.set(tx, best); this.setCar(); }
      this.trying = false;
      return;
    }
  }
  /** Where standard questions go when the engine computer doesn't take them itself. */
  private std = '';
  private onCar(l: string) {
    if (l.startsWith('# cam')) { this.cam.line(l); return; }
    if (l[0] === 'O') { this.car.line(fromCar(l, this.std), this.carTime); return; }
    if (!l.includes(' fw=')) return;
    parseCar(l, this.car.status);
    if (this.fixedCar) return;
    if (this.bmw) this.bmwStep();
    const now = Date.now(), want = sum(this.carText);
    if (this.car.status.cfg !== want && now - this.carSent > 2500) { this.carSent = now; this.source?.send(`XP${want};${this.carText}\n`); }
    if (this.car.status.state === 'ok' && !this.ownOnly && !db.car.obd?.pids && this.scanned !== db.car.id && !this.scanning) { this.scanned = db.car.id; void this.scan(); }
  }
  /** How often to read the car, times a second; 0 = as often as possible. */
  get pollHz() { return db.settings.poll ?? (this.fixedCar ? 10 : 0); }
  setPoll(hz: number) { db.set({ poll: hz }); }
  /** Times a second the old board's values really arrive; 0 when it sends them by itself. */
  get pageHz() { return this.source instanceof MapacheSource ? this.source.hz : 0; }
  /** One question to the car; null = no answer. */
  async ask(tx: string, rx: string, req: string, ms = 1800): Promise<number[] | null> { return (await this.askTimed(tx, rx, req, ms))[0]; }
  /** The same, and how long the car took, ms; NaN when the board doesn't say. */
  private async askTimed(tx: string, rx: string, req: string, ms = 1800): Promise<[number[] | null, number]> {
    const s = this.source;
    if (!s || !this.car.linked || this.fixedCar) return [null, NaN];
    return new Promise((done) => {
      const end = (b: number[] | null, took = NaN) => { clearTimeout(t); if (this.car.onAnswer === on) this.car.onAnswer = null; done([b, took]); }, t = setTimeout(() => end(null), ms);
      const on = (x: string, q: string, b: number[] | null, took: number) => { if (x === tx && q === req) end(b, took); };
      this.car.onAnswer = on;
      s.send(`XQ${toCar(`${tx},${rx},`, this.std)}${req}\n`);
    });
  }
  /** Find out what this car can tell. */
  async scan(): Promise<string> {
    if (this.scanning) return '';
    if (this.fixedCar) return 'The old firmware can\'t ask the car questions.';
    if (!this.car.on) return 'The car doesn\'t answer yet. Is the ignition on?';
    this.scanning = true;
    const id = db.car.id;
    try {
      const pids: string[] = [];
      for (const p of ['00', '20', '40', '60']) {
        let b = (await this.ask('0', '0', '01' + p)) ?? (await this.ask('0', '0', '01' + p));
        // some cars (BMW) only answer what is asked of everyone
        if (!b && p === '00' && !this.std) { this.std = broadcast(this.car.status.bus); b = (await this.ask('0', '0', '0100')) ?? (await this.ask('0', '0', '0100')); if (!b) this.std = ''; }
        if (!b) { if (p === '00') return 'The car didn\'t say what it supports. Try again.'; break; }
        pids.push(...supported(b));
        if (!pids.includes((parseInt(p, 16) + 32).toString(16).toUpperCase())) break;
      }
      const two = pids.filter((p) => ['0C', '0D', '11', '05'].includes(p)).slice(0, 2), b = two.length === 2 ? await this.ask('0', '0', '01' + two.join('')) : null;
      const both = !!b && b[0] === 0x41 && b.length > 5 && b[1] === parseInt(two[0], 16) && b.slice(3).includes(parseInt(two[1], 16));
      const v = this.std ? null : await this.ask('0', '0', '0902'), vin = v ? vinOf(v) : '';
      const c = db.cars.find((x) => x.id === id);
      if (c) db.saveCar({ ...c, obd: { ...c.obd, pids, single: !both, ...(this.std ? { std: this.std } : {}), ...(vin ? { vin } : {}) } });
      return '';
    } finally { this.scanning = false; }
  }
  /** Fault codes: stored, not yet confirmed, permanent. null = the car gave no answer to that. */
  async faults(): Promise<{ stored: string[] | null; pending: string[] | null; permanent: string[] | null }> {
    const get = async (r: string) => { const b = await this.ask('0', '0', r, 2500); return b && b[0] === (bytes(r)![0] | 0x40) ? dtcs(b) : null; };
    return { stored: await get('03'), pending: await get('07'), permanent: await get('0A') };
  }
  saveObd(p: Partial<CarObd>) { db.saveCar({ ...db.car, obd: { ...db.car.obd, ...p } }); }
  get allDefs(): Def[] { return defsFor(db.car.obd); }
  private learnGears(r: Rec) {
    const rpm = r.ch?.rpm ?? r.ch?.['p987.rpm'];
    if (!rpm || db.car.obd?.gears || r.carId !== db.car.id) return;
    const g = findGears(rpm, r.samples);
    if (g) this.saveObd({ gears: g });
  }

  // ---- every drive is logged by itself
  private feedDrive(s: Sample) {
    if (!db.settings.autoLog) { if (this.drive) this.endDrive(); return; }
    if (s.fix < 1) return;
    const d = this.drive, list = d ? d.samples : this.lead, p = list[list.length - 1];
    if (p && s.t - p.t < DRIVE.step) return;
    if (!d) {
      this.lead.push(s);
      while (s.t - this.lead[0].t > 5) this.lead.shift();
      if (s.v > DRIVE.start && p && p.v > DRIVE.start && s.fix >= 3) { this.drive = { id: newId(), samples: this.lead, rest: NaN, saved: Date.now() }; this.lead = []; this.keepCar(); }
      return;
    }
    if (s.t - p.t > DRIVE.gap || s.t - d.samples[0].t > DRIVE.max) { this.endDrive(); return; }
    d.samples.push(s);
    if (s.v > 0.5) { d.rest = NaN; if (Date.now() - d.saved > 900e3) this.saveDrive(d); return; }
    if (Number.isNaN(d.rest)) d.rest = s.t;
    if (s.t - d.rest > DRIVE.rest) this.endDrive();
    else if (s.t - d.rest > 8 && Date.now() - d.saved > 150e3) this.saveDrive(d);         // saving takes a moment, so while standing
  }
  private keepCar() { this.car.keep(Math.min(this.drive?.samples[0].t ?? Infinity, this.lap?.samples[0]?.t ?? (this.lap ? this.last?.t ?? Infinity : Infinity)) - 5); }
  private saveDrive(d: NonNullable<Engine['drive']>): LapRec | null {
    d.saved = Date.now();
    let s = d.samples, m = 0;
    if (!Number.isNaN(d.rest)) s = s.filter((x) => x.t < d.rest + 5);
    for (let i = 1; i < s.length; i++) m += ((s[i].v + s[i - 1].v) / 2) * (s[i].t - s[i - 1].t);
    if (m < DRIVE.min || s.length < 20) return null;
    const rec: LapRec = { ...this.base_(s), id: d.id, kind: 'lap', auto: true, track: FREE, laps: [], samples: [...s], ch: this.car.slice(s[0].t, s[s.length - 1].t, 0.09) };
    this.keep(rec); this.learnGears(rec);
    return rec;
  }
  endDrive(): LapRec | null { const d = this.drive; this.drive = null; if (!d) return null; const r = this.saveDrive(d); this.keepCar(); return r; }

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
  arm(on: boolean) { log.add('arm', String(on)); this.armed = on; this.det.finish(); this.det.reset(); this.live = []; }

  private onPull(p: Pull) {
    const tests = db.allTests, fine = this.refined(p.samples), of = (s: Sample[]) => analyze(s, tests.filter((t) => isBrake(t) === p.brake), { rollout: db.settings.rollout });
    const plain = of(p.samples), all = fine ? of(fine.samples) : plain, samples = fine?.samples ?? p.samples;
    if (fine && !p.brake && Math.abs(fine.latency - this.nav.latency) > 0.001) {              // the true GPS delay, a little better with every run
      this.nav.latency += 0.4 * (fine.latency - this.nav.latency); db.set({ latency: this.nav.latency });
    }
    log.add('run', JSON.stringify({ brake: p.brake, standing: p.standing, n: p.samples.length, fused: !!fine, times: Object.fromEntries(all.map((r) => [r.testId, r.time])), gps: Object.fromEntries(plain.map((r) => [r.testId, r.time])) }));
    if (!all.some((r) => db.settings.tests.includes(r.testId))) return;      // nothing the driver asked for
    const rec: DragRec = { ...this.base_(p.samples), kind: 'drag', brake: p.brake, standing: p.standing, tests, results: all, samples, ch: this.car.slice(samples[0].t, samples[samples.length - 1].t), ...(fine ? { gpsOnly: Object.fromEntries(plain.map((r) => [r.testId, r.time])) } : {}) };
    this.keep(rec);
    this.lastRun = rec; this.learnGears(rec);
    if (p.brake) { const r = all.find((x) => db.settings.tests.includes(x.testId))!; this.say(`${spoken(r.label)}, ${r.time.toFixed(2)} seconds`); }
  }

  private base_(s: Sample[]) {
    const c = db.car, w = db.settings.weather;
    return { id: newId(), date: Math.round((s[0].t + this.wallOff) * 1000), wallOff: this.wallOff, carId: c.id, carName: c.name, driver: db.settings.driver, note: '',
             source: this.source?.name ?? '', mine: true, video: null, weather: w && Date.now() - w.at < 3 * 3600e3 ? w : null };
  }
  private keep(r: Rec) { try { db.save(r); this.error = ''; } catch (e: any) { this.error = 'Could not save: ' + String(e?.message ?? e); } }

  // ---- laps
  startLaps(track: Track | null) {
    if (this.lap) this.stopLaps();
    this.endDrive();
    this.det.finish(); this.det.reset(); this.live = [];
    this.lap = new LapTimer(track ?? FREE, (e) => this.onLap(e));
    this.lapStarted = this.lapSaved = Date.now(); this.lapId = newId(); this.keepCar();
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
    this.lap = null; this.keepCar();
    return lt && lt.samples.length >= 20 ? this.saveLaps(lt) : null;
  }
  private saveLaps(lt: LapTimer): LapRec {
    const rec: LapRec = { ...this.base_(lt.samples), id: this.lapId, kind: 'lap', track: lt.track, laps: [...lt.laps], samples: [...lt.samples], ch: this.car.slice(lt.samples[0].t, lt.samples[lt.samples.length - 1].t) };
    this.keep(rec); this.learnGears(rec);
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
    log.add('lap', JSON.stringify(e).slice(0, 400));
    if (e.type === 'start') this.lapMsg = 'Lap started';
    else if (e.type === 'sector') { this.lapMsg = `Sector ${e.sector! + 1}: ${e.time!.toFixed(2)}${e.best ? ' (best)' : ''}`; if (Number.isFinite(this.lap?.delta ?? NaN)) this.say(`${signed(this.lap!.delta, 1).replace('+', 'plus ').replace('-', 'minus ')}`); }
    else { this.lapMsg = `Lap ${e.lap!.n}: ${lapTime(e.lap!.time)}${best ? ' (best)' : ''}`; this.say(`${best ? 'Best lap. ' : ''}${spokenLap(e.lap!.time)}`); }
    // a crash or a flat battery then costs a minute at most
    if (e.type === 'lap' && this.lap && Date.now() - this.lapSaved > 60000) { const lt = this.lap; setTimeout(() => { if (this.lap === lt) this.saveLaps(lt); }, 0); }
  }

  // ---- GoPro
  gopro(on: boolean) { this.cam.cmd(on ? 'rec1' : 'rec0'); }
  private camTick() {
    const c = this.cam, s = db.settings, m = s.camAuto;
    if (!this.source) return;
    const runs = this.runsOpen && this.armed && !this.lap;
    if (c.linked && c.status.state !== 'unpaired') {
      const r = this.film.feed(Date.now() / 1000, { mode: m, runs, det: this.fresh ? this.det.state : '', lap: !!this.lap, drive: !!this.drive, rec: c.status.rec });
      if (r !== null) this.gopro(!!r);
    }
    c.tick(this.camOpen > 0 || c.status.rec || s.camKeep || (m === 'timing' && (runs || !!this.lap)) || (m === 'drive' && (!!this.drive || !!this.lap)));
  }

  // ---- other
  say(text: string) { log.add('say', text); if (db.settings.voice) try { Speech.speak(text, { rate: 1.05 }); } catch {} }
  async updateWeather(lat?: number, lon?: number) {
    const s = this.last;
    const la = lat ?? s?.lat, lo = lon ?? s?.lon;
    if (la === undefined || lo === undefined) throw new Error('No position yet');
    const w = await fetchWeather(la, lo);
    db.set({ weather: w });
    return w;
  }
  dispose() { clearInterval(this.camTimer); clearInterval(this.logTimer); this.disconnect(); }
}

const DEF: Record<string, Def> = Object.fromEntries([...BASE, ...WORKED].map((d) => [d.id, d]));
const spoken = (l: string) => l.replace('-', ' to ').replace('1/4 mile', 'quarter mile').replace('1/8 mile', 'eighth mile').replace('1/2 mile', 'half mile').replace(/ ft$/, ' foot').replace(/ (mph|km\/h)$/, '');
const spokenLap = (s: number) => { const n = Math.round(s * 100), m = Math.floor(n / 6000); return `${m ? `${m} ${((n % 6000) / 100).toFixed(2)}` : (n / 100).toFixed(2)}`; };

// Fast Refresh re-runs this file after an edit: shut the old engine down first.
const g = globalThis as any;
g.__apexEngine?.dispose();
export const engine: Engine = (g.__apexEngine = new Engine());
