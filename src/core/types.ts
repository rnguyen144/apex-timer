import type { Channels } from './cardata.ts';
import type { CarObd } from './obd.ts';
// Shared data types. Everything is SI (m, s, m/s) and degrees; units are applied only for display.

export interface Sample {
  t: number;       // GPS time, s, continuous (never jumps back)
  lat: number; lon: number;
  alt: number;     // m above sea level
  v: number;       // ground speed, m/s (Doppler)
  hdg: number;     // heading of motion, deg
  vd: number;      // vertical speed, m/s, positive DOWN; NaN when the source doesn't send it
  vn?: number; ve?: number;   // speed north and east, m/s, with sign; only live, from firmware 1.3
  hacc: number;    // m
  sacc: number;    // m/s
  sats: number;
  fix: number;     // 0 none, 1 = worked out from the motion sensor in a GPS gap, 2 = 2D, 3 = 3D
}

/** One thing to measure. Speeds in m/s, distances in m. from > to means braking. */
export type Test =
  | { id: string; kind: 'speed'; from: number; to: number; label: string; custom?: boolean }
  | { id: string; kind: 'dist'; from: number; dist: number; label: string; custom?: boolean };

export interface Result {
  testId: string; label: string; kind: 'speed' | 'dist';
  time: number;          // s (rollout already taken off when it applies)
  dist: number;          // m covered
  endSpeed: number;      // m/s at the end (trap speed for a distance)
  startSpeed: number;
  slope: number;         // % over the measured part, + = uphill
  tStart: number; tEnd: number;   // GPS time, s
  rollout: boolean;
  valid: boolean;
  why: string[];         // reasons it's not valid
}

export interface Weather { tempC: number; rh: number; hpa: number; daM: number; ratio: number; at: number; source: string }

export type LatLon = [number, number];
/** A timing line across the road, crossed in direction `dir` (deg). */
export interface Gate { a: LatLon; b: LatLon; dir: number }
export interface Track {
  id: string; name: string;
  closed: boolean;       // circuit; false = point to point (start and finish differ)
  start: Gate; finish: Gate | null;
  sectors: Gate[];
  outline?: LatLon[][];  // map geometry, if it came from OpenStreetMap
}

export interface Lap { n: number; t0: number; t1: number; time: number; sectors: number[]; dist: number; vmax: number; vmin: number; valid: boolean; why: string[] }

/** A video file. Its time x shows GPS time startWall + offset + x - wallOff of a recording. */
export interface Clip { uri: string; startWall: number; offset: number; dur: number; /** lined up by the camera's own GPS or motion sensor */ auto?: 'gps' | 'motion' }
interface RecBase {
  id: string; date: number;    // ms, wall clock at the first sample
  wallOff: number;             // wall clock (s) = sample.t + wallOff
  carId: string; carName: string; driver: string;
  note: string; source: string;
  mine: boolean;               // false = imported from someone else
  weather: Weather | null;
  video?: Clip | null;
  /** Values from the car during the recording, by channel. */
  ch?: Channels;
}
export interface DragRec extends RecBase { kind: 'drag'; brake: boolean; standing: boolean; tests: Test[]; results: Result[]; samples: Sample[];
  /** Times from the GPS alone, when `samples` were worked out with the motion sensor. */
  gpsOnly?: Record<string, number> }
export interface LapRec extends RecBase { kind: 'lap'; track: Track; laps: Lap[]; samples: Sample[]; /** Logged by itself, without the lap timer. */ auto?: boolean }
export type Rec = DragRec | LapRec;

export interface Car { id: string; name: string; year: string; power: string; weightKg: number; drive: string; tires: string; mods: string; photo: string; /** Shift light, rpm. */ redline?: number; obd?: CarObd }