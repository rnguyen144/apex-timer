// Browser stand-in for flash.ts, for testing on a PC.
import { Asset } from 'expo-asset';
import type { Board } from '../core/firmware';
const FILES: Record<Board, number> = { gps: require('../../assets/firmware/gps.bin'), obd: require('../../assets/firmware/obd.bin') };
const got: Partial<Record<Board, Blob>> = {};
export async function fetchFirmware(b: Board): Promise<void> { got[b] ??= await (await fetch(Asset.fromModule(FILES[b]).uri)).blob(); }
export function sendFirmware(b: Board, url: string, onProgress: (part: number) => void, signal: AbortSignal): Promise<{ status: number; body: string }> {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest(), f = new FormData();
    f.append('f', got[b]!, 'firmware.bin');
    x.open('POST', url);
    x.upload.onprogress = (e) => onProgress(e.loaded / e.total);
    x.onload = () => done({ status: x.status, body: x.responseText }); x.onerror = () => fail(new Error('Connection lost'));
    signal.onabort = () => { x.abort(); fail(new Error('Too slow')); };
    x.send(f);
  });
}
