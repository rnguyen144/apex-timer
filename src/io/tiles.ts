// Map tiles, kept on the phone once seen so maps work on the board's Wi-Fi (no internet).
import { Directory, File, Paths } from 'expo-file-system';
import { log } from './log';
import { LAYERS, MAX_ZOOM, type Layer } from './layers';

const dir = new Directory(Paths.document, 'tiles');
const ready = new Map<string, string>(), looked = new Map<string, number>(), queued = new Set<string>(), failed = new Map<string, number>();
const queue: { k: string; url: string }[] = [];
let running = 0, told = 0;
export const tileStats = { pending: 0, failed: 0 };

function pump() {
  while (running < 6 && queue.length) {
    const { k, url } = queue.pop()!;                    // newest first: what's on screen now
    running++;
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const f = new File(dir, k);
    File.downloadFileAsync(url, f, { idempotent: true })
      .then(() => { ready.set(k, f.uri); failed.delete(k); tileStats.failed = 0; })
      .catch((e) => { failed.set(k, Date.now()); tileStats.failed++; if (Date.now() - told > 10000) { told = Date.now(); log.add('tile', `${k} failed (${tileStats.failed} in a row): ${String(e?.message ?? e).slice(0, 200)}`); } try { if (f.exists) f.delete(); } catch {} })
      .finally(() => { running--; queued.delete(k); tileStats.pending = queue.length + running; pump(); });
  }
  tileStats.pending = queue.length + running;
}

const key = (l: Layer, z: number, x: number, y: number) => `${l}_${z}_${x}_${y}.jpg`;
function want(l: Layer, z: number, x: number, y: number, urgent: boolean): boolean {
  const k = key(l, z, x, y);
  if (queued.has(k) || Date.now() - (failed.get(k) ?? 0) < 30000) return false;
  queued.add(k);
  const item = { k, url: LAYERS[l].url(z, x, y) };
  if (urgent) queue.push(item); else queue.unshift(item);
  return true;
}

/** Address of the tile if it's on the phone; otherwise starts fetching it and returns null. */
export function tileUri(l: Layer, z: number, x: number, y: number): string | null {
  const n = 2 ** z;
  if (y < 0 || y >= n) return null;
  x = ((x % n) + n) % n;
  const k = key(l, z, x, y), have = ready.get(k);
  if (have) return have;
  // the map asks many times a second: look on the disk only now and then
  if (queued.has(k) || Date.now() - (looked.get(k) ?? 0) < 3000) return null;
  if (looked.size > 3000) looked.clear();
  looked.set(k, Date.now());
  const f = new File(dir, k);
  if (f.exists) { ready.set(k, f.uri); return f.uri; }
  if (want(l, z, x, y, true)) pump();
  return null;
}

/** Fetch a box of tiles for use without internet. Tile ranges are inclusive. Returns how many are on the way. */
export function saveTiles(l: Layer, boxes: { z: number; x0: number; x1: number; y0: number; y1: number }[], limit = 1500): number {
  let n = 0;
  for (const b of boxes) {
    if (b.z > MAX_ZOOM) continue;
    for (let x = b.x0; x <= b.x1; x++) for (let y = b.y0; y <= b.y1; y++) {
      if (n >= limit) break;
      if (!ready.has(key(l, b.z, x, y)) && !new File(dir, key(l, b.z, x, y)).exists && want(l, b.z, x, y, false)) n++;
    }
  }
  pump();
  return n;
}
export function clearTiles() { try { if (dir.exists) dir.delete(); } catch {} ready.clear(); looked.clear(); }
