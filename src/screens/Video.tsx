// Filming with live numbers on screen, and playing videos back in step with a recording.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { useVideoPlayer, VideoView } from 'expo-video';
import Svg, { Circle, Path } from 'react-native-svg';
import { engine } from '../engine';
import { db, newId } from '../io/db';
import { fileUri, keepFile, openPart, pickVideo, shareText, shareUri } from '../io/files';
import { carLine, fileName, overlayAt, toAss, type Overlay } from '../core/export';
import { bounds, worldPx } from '../core/geo';
import { match, telemetry } from '../core/gopro';
import { prepareAccel } from '../core/drag';
import { gForces, sampleAt } from '../core/trace';
import { lapTime, signed, speedUnit } from '../core/units';
import type { Clip, Rec, Sample } from '../core/types';
import { attempt, Btn, C, Card, confirm, Empty, Item, num, Page, Row, say, Seg, SERIES, T, useNav, useTick } from '../ui/kit';
import { carOf, recLine, S, useDb, when } from '../ui/parts';
import { PlayCharts } from '../ui/DataView';
import { Scrub } from './Replay';

const shadow = { textShadowColor: '#000', textShadowRadius: 5, textShadowOffset: { width: 0, height: 1 } } as const;

/** The numbers drawn over a picture. */
export function OverlayView({ o, map }: { o: Overlay; map?: React.ReactNode }) {
  const m = 1.2, k = 26 / m, cl = (v: number) => Math.max(-m, Math.min(m, v)) * k;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { padding: 12, justifyContent: 'space-between' }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[num, shadow, { fontSize: 15, flex: 1 }]}>{o.line}{o.car ? `${o.line ? '\n' : ''}${o.car}` : ''}</Text>
        {map}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <Text style={[num, shadow, { fontSize: 52 }]}>{o.speed}<Text style={{ fontSize: 17 }}> {o.unit}</Text></Text>
        <Svg width={60} height={60}><Circle cx={30} cy={30} r={26} stroke="#fff" fill="rgba(0,0,0,0.35)" /><Circle cx={30} cy={30} r={13} stroke="#ffffff88" fill="none" /><Circle cx={30 + cl(o.gLat)} cy={30 - cl(o.gLon)} r={5} fill={C.accent} /></Svg>
        <Text style={[num, shadow, { fontSize: 32, color: C.warn }]}>{o.clock}</Text>
      </View>
    </View>
  );
}
function MiniMap({ samples, at }: { samples: Sample[]; at: Sample | null }) {
  const W = 92, m = useMemo(() => {
    const b = bounds(samples.map((s) => [s.lat, s.lon]));
    if (!b) return null;
    const [ax, ay] = worldPx(b.lat1, b.lon0, 20), [bx, by] = worldPx(b.lat0, b.lon1, 20), k = (W - 12) / Math.max(bx - ax, by - ay, 1), step = Math.max(1, Math.floor(samples.length / 400));
    const P = (s: Sample) => { const [x, y] = worldPx(s.lat, s.lon, 20); return [6 + (x - ax) * k, 6 + (y - ay) * k] as const; };
    return { P, d: 'M' + samples.filter((_, i) => i % step === 0).map((s) => P(s).map((v) => v.toFixed(1)).join(' ')).join('L') };
  }, [samples]);
  if (!m) return null;
  const p = at ? m.P(at) : null;
  return <Svg width={W} height={W}><Path d={m.d} stroke="#000" strokeWidth={5} fill="none" opacity={0.5} /><Path d={m.d} stroke="#fff" strokeWidth={2} fill="none" />{p ? <Circle cx={p[0]} cy={p[1]} r={5} fill={C.accent} stroke="#fff" /> : null}</Svg>;
}

export function liveOverlay(): Overlay {
  const e = engine, s = e.fresh ? e.last : null, u = db.settings.units, g = s ? e.g : null;
  const o: Overlay = { speed: s ? S(e.speed, 0) : '--', unit: speedUnit(u), gLon: g?.lon ?? 0, gLat: g?.lat ?? 0, clock: '', line: '' };
  if (e.car.on) o.car = carLine((id) => e.car.get(id), e.value('gear'));
  if (e.lap) {
    const l = e.lap, last = l.laps[l.laps.length - 1];
    o.clock = l.running && s ? lapTime(l.elapsed(s.t), 1) : '-:--';
    o.line = [l.running ? `Lap ${l.laps.length + 1}` : '', Number.isFinite(l.delta) ? signed(l.delta) : '', last ? `Last ${lapTime(last.time)}` : ''].filter(Boolean).join('   ');
  } else {
    const on = e.det.state === 'accel' && s, p = on ? prepareAccel(e.det.cur) : null;
    o.clock = p && s ? (s.t - (p.t0 ?? p.s[0].t)).toFixed(1) : '0.0';
    o.line = (on || e.live.length ? e.live : e.lastRun?.results.filter((r) => db.settings.tests.includes(r.testId)) ?? []).slice(-3).map((r) => `${r.label} ${r.time.toFixed(2)}`).join('   ');
  }
  return o;
}

