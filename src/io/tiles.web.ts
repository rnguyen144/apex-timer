import { LAYERS, type Layer } from './layers';
export const tileStats = { pending: 0, failed: 0 };
export function tileUri(l: Layer, z: number, x: number, y: number): string | null {
  const n = 2 ** z;
  return y < 0 || y >= n ? null : LAYERS[l].url(z, ((x % n) + n) % n, y);
}
export function saveTiles(_l: Layer, _boxes: { z: number; x0: number; x1: number; y0: number; y1: number }[], _limit = 1500): number { return 0; }
export function clearTiles() {}
