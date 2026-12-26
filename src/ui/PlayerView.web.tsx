import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { PLAYER_PAGE, type PlayerMsg } from '../core/player';

export interface PlayerApi { call(fn: 'feed' | 'play' | 'loop' | 'halt', ...args: (string | number)[]): void }
export const PlayerView = forwardRef<PlayerApi, { base: string; onMsg: (m: PlayerMsg) => void }>(function PlayerView({ onMsg }, ref) {
  const f = useRef<HTMLIFrameElement>(null), on = useRef(onMsg);
  on.current = onMsg;
  useImperativeHandle(ref, () => ({ call: (fn, ...args) => { (f.current?.contentWindow as any)?.[fn]?.(...args); } }), []);
  useEffect(() => { const h = (e: MessageEvent) => { if (e.source === f.current?.contentWindow) try { on.current(JSON.parse(e.data)); } catch {} }; window.addEventListener('message', h); return () => window.removeEventListener('message', h); }, []);
  return <iframe ref={f} title="Live picture" srcDoc={PLAYER_PAGE} style={{ border: 0, width: '100%', height: '100%', background: '#000' }} />;
});
