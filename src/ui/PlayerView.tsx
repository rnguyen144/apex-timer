// The live picture's web view. On the phone; PlayerView.web.tsx is the browser's.
import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { WebView } from 'react-native-webview';
import { PLAYER_PAGE, type PlayerMsg } from '../core/player';

export interface PlayerApi { call(fn: 'feed' | 'play' | 'loop' | 'halt', ...args: (string | number)[]): void }
export const PlayerView = forwardRef<PlayerApi, { base: string; onMsg: (m: PlayerMsg) => void }>(function PlayerView({ base, onMsg }, ref) {
  const w = useRef<WebView<object>>(null);
  useImperativeHandle(ref, () => ({ call: (fn, ...args) => w.current?.injectJavaScript(`window.${fn}&&window.${fn}(${args.map((a) => JSON.stringify(a)).join()});true;`) }), []);
  return <WebView<object> ref={w} source={{ html: PLAYER_PAGE, baseUrl: base }} originWhitelist={['*']} mixedContentMode="always" scrollEnabled={false} bounces={false} style={{ flex: 1, backgroundColor: '#000' }}
    onMessage={(e: { nativeEvent: { data: string } }) => { try { onMsg(JSON.parse(e.nativeEvent.data)); } catch {} }} onContentProcessDidTerminate={() => w.current?.reload()} />;
});
