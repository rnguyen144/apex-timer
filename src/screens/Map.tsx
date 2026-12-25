import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { engine } from '../engine';
import { db } from '../io/db';
import type { LatLon } from '../core/types';
import { Btn, C, Card, Empty, Item, num, Page, SERIES, T, useNav, useTick } from '../ui/kit';
import { MapView, speedColor, type Trace } from '../ui/MapView';
import { gpsLine, recLine, S, SU, trackGates, useDb } from '../ui/parts';

const chosen: string[] = [];     // saved drives shown on the map, kept while the app runs

export function MapScreen() {
  useTick(8); useDb();
  const nav = useNav(), s = engine.last, [live, setLive] = useState(true);
  const tick = live && engine.fresh ? Math.floor(Date.now() / 1000) : 0, ids = chosen.filter((id) => db.index.some((x) => x.id === id));
  const saved = useMemo<Trace[]>(() => ids.flatMap((id, i) => { const r = db.load(id); return r ? [{ pts: r.samples.map((x) => [x.lat, x.lon] as LatLon), color: SERIES[i % 4], v: ids.length === 1 ? r.samples.map((x) => x.v) : undefined, width: 4 }] : []; }), [ids.join()]);
  const trail = useMemo<Trace[]>(() => { const t = live ? engine.trail.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 3000)) === 0) : []; return t.length > 1 ? [{ pts: t.map((x) => [x.lat, x.lon] as LatLon), color: C.accent, v: t.map((x) => x.v), width: 4 }] : []; }, [tick, live]);
  const traces = useMemo(() => [...saved, ...trail], [saved, trail]);
  const gates = useMemo(() => db.tracks.flatMap(trackGates), [db.version]);
  const first = db.index[0] && !s && !saved.length ? db.load(db.index[0].id)?.samples[0] : null, home = s ?? first;
  return (
    <View style={{ flex: 1 }}>
      <MapView traces={traces} gates={gates} follow={home ? [home.lat, home.lon] : null} fit={saved.length ? saved.flatMap((t) => t.pts) : undefined} fitKey={ids.join()} cars={s && live ? [{ at: [s.lat, s.lon], hdg: s.hdg, color: C.accent }] : []} />
      <View style={{ position: 'absolute', left: 8, top: 8, gap: 6, alignItems: 'flex-start' }} pointerEvents="box-none">
        {engine.fresh && s ? <View style={{ backgroundColor: 'rgba(18,22,28,0.86)', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 4 }}><Text style={[num, { fontSize: 28 }]}>{S(s.v, 0)}<Text style={T.dim}> {SU()}</Text></Text></View> : <View style={{ backgroundColor: 'rgba(18,22,28,0.86)', borderRadius: 9, padding: 8 }}><Text style={{ color: gpsLine().color }}>{gpsLine().text}</Text></View>}
        <Btn small title={ids.length ? `Saved drives (${ids.length})` : 'Saved drives'} onPress={() => nav.push('Show on the map', <PickDrives />)} />
        {engine.source ? <Btn small title={live ? 'Hide live trail' : 'Show live trail'} onPress={() => setLive(!live)} /> : null}
      </View>
      {traces.some((t) => t.v) ? <View pointerEvents="none" style={{ position: 'absolute', right: 10, bottom: 12, flexDirection: 'row', alignItems: 'center', gap: 6 }}><Text style={{ color: '#fff', fontSize: 11 }}>Slow</Text>{[0, 0.25, 0.5, 0.75, 1].map((f) => <View key={f} style={{ width: 14, height: 8, backgroundColor: speedColor(f) }} />)}<Text style={{ color: '#fff', fontSize: 11 }}>Fast</Text></View> : null}
    </View>
  );
}

function PickDrives() {
  useDb();
  const [, set] = useState(0);
  const flip = (id: string) => { const i = chosen.indexOf(id); if (i >= 0) chosen.splice(i, 1); else { if (chosen.length >= 4) chosen.shift(); chosen.push(id); } set((x) => x + 1); };
  if (!db.index.length) return <Empty text="Nothing saved yet." />;
  return (
    <Page>
      <Text style={[T.dim, { marginBottom: 8 }]}>Up to 4 at once. One alone is coloured by speed.</Text>
      <Card>{db.index.map((s) => { const l = recLine(s), i = chosen.indexOf(s.id); return <Item key={s.id} title={l.title} sub={l.sub} mark={i >= 0 ? SERIES[i] : C.line} right={i >= 0 ? 'Shown' : ''} onPress={() => flip(s.id)} />; })}</Card>
    </Page>
  );
}
