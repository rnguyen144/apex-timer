// The GoPro through the camera board: pairing, recording, and its live picture.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { engine } from '../engine';
import { db } from '../io/db';
import { camUrl } from '../io/address';
import { base64, type PlayerInfo, type PlayerMsg } from '../core/player';
import { SAMPLE, SAMPLE_SECS } from '../core/sample';
import { lapTime } from '../core/units';
import { PlayerView, type PlayerApi } from '../ui/PlayerView';
import { Btn, C, Card, confirm, Page, Row, Seg, Stat, T, Toggle, useNav, useTick, VisibleCtx } from '../ui/kit';
import { useDb } from '../ui/parts';
import { liveOverlay, OverlayView } from './Video';

const hm = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
export function camText(): { text: string; color: string } {
  const c = engine.cam, s = c.status;
  if (!c.linked) return { text: 'No camera board', color: C.dim };
  if (s.state === 'ready') return s.rec ? { text: `Recording ${lapTime(c.dur, 0)}`, color: C.bad } : { text: s.hot ? 'Connected, but too hot' : 'Connected', color: s.hot ? C.warn : C.good };
  return { text: { unpaired: 'No camera paired yet', pairing: 'Looking for a camera in pairing mode', search: 'Looking for the camera', link: 'Connecting', off: 'Resting', '': 'Starting', ready: '' }[s.state] ?? s.state, color: s.state === 'off' ? C.dim : C.warn };
}
const CARD: Record<number, string> = { 1: 'The memory card is full', 2: 'No memory card in the camera', 3: 'The camera wants to format the memory card' };
export const camProblem = () => { const s = engine.cam.status; return s.err || (s.state === 'ready' ? CARD[s.sd] ?? '' : ''); };

/** Start and stop, wherever it is needed. Nothing without a paired camera. */
export function GoProBtn({ small }: { small?: boolean }) {
  useTick(4);
  const c = engine.cam, s = c.status;
  if (!c.linked || s.state === 'unpaired') return null;
  const wait = c.waiting || s.state === 'link' || s.state === 'search';
  return s.rec ? <Btn small={small} kind="bad" title={`Stop GoPro ${lapTime(c.dur, 0)}`} onPress={() => engine.gopro(false)} /> : <Btn small={small} title={wait ? 'GoPro starting' : 'Record GoPro'} disabled={wait && s.state === 'ready'} onPress={() => engine.gopro(true)} />;
}
/** While the screen shows, the camera stays connected. */
function useCam() { const on = useContext(VisibleCtx); useEffect(() => { if (!on) return; engine.camOpen++; return () => { engine.camOpen--; }; }, [on]); return on; }

