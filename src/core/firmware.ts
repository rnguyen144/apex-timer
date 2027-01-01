// Which firmware a board has, and whether the one inside the app is newer.
export type Board = 'gps' | 'obd';
export const BOARD_NAME: Record<Board, string> = { gps: 'GPS board', obd: 'OBD board' };
const NAME: Record<Board, string> = { gps: 'apex', obd: 'obd' };
/** From here on a board can be updated over Wi-Fi. */
const FIRST: Record<Board, number[]> = { gps: [1, 0, 0], obd: [1, 3, 0] };

/** "apex-1.6.0" -> [1, 6, 0]; null for anything else, such as the older projects' firmware. */
export function versionOf(board: Board, fw: string): number[] | null {
  const m = new RegExp(`^${NAME[board]}-(\\d+)\\.(\\d+)\\.(\\d+)`).exec(fw);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const cmp = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** unknown: not one of ours; usb: too old to be updated over Wi-Fi; newer: the board is ahead of the app. */
export function compare(board: Board, has: string, ours: string): 'unknown' | 'usb' | 'update' | 'same' | 'newer' {
  const h = versionOf(board, has), o = versionOf(board, ours);
  if (!h || !o) return 'unknown';
  if (cmp(h, FIRST[board]) < 0) return 'usb';
  const c = cmp(h, o);
  return c < 0 ? 'update' : c > 0 ? 'newer' : 'same';
}
export const sameVersion = (board: Board, a: string, b: string) => { const x = versionOf(board, a), y = versionOf(board, b); return !!x && !!y && !cmp(x, y); };

/** Where a board takes its update. The GPS board: from the address of its stream; the OBD board says its own. '' = not known. */
export function updateUrl(board: Board, stream: string, ip: string): string {
  if (board === 'obd') return ip && ip !== '0' ? `http://${ip}/update` : '';
  const m = /^wss?:\/\/([^/:]+)(?::(\d+))?/.exec(stream);
  return m ? `http://${m[1]}${m[2] && m[2] !== '81' ? `:${m[2]}` : ''}/update` : '';
}
