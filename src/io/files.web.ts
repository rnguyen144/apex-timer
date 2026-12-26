// Browser stand-in for files.ts (localStorage), for looking at the app on a PC.
const P = 'apex/';
export const readText = (name: string): string | null => localStorage.getItem(P + name);
export const writeText = (name: string, text: string) => localStorage.setItem(P + name, text);
export const removeFile = (name: string) => localStorage.removeItem(P + name);
export const listFiles = (): string[] => Object.keys(localStorage).filter((k) => k.startsWith(P)).map((k) => k.slice(P.length));
export const fileUri = (name: string) => localStorage.getItem(P + name) ?? name;
export async function keepFile(uri: string, name: string, _move = false) { localStorage.setItem(P + name, uri); return name; }

export async function openPart(name: string) {
  const b = await (await fetch(fileUri(name))).blob();
  return { size: b.size, read: async (from: number, n: number) => new Uint8Array(await b.slice(from, from + n).arrayBuffer()), close: () => {} };
}

export async function shareUri(uri: string, _mime: string, name = 'apex') {
  const a = document.createElement('a');
  a.href = uri; a.download = name; a.click();
}
export async function shareText(name: string, text: string, mimeType: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  await shareUri(url, mimeType, name);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function pick(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((done) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.onchange = () => done([...(i.files ?? [])]);
    i.oncancel = () => done([]);
    i.click();
  });
}
export async function pickText() { return Promise.all((await pick('*/*', true)).map(async (f) => ({ name: f.name, text: await f.text() }))); }
export async function pickVideo(_from: 'photos' | 'files') { const [f] = await pick('video/*', false); return f ? URL.createObjectURL(f) : null; }