export function GoProScreen() {
  useTick(4); useDb(); useCam();
  const nav = useNav(), e = engine, c = e.cam, s = c.status, st = db.settings, t = camText(), bad = camProblem(), board = e.source?.kind === 'board' && e.source.state === 'open';
  const [, a, b] = /^apex-(\d+)\.(\d+)/.exec(e.source?.status.fw ?? '') ?? [], old = board && a && (Number(a) < 1 || (Number(a) === 1 && Number(b) < 5));
  const test = <Card title="Can this phone show it?">
    <Text style={[T.dim, { marginBottom: 10 }]}>Plays a test picture the way a camera's would arrive. No board or camera needed.</Text>
    <Btn small style={{ alignSelf: 'flex-start' }} title="Test the player" onPress={() => nav.push('Player test', <PlayerTest />)} />
  </Card>;
  if (!c.linked) return (
    <Page>
      <Card title="Camera board">
        <Text style={[T.body, { marginBottom: 8 }]}>{!board ? 'Connect to the Apex board first.' : old ? 'The GPS board needs firmware 1.5 for this.' : 'No camera board found.'}</Text>
        <Text style={[T.dim, { lineHeight: 20 }]}>A second XIAO works the GoPro for the app: over Bluetooth to start and stop it, over Wi-Fi for its live picture. Load the XIAO-C6-Apex-CAM firmware on it and give it power. It joins by itself, within half a minute.</Text>
      </Card>
      {test}
    </Page>
  );
  const pair = () => c.cmd('pair');
  return (
    <Page>
      <Card title={s.name || 'GoPro'}>
        <Text style={{ color: t.color, fontSize: 18, fontWeight: '700', marginBottom: 4 }}>{t.text}</Text>
        {bad ? <Text style={{ color: C.warn, marginBottom: 6 }}>{bad}</Text> : null}
        {s.state === 'ready' ? <Row>
          <Stat label="Battery" value={s.batt < 0 ? '--' : String(s.batt)} unit="%" color={s.batt >= 0 && s.batt < 15 ? C.warn : undefined} />
          <Stat label="Room on the card" value={hm(s.left)} unit="h" color={s.left < 600 ? C.warn : undefined} />
        </Row> : null}
        {s.state === 'unpaired' || s.state === 'pairing' ? <>
          <Text style={[T.dim, { fontSize: 14, lineHeight: 20, marginVertical: 8 }]}>On the camera: swipe down, Preferences, Wireless Connections, Connect Device. Leave it on that screen, close to the board, and tap Pair. Needed once.</Text>
          <Row><Btn kind="main" title={s.state === 'pairing' ? 'Searching' : 'Pair'} disabled={s.state === 'pairing'} onPress={pair} /></Row>
        </> : <Row style={{ marginTop: 8 }}>
          <GoProBtn />
          {s.host ? <Btn title="Live picture" onPress={() => nav.push('GoPro', <GoProLive />)} /> : null}
          {s.state === 'ready' ? <Btn title="Turn off" onPress={() => { nav.pop(); c.cmd('sleep'); }} /> : null}
        </Row>}
      </Card>
      {s.state === 'unpaired' || s.state === 'pairing' ? null : <Card title="Record by itself">
        <Seg items={[['off', 'No'], ['timing', 'Runs and laps'], ['drive', 'Every drive']]} value={st.camAuto} onChange={(camAuto) => db.set({ camAuto })} />
        <Text style={[T.dim, { marginTop: 8 }]}>{{ off: 'You start and stop it with the button here, on Live and on Timing.', timing: 'Starts when the car stands ready for a run with Timing open, or when the lap timer starts. Stops 8 seconds after.', drive: 'Starts when you drive off and stops when you have parked for 2 minutes.' }[st.camAuto]}</Text>
        <Toggle label="Keep it connected" sub="Starts recording at once. Otherwise the camera may sleep and needs some seconds to wake. Costs its battery." value={st.camKeep} onChange={(camKeep) => db.set({ camKeep })} />
      </Card>}
      <Card title="Live picture">
        <Toggle label="Use the live picture" sub="The camera board then runs the Apex Wi-Fi in place of the GPS board" value={s.host} onChange={(on) => confirm(on ? 'Turn the live picture on?' : 'Turn the live picture off?', 'The Apex Wi-Fi restarts, which takes up to half a minute. If the phone goes to another network meanwhile, choose Apex again.', on ? 'Turn on' : 'Turn off', () => c.cmd(on ? 'host1' : 'host0'))} />
        <Text style={[T.dim, { marginTop: 8 }]}>A HERO11 can't send its picture while it records: the picture stops then and comes back after. The camera's Wi-Fi must be on 2.4 GHz.</Text>
      </Card>
      {test}
      {s.state === 'unpaired' ? null : <Btn small style={{ alignSelf: 'flex-start' }} title="Pair another camera" onPress={() => confirm('Pair another camera?', 'Put the new one in pairing mode first. It replaces the one paired now.', 'Pair', pair)} />}
      <Text style={[T.dim, { marginTop: 10 }]}>Camera board {s.fw}</Text>
    </Page>
  );
}

// ---- the picture
/** direct: the web page opens the connection itself. app: the app does and hands the data over, for phones that don't allow the first. */
type Way = 'direct' | 'app';
function Picture({ url, test, way: first = 'direct', onInfo }: { url?: string; test?: boolean; way?: Way; onInfo: (i: PlayerInfo & { way: Way; secure: boolean }) => void }) {
  const ref = useRef<PlayerApi>(null), on = useContext(VisibleCtx), [way, setWay] = useState<Way>(first), [base, setBase] = useState('http://localhost/'), [hello, setHello] = useState<PlayerMsg | null>(null), [bad, setBad] = useState(''), opened = useRef(false);
  const msg = (m: PlayerMsg) => {
    if (m.hello) {
      if (m.decoder) { setBad(''); setHello(m); }
      else if (!m.secure && base.startsWith('http:')) { setHello(null); setWay('app'); setBase('https://localhost/'); }          // an address the phone calls safe; from there it may not open our connection itself
      else setBad(Platform.OS === 'ios' ? 'This phone can\'t decode the picture. It needs iOS 16.4 or later.' : 'This phone can\'t decode the picture. Update Android System WebView or Chrome.');
    } else if (m.link === 'open') opened.current = true;
    else if (m.link === 'failed') { if (!opened.current) setWay('app'); }
    else if (m.fps !== undefined) onInfo({ ...(m as PlayerInfo), way, secure: !!hello?.secure });
  };
  useEffect(() => {
    const p = ref.current;
    if (!hello || !p || !on) return;
    if (way === 'direct') { if (test) p.call('loop', SAMPLE, SAMPLE_SECS); else if (url) p.call('play', url); return () => p.call('halt'); }
    let stop = false, ws: WebSocket | null = null, timer: ReturnType<typeof setTimeout>;
    if (test) {
      const raw = atob(SAMPLE), n = Math.floor(raw.length / 188), t0 = Date.now(); let sent = 0;
      const tick = setInterval(() => { const due = ((Date.now() - t0) / 1000 / SAMPLE_SECS) * n; while (sent < due) { const i = sent % n, k = Math.min(21, n - i); p.call('feed', btoa(raw.slice(i * 188, (i + k) * 188))); sent += k; } }, 10);
      return () => { clearInterval(tick); p.call('halt'); };
    }
    const open = () => {
      if (stop || !url) return;
      const s = ws = new WebSocket(url);
      s.binaryType = 'arraybuffer';
      s.onmessage = (e) => { if (!stop && typeof e.data !== 'string') p.call('feed', base64(new Uint8Array(e.data as ArrayBuffer))); };
      s.onclose = () => { if (!stop && ws === s) timer = setTimeout(open, 1500); };
    };
    open();
    return () => { stop = true; clearTimeout(timer); ws?.close(); p.call('halt'); };
  }, [hello, way, url, test, on]);
  return <View style={{ flex: 1, backgroundColor: '#000' }}>{bad ? <Text style={[T.body, { padding: 20, textAlign: 'center' }]}>{bad}</Text> : <PlayerView key={base} ref={ref} base={base} onMsg={msg} />}</View>;
}
const VIEW: Record<string, string> = { off: 'Waiting for the camera', wifi: 'Turning the camera\'s Wi-Fi on', join: 'Joining the camera\'s Wi-Fi', start: 'Starting the picture', pause: 'Recording. The picture comes back when it stops.', '': '' };