export function CameraScreen() {
  useTick(10);
  const [cam, askCam] = useCameraPermissions(), [mic, askMic] = useMicrophonePermissions(), win = useWindowDimensions();
  const [facing, setFacing] = useState<'back' | 'front'>('back'), [q, setQ] = useState<'1080p' | '2160p' | '720p'>('1080p'), [zoom, setZoom] = useState(0);
  const [on, setOn] = useState(0), [ready, setReady] = useState(false), [msg, setMsg] = useState('');
  const ref = useRef<CameraView>(null), busy = useRef(false);
  useEffect(() => () => { if (busy.current) ref.current?.stopRecording(); }, []);
  if (Platform.OS === 'web') return <Empty text="Filming works in the phone app, not in a browser." />;
  if (!cam || !mic) return <Empty text="Checking the camera" />;
  if (!cam.granted || !mic.granted) return <Page><Card title="Camera and microphone"><Text style={[T.body, { marginBottom: 12 }]}>Apex needs both to film your runs. If you said no before, turn them on in the phone's settings.</Text><Btn title="Allow" kind="main" onPress={async () => { await askCam(); await askMic(); }} /></Card></Page>;
  const start = async () => {
    if (!ref.current || busy.current) return;
    busy.current = true; setMsg('');
    const t0 = Date.now(); setOn(t0);
    try {
      const v = await ref.current.recordAsync();
      const dur = (Date.now() - t0) / 1000;
      if (!v?.uri) throw new Error('The camera returned no video');
      const name = await keepFile(v.uri, `vid_${newId()}.${v.uri.split('.').pop() || 'mp4'}`, true);
      const n = db.addClip({ uri: name, startWall: t0 / 1000, offset: 0, dur });
      setMsg(n ? `Saved and tied to ${n} recording${n > 1 ? 's' : ''}` : engine.lap ? 'Saved. It will be tied to this session when you stop the lap timer.' : 'Saved under Videos. Nothing was timed while it ran.');
    } catch (e: any) { setMsg('Video not saved: ' + String(e?.message ?? e)); }
    busy.current = false; setOn(0);
  };
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView ref={ref} style={{ flex: 1 }} mode="video" facing={facing} videoQuality={q} zoom={zoom} onCameraReady={() => setReady(true)} />
      <View style={[StyleSheet.absoluteFill, { bottom: win.width > win.height ? 64 : 110 }]} pointerEvents="none"><OverlayView o={liveOverlay()} /></View>
      <View style={{ position: 'absolute', bottom: 10, left: 10, right: 10, gap: 8 }}>
        {msg ? <Text style={[T.body, shadow, { textAlign: 'center' }]}>{msg}</Text> : null}
        <Row style={{ justifyContent: 'center' }}>
          {on ? <Btn title={`Stop  ${lapTime((Date.now() - on) / 1000, 0)}`} kind="bad" onPress={() => ref.current?.stopRecording()} /> : <>
            <Btn title="Record" kind="main" disabled={!ready} onPress={start} />
            <Btn small title={facing === 'back' ? 'Front camera' : 'Back camera'} onPress={() => { setReady(false); setFacing(facing === 'back' ? 'front' : 'back'); }} />
            <Seg items={[['720p', '720'], ['1080p', '1080'], ['2160p', '4K']]} value={q} onChange={setQ} />
          </>}
          <Seg items={[[0, '1×'], [0.05, 'Zoom'], [0.12, 'More']]} value={zoom} onChange={setZoom} />
        </Row>
      </View>
    </View>
  );
}

