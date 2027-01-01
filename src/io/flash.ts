// The firmware files inside the app, and sending one to a board. flash.web.ts is the browser version used for testing.
import { Asset } from 'expo-asset';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { BUNDLED } from '../core/bundled';
import type { Board } from '../core/firmware';

const FILES: Record<Board, number> = { gps: require('../../assets/firmware/gps.bin'), obd: require('../../assets/firmware/obd.bin') };
const dir = new Directory(Paths.document, 'apex');
const fileOf = (b: Board) => new File(dir, `firmware_${b}.bin`);
const whole = (b: Board) => { try { const f = fileOf(b); return f.exists && f.size === BUNDLED[b].size && f.info({ md5: true }).md5?.toLowerCase() === BUNDLED[b].md5; } catch { return false; } };

/** Makes sure the file is on the phone for good: on the board's Wi-Fi there is no internet to get it from. */
export async function fetchFirmware(b: Board): Promise<void> {
  if (whole(b)) return;
  const a = Asset.fromModule(FILES[b]);
  await a.downloadAsync();
  if (!a.localUri) throw new Error('The file did not arrive');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const f = fileOf(b);
  if (f.exists) f.delete();
  await new File(a.localUri).copy(f);
  if (!whole(b)) { a.downloaded = false; throw new Error('The file arrived damaged'); }
}

export async function sendFirmware(b: Board, url: string, onProgress: (part: number) => void, signal: AbortSignal): Promise<{ status: number; body: string }> {
  // in the foreground: iOS hands background uploads to another process, which may not reach the local network
  const r = await fileOf(b).upload(url, { httpMethod: 'POST', uploadType: UploadType.MULTIPART, fieldName: 'f', mimeType: 'application/octet-stream', sessionType: 'foreground', signal,
    onProgress: (p) => onProgress(Math.min(1, p.bytesSent / BUNDLED[b].size)) });
  return { status: r.status, body: r.body };
}