export function GoProLive() {
  useTick(10);
  const on = useCam(), c = engine.cam, s = c.status, win = useWindowDimensions(), [info, setInfo] = useState<(PlayerInfo & { way: Way }) | null>(null), low = win.width > win.height, asked = useRef(0);
  useEffect(() => { if (!on) return; const ask = () => { const x = engine.cam; if (x.linked && x.status.view === 'off' && Date.now() - asked.current > 8000) { asked.current = Date.now(); x.cmd('view1'); } }; asked.current = 0; ask(); const t = setInterval(ask, 1000); return () => { clearInterval(t); engine.cam.cmd('view0'); }; }, [on]);
  const note = !c.linked ? 'No contact with the camera board' : s.err || (s.view === 'play' ? (info && !info.fps ? 'Waiting for the picture' : '') : s.state === 'ready' ? VIEW[s.view] ?? '' : camText().text);
  return (
    <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center' }}>
      <View style={low ? { flex: 1 } : { width: '100%', aspectRatio: 16 / 9 }}>
        <Picture url={camUrl(db.settings.url, s.video)} onInfo={setInfo} />
        <View style={StyleSheet.absoluteFill} pointerEvents="none"><OverlayView o={liveOverlay()} /></View>
        {note ? <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none"><Text style={[T.body, { backgroundColor: '#000b', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, overflow: 'hidden', maxWidth: '90%', textAlign: 'center' }]}>{note}</Text></View> : null}
      </View>
      <View style={{ padding: 10, gap: 6, alignItems: 'center' }}>
        <GoProBtn />
        <Text style={T.dim}>{info?.fps ? `${info.size}, ${info.fps} pictures/s, ${(info.kbps / 1000).toFixed(1)} Mbit/s${s.miss || s.drop ? ', weak connection' : ''}` : ' '}</Text>
      </View>
    </View>
  );
}

function PlayerTest() {
  const [way, setWay] = useState<Way>('direct'), [i, setI] = useState<(PlayerInfo & { way: Way; secure: boolean }) | null>(null);
  const ok = i && i.fps >= 26 && i.worst < 200;
  return (
    <Page>
      <View style={{ width: '100%', aspectRatio: 16 / 9, marginBottom: 12, borderRadius: 10, overflow: 'hidden' }}><Picture key={way} test way={way} onInfo={setI} /></View>
      <Card>
        <Text testID="player" style={{ color: !i ? C.dim : ok ? C.good : C.warn, fontSize: 17, fontWeight: '700', marginBottom: 8 }}>{!i ? 'Starting' : ok ? 'Smooth' : i.fps ? 'Not smooth right now' : 'No picture yet'}</Text>
        {i ? <Row>
          <Stat label="Pictures" value={String(i.fps)} unit="/s" /><Stat label="Decoding takes" value={String(i.ms)} unit="ms" /><Stat label="Longest pause" value={String(i.worst)} unit="ms" />
        </Row> : null}
        {i?.err ? <Text style={{ color: C.warn }}>{i.err}</Text> : null}
        <Text style={[T.dim, { marginVertical: 8 }]}>It should play at 30 a second without jerks. Try both ways; the live picture uses the first and falls back to the second.</Text>
        <Seg items={[['direct', 'Straight to the player'], ['app', 'Through the app']]} value={way} onChange={(w) => { setI(null); setWay(w); }} />
        {i ? <Text style={[T.dim, { marginTop: 10 }]}>{i.size}, way: {i.way}, safe page: {i.secure ? 'yes' : 'no'}, skipped: {i.skipped}</Text> : null}
      </Card>
    </Page>
  );
}