// ---- playback
export function PlayScreen({ id }: { id: string }) {
  useDb();
  const r = db.load(id);
  return r?.video ? <Player key={r.video.uri} r={r} clip={r.video} /> : <Empty text="This recording has no video." />;
}
function Player({ r, clip }: { r: Rec; clip: Clip }) {
  useTick(15);
  const win = useWindowDimensions(), [off, setOff] = useState(clip.offset), [rate, setRate] = useState(1);
  const player = useVideoPlayer(fileUri(clip.uri), (p) => { p.timeUpdateEventInterval = 0.1; });
  const g = useMemo(() => gForces(r.samples), [r]);
  // some files don't say how long they are
  const dur = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : clip.dur || Math.max(0, r.samples[r.samples.length - 1].t - r.samples[0].t), x = player.currentTime || 0;
  const toT = (v: number) => clip.startWall + off + v - r.wallOff, t = toT(x), t0 = r.samples[0].t, t1 = r.samples[r.samples.length - 1].t;
  const lanes = useMemo(() => [{ label: r.carName, color: SERIES[0], samples: r.samples, ch: r.ch, ...carOf(r), t0: r.samples[0].t }], [r]);
  const mark = r.kind === 'drag' ? Math.min(...r.results.map((z) => z.tStart), t1) : r.laps[0]?.t0 ?? t0;
  const seek = (v: number) => { player.currentTime = Math.max(0, Math.min(dur, v)); };
  const nudge = (d: number) => setOff((o) => Math.round((o + d) * 1000) / 1000);
  const w = win.width, h = Math.min((w * 9) / 16, win.height * 0.7);
  const inside = t >= t0 && t <= t1;
  return (
    <Page>
      <View style={{ height: h, marginHorizontal: -12, marginTop: -12, backgroundColor: '#000', overflow: 'hidden' }}>
        <VideoView player={player} style={{ width: '100%', height: '100%' }} contentFit="contain" nativeControls={false} />
        <OverlayView o={overlayAt(r, t, db.settings.units, g)} map={<MiniMap samples={r.samples} at={inside ? sampleAt(r.samples, t) : null} />} />
      </View>
      <Scrub value={x} max={dur} onChange={seek} />
      <Row>
        <Btn title={player.playing ? 'Pause' : 'Play'} kind="main" onPress={() => { if (player.playing) player.pause(); else { if (x >= dur - 0.1) seek(0); player.play(); } }} />
        <Seg items={[[0.25, '¼×'], [0.5, '½×'], [1, '1×']]} value={rate} onChange={(v) => { setRate(v); player.playbackRate = v; }} />
        <Btn small title="Go to start" onPress={() => seek(mark - 2 - toT(0))} />
      </Row>
      <PlayCharts lanes={lanes} t={Math.max(0, Math.min(t1 - t0, t - t0))} len={t1 - t0} onSeek={(v) => seek(v + t0 - toT(0))} onOpen={() => player.pause()} />
      <Card title="Line the numbers up with the picture" style={{ marginTop: 12 }}>
        {clip.auto ? <Text style={{ color: C.good, marginBottom: 10 }}>Lined up by the camera's own {clip.auto === 'gps' ? 'GPS' : 'motion sensor'}. Only change it if it looks off.</Text> : null}
        <Text style={[T.dim, { marginBottom: 10 }]}>Pause at the moment {r.kind === 'drag' ? (r.brake ? 'the brakes go on' : 'the car starts to move') : 'the car crosses the line to start lap 1'}, then tap the first button. Fine-tune with the others.</Text>
        <Row>
          <Btn title={r.kind === 'drag' ? 'It starts here' : 'Lap 1 starts here'} kind="on" onPress={() => setOff(Math.round((mark + r.wallOff - clip.startWall - x) * 1000) / 1000)} />
          {[-1, -0.1, -0.03, 0.03, 0.1, 1].map((d) => <Btn key={d} small title={`${d > 0 ? '+' : ''}${d}`} onPress={() => nudge(d)} />)}
        </Row>
        <Text style={[T.dim, { marginVertical: 10 }]}>Shift {signed(off, 2)} s{inside ? '' : '. The video is outside the recording at this point.'}</Text>
        {off !== clip.offset ? <Btn title="Save this" kind="main" onPress={() => db.save({ ...r, video: { ...clip, offset: off, dur: dur || clip.dur } })} /> : null}
      </Card>
      <Card title="Export">
        <Row>
          <Btn small title="Share the video" onPress={() => attempt('Could not share', () => shareUri(fileUri(clip.uri), 'video/*'))} />
          <Btn small title="Share the overlay" disabled={!dur} onPress={() => attempt('Could not share', () => shareText(fileName(r) + '.ass', toAss(r, db.settings.units, toT(0), dur), 'text/plain'))} />
        </Row>
        <Text style={[T.dim, { marginTop: 8 }]}>To get one video with the numbers in the picture, send both to a PC and drop them on tools\burn-overlay.cmd.</Text>
      </Card>
    </Page>
  );
}

/** Pick a video from elsewhere (GoPro, DJI, another phone) and tie it to a recording. */
async function addVideo(r: Rec, from: 'photos' | 'files', tell: (s: string) => void) {
  tell('Copying the video');
  const uri = await pickVideo(from);
  if (!uri) return false;
  const name = await keepFile(uri, `vid_${newId()}.${(/\.(\w{2,4})(\?|$)/.exec(uri)?.[1] ?? 'mp4').toLowerCase()}`);
  // a GoPro says itself where it was and how it moved; for others the clock is unknown: begin at the start of the recording
  const found = await lineUp(name, r, tell);
  const clip: Clip = found ?? { uri: name, startWall: r.samples[0].t + r.wallOff, offset: 0, dur: 0 };
  db.save({ ...r, video: clip });
  if (found) db.addClip(clip); else { db.clips.push({ ...clip, startWall: 0 }); db.addClipList(); }      // now its time is known, so it also belongs to the other runs it shows
  return true;
}

/** null = to be lined up by hand. */
async function lineUp(name: string, r: Rec, tell: (s: string) => void): Promise<Clip | null> {
  try {
    tell('Reading the camera data');
    const f = await openPart(name);
    try {
      const tm = await telemetry(f.read, f.size, (k) => tell(`Reading the camera data ${Math.round(k * 100)}%`));
      if (!tm) return null;
      tell('Lining it up'); await new Promise((d) => setTimeout(d, 30));
      const m = match(tm, r.samples, r.wallOff);
      if (!m) say('Line this one up by hand', 'The camera data in this video doesn\'t clearly match this recording. Is it the right one?');
      return m && { uri: name, startWall: m.at + r.wallOff, offset: 0, dur: tm.dur, auto: m.by };
    } finally { f.close(); }
  } catch { return null; }          // lining up by hand always works
}

export function VideoCard({ r }: { r: Rec }) {
  const nav = useNav(), [busy, setBusy] = useState('');
  const add = (from: 'photos' | 'files') => attempt('Could not add the video', async () => { setBusy('Opening'); try { if (await addVideo(r, from, setBusy)) nav.push('Video', <PlayScreen id={r.id} />); } finally { setBusy(''); } });
  return (
    <Card title="Video">
      {r.video ? <Row>
        <Btn title="Watch with overlay" kind="main" onPress={() => nav.push('Video', <PlayScreen id={r.id} />)} />
        <Btn small title="Unlink" onPress={() => db.save({ ...r, video: undefined })} />
      </Row> : <>
        <Row><Btn small disabled={!!busy} title={busy || 'Add from photos'} onPress={() => add('photos')} /><Btn small disabled={!!busy} title="Add from files" onPress={() => add('files')} />
          {db.clips.length ? <Btn small title="Use one from the app" onPress={() => nav.push('Videos', <ClipsScreen r={r} />)} /> : null}</Row>
        <Text style={[T.dim, { marginTop: 8 }]}>Any camera works. GoPro videos line up by themselves when added from files, straight from the camera: the app reads the GPS and motion data inside them.</Text>
      </>}
    </Card>
  );
}

/** All videos kept in the app. With a recording given, tapping one ties it to that. */
export function ClipsScreen({ r }: { r?: Rec }) {
  useDb();
  const nav = useNav();
  if (!db.clips.length) return <Empty text="No videos yet. Film from the Live tab, or add one to a recording." />;
  return (
    <Page><Card>
      {[...db.clips].reverse().map((c) => {
        const used = db.index.filter((s) => s.video && db.load(s.id)?.video?.uri === c.uri);
        return <Item key={c.uri} title={c.startWall ? when(c.startWall * 1000) : 'Imported video'} sub={[c.dur ? lapTime(c.dur, 0) : '', used.length ? used.map((s) => recLine(s).title).join(', ') : 'Not tied to a recording'].filter(Boolean).join(', ')}
          onPress={() => { if (r) { db.save({ ...r, video: { ...c, startWall: c.startWall || r.samples[0].t + r.wallOff } }); nav.pop(); } else if (used[0]) nav.push('Video', <PlayScreen id={used[0].id} />); else say('Not tied to a recording', 'Open a run or a session, then choose this video there.'); }}
          right={r ? undefined : <Row><Btn small title="Share" onPress={() => attempt('Could not share', () => shareUri(fileUri(c.uri), 'video/*'))} /><Btn small kind="bad" title="Delete" onPress={() => confirm('Delete this video?', 'It can\'t be brought back.', 'Delete', () => db.removeClip(c.uri))} /></Row>} />;
      })}
    </Card></Page>
  );
}
