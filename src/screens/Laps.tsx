import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { engine } from '../engine';
import { db } from '../io/db';
import { lapSamples, theoreticalBest } from '../core/laps';
import { lapTime, signed } from '../core/units';
import type { LatLon } from '../core/types';
import { Btn, C, Card, Empty, Item, num, Page, Row, say, SERIES, Stat, T, Toggle, useLow, useNav, useTick } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { D, DU, S, SU, TableRow, trackGates, useDb, useTrail, when } from '../ui/parts';
import { CameraScreen } from './Video';
import { GoProBtn } from './GoPro';
import { LapDetail } from './LapDetail';
import { TracksScreen } from './Tracks';

export function LapsScreen() { useTick(12); return engine.lap ? <Running /> : <Start />; }

function Start() {
  useDb();
  const nav = useNav(), e = engine, near = e.nearest(), t = db.track ?? near, live = e.fresh;
  const last = db.index.find((s) => s.kind === 'lap' && s.mine);
  return (
    <Page>
      <Card title="Track">
        <Text style={T.big}>{t ? t.name : 'No track chosen'}</Text>
        <Text style={[T.dim, { marginBottom: 10 }]}>{t ? `${t.closed ? 'Circuit' : 'Point to point'}, ${t.sectors.length ? `${t.sectors.length + 1} sectors` : 'no sector lines'}` : 'Choose one, or drive and set the start line where you are.'}</Text>
        {near && t && near.id !== t.id ? <Btn small style={{ alignSelf: 'flex-start', marginBottom: 10 }} title={`You are at ${near.name}: use it`} onPress={() => db.set({ trackId: near.id })} /> : null}
        <Row>
          <Btn title="Start lap timer" kind="main" disabled={!t || !e.source} onPress={() => { if (t) { db.set({ trackId: t.id }); e.startLaps(t); } }} />
          <Btn title={t ? 'Change track' : 'Tracks'} onPress={() => nav.push('Tracks', <TracksScreen pick />)} />
        </Row>
        {!e.source ? <Text style={[T.dim, { marginTop: 10 }]}>Connect first: tap the strip at the top.</Text> : null}
      </Card>
      <Card title="No track yet?">
        <Text style={[T.dim, { marginBottom: 10 }]}>Drive to the start line and tap the first button while crossing it. Or record now and place the lines afterwards on the map.</Text>
        <Row>
          <Btn title="Start line is here" disabled={!live || !e.last || e.last.v < 2} onPress={() => { const n = e.lineHere(`Track ${new Date().toLocaleDateString()}`); if (!n) say('Drive over the line', 'The app needs to know which way you are going.'); }} />
          <Btn title="Just record" disabled={!live} onPress={() => e.startLaps(null)} />
        </Row>
      </Card>
      <Card title="While driving"><Toggle label="Spoken times" sub="Lap times, sector gaps and drag results" value={db.settings.voice} onChange={(voice) => db.set({ voice })} /></Card>
      {last ? <Card title="Last session"><Item title={last.trackName} sub={`${when(last.date)}, ${last.laps} laps`} right={last.bestLap ? lapTime(last.bestLap) : ''} onPress={() => nav.push('Session', <LapDetail id={last.id} />)} /></Card> : null}
    </Page>
  );
}

