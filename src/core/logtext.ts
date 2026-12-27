// The text format of the log: "<ms since the start of the file> <kind> <text>", one entry a line, plain ASCII.
//   <  a line from the board, as it came          P  a reading of the phone's own GPS, as JSON
//   A  what the app makes of it, once a second    everything else: things that happened
export const logName = (d: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `log_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.txt`; };
export const ascii = (s: string) => s.replace(/[\r\n]+/g, ' | ').replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
/** Short text for the state line: whole objects with their numbers cut to a sensible length. */
export const brief = (o: object) => JSON.stringify(o, (_, v) => (typeof v === 'number' ? (Number.isFinite(v) ? Number(v.toFixed(Math.abs(v) < 1000 ? 7 : 2)) : null) : v));
/** Which of the oldest files must go so that the rest fits. */
export function tooMuch(list: { name: string; size: number }[], cap: number): string[] {
  let sum = list.reduce((a, f) => a + f.size, 0);
  const out: string[] = [];
  for (const f of list.slice(0, -1)) { if (sum <= cap) break; out.push(f.name); sum -= f.size; }
  return out;
}
/** What was typed or pasted: an address at home (192.168.4.96, with or without the port), or the link for outside, https://name/#key. */
export function pcAddress(text: string, port: number): { base: string; key: string } | null {
  const m = /^(https?:\/\/)?([\w.-]+)(:\d+)?\/?(?:#([0-9a-f]{32,}))?$/i.exec(text.trim());
  if (!m) return null;
  const far = /^https:/i.test(m[1] ?? '');
  if (far) return m[4] ? { base: `https://${m[2]}${m[3] ?? ''}`, key: m[4] } : null;
  return m[4] ? null : { base: `http://${m[2]}${m[3] ?? `:${port}`}`, key: '' };          // a key never goes over an open connection
}
/** Addresses worth trying to find a PC in the same home network: the phone's own block first, then its neighbours (some routers use four). */
export function nearby(ip: string): string[] {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (!m || !(m[1] === '10' || (m[1] === '192' && m[2] === '168') || (m[1] === '172' && Number(m[2]) >= 16 && Number(m[2]) < 32)) || (m[1] === '192' && m[3] === '77')) return [];          // 192.168.77.x is the timer's own network
  const c = Number(m[3]), four = c & ~3, blocks = [c, ...[0, 1, 2, 3].map((i) => four + i).filter((x) => x !== c)];
  return blocks.flatMap((b) => Array.from({ length: 254 }, (_, i) => `${m[1]}.${m[2]}.${b}.${i + 1}`)).filter((x) => x !== ip);
}
