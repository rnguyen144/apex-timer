// Files on the phone, in Documents/apex/. files.web.ts is the browser version used for testing.
// Only names are stored in recordings, never full paths: iOS moves the app folder on updates.
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const dir = new Directory(Paths.document, 'apex');
const at = (name: string) => {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, name);
};

export function readText(name: string): string | null {
  try { const f = at(name); return f.exists ? f.textSync() : null; } catch { return null; }
}
/** Written to a temporary file first, so a crash can't leave half a file. */
export function writeText(name: string, text: string) {
  const tmp = at(name + '.tmp'), f = at(name);
  tmp.create({ overwrite: true });
  tmp.writeSync(text);
  tmp.moveSync(f, { overwrite: true });
}
export function removeFile(name: string) { try { const f = at(name); if (f.exists) f.delete(); } catch {} }
export const fileUri = (name: string) => at(name).uri;
export function listFiles(): string[] { at('x'); return dir.list().filter((x) => x instanceof File).map((x) => x.name); }

/** Put a picked or recorded file into the app folder. Returns the stored name. */
export async function keepFile(uri: string, name: string, move = false): Promise<string> {
  const f = at(name);
  if (f.exists) f.delete();
  if (move) await new File(uri).move(f); else await new File(uri).copy(f);
  return name;
}

/** Read parts of a kept file; close() when done. */
export async function openPart(name: string) {
  const f = at(name), h = f.open(FileMode.ReadOnly);
  return { size: f.size ?? 0, read: async (from: number, n: number) => { h.offset = from; return h.readBytes(n); }, close: () => h.close() };
}

export async function shareText(name: string, text: string, mimeType: string) {
  const f = new File(Paths.cache, name);
  f.create({ overwrite: true });
  f.writeSync(text);
  await Sharing.shareAsync(f.uri, { mimeType });
}
export const shareUri = (uri: string, mimeType: string) => Sharing.shareAsync(uri, { mimeType });

export async function pickText(): Promise<{ name: string; text: string }[]> {
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  return Promise.all(r.assets.map(async (a) => ({ name: a.name, text: await new File(a.uri).text() })));
}
export async function pickVideo(from: 'photos' | 'files'): Promise<string | null> {
  if (from === 'photos') {
    const p = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
    return p.canceled ? null : p.assets[0].uri;
  }
  const r = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: true });
  return r.canceled ? null : r.assets[0].uri;
}

// ---- the log (log.ts), in a folder of its own. ASCII only, so a place in the file is also a place in the text.
const logs = new Directory(Paths.document, 'apexlogs');
export function appendLog(name: string, text: string) {
  if (!logs.exists) logs.create({ intermediates: true, idempotent: true });
  const f = new File(logs, name);
  if (!f.exists) f.create();
  f.writeSync(text, { append: true });
}
export function logList(): { name: string; size: number }[] { return logs.exists ? logs.list().filter((x) => x instanceof File).map((f) => ({ name: f.name, size: f.size ?? 0 })).sort((a, b) => (a.name < b.name ? -1 : 1)) : []; }
export function logPart(name: string, from: number, n: number): string {
  const h = new File(logs, name).open(FileMode.ReadOnly);
  try { h.offset = from; const b = h.readBytesSync(n), out: string[] = []; for (let i = 0; i < b.length; i += 4096) out.push(String.fromCharCode(...b.subarray(i, i + 4096))); return out.join(''); } finally { h.close(); }
}
export function removeLog(name: string) { try { new File(logs, name).delete(); } catch {} }
/** Names and sizes in bytes of the kept files. */
export function fileSizes(): { name: string; size: number }[] { at('x'); return dir.list().filter((x) => x instanceof File).map((f) => ({ name: f.name, size: f.size ?? 0 })); }