function Running() {
  useDb();
  const nav = useNav(), low = useLow(), e = engine, l = e.lap!, s = e.fresh ? e.last : null, t = l.track, free = !t.id;
  const [map, setMap] = useState(false);
  const best = l.best, last = l.laps[l.laps.length - 1], d = l.delta, has = Number.isFinite(d), n = t.sectors.length ? t.sectors.length + 1 : 0;
  const color = !has ? C.text : d <= 0 ? C.good : C.bad, away = e.toLine(), th = theoreticalBest(l.laps);
  const trail = useTrail(map, SERIES[0], false), here = engine.pos.at;
  const ref = useMemo(() => (l.ref ? [{ pts: l.ref.samples.map((x) => [x.lat, x.lon] as LatLon), color: '#ffffff88', width: 2 }] : []), [l.ref]);
  const traces = useMemo(() => [...ref, ...trail.traces], [ref, trail.traces]);
  return (
    <Page>
      <Card>
        <Text style={[T.dim, { textAlign: 'center' }]}>{t.name}{l.running && !free ? `, lap ${l.laps.length + 1}` : ''}</Text>
        <View style={low && !free ? { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly' } : null}>
        <Text testID="laptime" style={[num, { fontSize: 66, lineHeight: 78, textAlign: 'center' }]} numberOfLines={1} adjustsFontSizeToFit>{free ? lapTime((Date.now() - e.lapStarted) / 1000, 0) : l.running && s ? lapTime(l.elapsed(s.t), 1) : '-:--.-'}</Text>
        {!free ? <Text testID="delta" style={[num, { fontSize: low ? 66 : 54, lineHeight: low ? 78 : 62, textAlign: 'center', color }]}>{has ? signed(d) : '--'}</Text> : null}
        </View>
        {!free ? <>
          <View style={{ height: 12, borderRadius: 6, backgroundColor: C.raised, marginVertical: 6, overflow: 'hidden' }}>
            {has ? <View style={{ position: 'absolute', top: 0, bottom: 0, backgroundColor: color, width: `${Math.min(50, Math.abs(d) * 25)}%`, ...(d <= 0 ? { right: '50%' } : { left: '50%' }) }} /> : null}
            <View style={{ position: 'absolute', left: '50%', width: 2, top: 0, bottom: 0, backgroundColor: C.text }} />
          </View>
          <Row>
            <Stat label="Predicted" value={lapTime(l.predicted, 2)} color={color} />
            <Stat label="Last" value={lapTime(last?.time)} />
            <Stat label="Best" value={lapTime(best?.time)} color={C.good} />
          </Row>
        </> : null}
        <Row>
          <Stat label="Speed" value={s ? S(e.speed, 0) : '--'} unit={SU()} />
          {Number.isFinite(e.rpm) ? <Stat label="Engine" value={String(Math.round(e.rpm / 10) * 10)} unit="rpm" /> : null}
          {!l.running && Number.isFinite(away) ? <Stat label="To the start line" value={D(away)} unit={DU()} /> : null}
          {th && n ? <Stat label="Ideal lap" value={lapTime(th.time)} /> : null}
          {l.ref ? <Stat label={l.refFixed ? 'Chosen reference' : 'Reference'} value={lapTime(l.ref.time)} /> : null}
        </Row>
        <Text style={[T.body, { textAlign: 'center', marginTop: 6 }]}>{e.lapMsg}</Text>
        {n ? <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>{Array.from({ length: n }, (_, i) => {
          const x = l.sectorTimes[i], b = th?.sectors[i];
          return <View key={i} style={{ flex: 1, borderRadius: 8, padding: 6, alignItems: 'center', backgroundColor: C.raised, borderBottomWidth: 4, borderBottomColor: x === undefined ? C.line : b === undefined || x <= b ? C.good : C.warn }}><Text style={T.dim}>S{i + 1}</Text><Text style={num}>{x?.toFixed(2) ?? '--'}</Text></View>;
        })}</View> : null}
        <Row style={{ marginTop: 12 }}>
          <Btn title="Stop and save" kind="bad" onPress={() => { const r = e.stopLaps(); if (r && db.load(r.id)) nav.push('Session', <LapDetail id={r.id} />); }} />
          <Btn title="Video" onPress={() => nav.push('Camera', <CameraScreen />)} />
          <GoProBtn />
          {!free ? <Btn title="Reference" onPress={() => nav.push('Compare live with', <PickRef />)} /> : null}
          {free ? <Btn title="Start line is here" onPress={() => { if (!e.lineHere(`Track ${new Date().toLocaleDateString()}`)) say('Drive over the line', 'The app needs to know which way you are going.'); }} /> : null}
          <Btn title={map ? 'Hide map' : 'Map'} onPress={() => setMap(!map)} />
        </Row>
        {e.error ? <Text style={{ color: C.bad }}>{e.error}</Text> : null}
      </Card>
      {map && s && here ? <MapView height={280} style={{ marginBottom: 12 }} traces={traces} tail={trail.tail} gates={trackGates(t)} follow={here} cars={[{ at: here, hdg: engine.pos.hdg, color: SERIES[0] }]} /> : null}
      {l.laps.length ? <Card title="Laps">
        <TableRow head cells={['Lap', 'Time', 'To best', `Top ${SU()}`]} />
        {[...l.laps].reverse().slice(0, 30).map((x) => <TableRow key={x.n} color={x === best ? C.good : x.valid ? undefined : C.warn} cells={[String(x.n), lapTime(x.time), best && x.valid ? signed(x.time - best.time) : '', S(x.vmax, 0)]} />)}
      </Card> : null}
    </Page>
  );
}

/** Which lap the live delta counts against: automatic, or any saved lap here, also a friend's. */
function PickRef() {
  useDb();
  const nav = useNav(), l = engine.lap;
  if (!l) return <Empty text="The lap timer has stopped." />;
  const list = db.index.filter((s) => s.kind === 'lap' && s.trackId === l.track.id && s.bestLap).sort((a, b) => a.bestLap! - b.bestLap!);
  return (
    <Page><Card>
      <Item title="Automatic" sub="My best lap here, replaced when I beat it" right={l.refFixed ? undefined : 'In use'} onPress={() => { l.setRef(null); engine.useBest(l.track); const b = l.best; if (b && (!l.ref || b.time < l.ref.time)) useOwn(b.t0, b.t1); nav.pop(); }} />
      {list.map((s) => <Item key={s.id} title={`${s.driver || s.carName}${s.mine ? '' : ' (imported)'}`} sub={when(s.date)} right={lapTime(s.bestLap)} onPress={() => {
        const r = db.load(s.id);
        if (r?.kind === 'lap') { const b = r.laps.filter((x) => x.valid).sort((x, y) => x.time - y.time)[0]; if (b) engine.useRef(r, b.n); }
        nav.pop();
      }} />)}
      {!list.length ? <Empty text="No saved laps on this track yet." /> : null}
    </Card></Page>
  );
}
function useOwn(t0: number, t1: number) { const l = engine.lap!; l.setRef(engine.refOf(lapSamples(l.samples, t0, t1), t0, t1), false); }
