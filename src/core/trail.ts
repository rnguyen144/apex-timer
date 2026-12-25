// The line behind the car on the live map. Points are added by distance, not by time, so a parked car
// adds none, and older parts are finished chunks that never change, so the map draws each only once.
import type { LatLon } from './types.ts';
import { distM } from './geo.ts';

export interface TrailChunk { pts: LatLon[]; v: number[] }
const CHUNK = 150, MAX_CHUNKS = 24;       // 3600 points at most

export class Trail {
  chunks: TrailChunk[] = [];              // finished; each starts at the last point of the one before
  tail: TrailChunk = { pts: [], v: [] };
  vmax = 0;
  /** Goes up whenever something was added or cleared. */
  version = 0;

  clear() { this.chunks = []; this.tail = { pts: [], v: [] }; this.vmax = 0; this.version++; }
  /** Break the line, after the signal was lost. */
  gap() { if (this.tail.pts.length) this.finish(false); }

  add(p: LatLon, v: number) {
    const { pts } = this.tail, q = pts[pts.length - 1];
    if (q && distM(q, p) < Math.max(1.5, Math.min(12, v * 0.25))) return;     // four a second at speed
    pts.push(p); this.tail.v.push(v);
    if (v > this.vmax) this.vmax = v;
    this.version++;
    if (pts.length >= CHUNK) this.finish(true);
  }
  private finish(join: boolean) {
    const t = this.tail, n = t.pts.length;
    this.chunks = [...this.chunks, t];
    this.tail = join ? { pts: [t.pts[n - 1]], v: [t.v[n - 1]] } : { pts: [], v: [] };
    if (this.chunks.length > MAX_CHUNKS) this.chunks = this.chunks.slice(-MAX_CHUNKS);
    this.version++;
  }
}
