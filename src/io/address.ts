/** The board's address, and the one its firmware used before 1.1.1 (the older GPS + IMU firmware still does). */
export const BOARD_URL = 'ws://192.168.77.1:81/', OLD_BOARD_URL = 'ws://192.168.4.1:81/';
/** Where the live picture comes from: the camera board. `said` is what its status line gives, when it does (the stand-in board). */
export const camUrl = (board: string, said: string) => said || (board === BOARD_URL ? 'ws://192.168.77.2:82/' : board.replace(/^(wss?:\/\/[^/:]+).*$/, '$1:82/'));
