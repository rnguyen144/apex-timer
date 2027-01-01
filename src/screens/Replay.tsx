import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Text, useWindowDimensions, View } from 'react-native';
import { cumDist, gForces, interp, sampleAt } from '../core/trace';
import { compareLaps } from '../core/laps';
import { lapTime, signed } from '../core/units';
import type { LatLon, Rec, Sample } from '../core/types';
import { Btn, C, num, Page, Row, Seg, T, useBump } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { carOf, S, SU } from '../ui/parts';
import { PlayCharts } from '../ui/DataView';
import { View3D } from '../ui/View3D';

/** One car in a replay; t0..t1 is the part to play. All cars start together. */
export interface ReplayItem { label: string; color: string; samples: Sample[]; t0: number; t1: number; /** for the car's signals */ rec?: Rec }

export function Scrub({ value, max, onChange }: { value: number; max: number; onChange: (v: number) => void }) {
  const [w, setW] = useState(1), live = useRef({ w, max, onChange }); live.current = { w, max, onChange };
  const go = (x: number) => { const l = live.current; l.onChange(Math.max(0, Math.min(1, x / l.w)) * l.max); };
  const pan = useRef(PanResponder.create({ onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false, onPanResponderGrant: (e) => go(e.nativeEvent.locationX), onPanResponderMove: (e) => go(e.nativeEvent.locationX) })).current;
  return (
    <View accessibilityLabel="Position" onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 36, justifyContent: 'center' }} {...pan.panHandlers}>
      <View pointerEvents="none" style={{ height: 6, borderRadius: 3, backgroundColor: C.line }}><View style={{ height: 6, borderRadius: 3, backgroundColor: C.accent, width: `${max > 0 ? Math.min(100, (100 * value) / max) : 0}%` }} /></View>
    </View>
  );
}

/** byPlace: gaps are measured at the same spot on the road (laps) instead of at the same distance driven (runs). */
export function ReplayScreen({ items, byPlace }: { items: ReplayItem[]; byPlace?: boolean }) {
  const bump = useBump(), win = useWindowDimensions(), wide = win.width > win.height;
  const [view, setView] = useState<'map' | 'alt' | 'speed'>('map'), [rate, setRate] = useState(1), [follow, setFollow] = useState(false);
  const len = Math.max(...items.map((i) => i.t1 - i.t0));
  const c = useRef({ t: 0, play: true, at: Date.now() }).current;
  useEffect(() => {
    c.at = Date.now();
    const t = setInterval(() => { const now = Date.now(); if (c.play) { c.t += ((now - c.at) / 1000) * rate; if (c.t >= len) { c.t = len; c.play = false; } bump(); } c.at = now; }, 33);
    return () => clearInterval(t);
  }, [rate, len]);
  const prep = useMemo(() => items.map((it) => { const s = it.samples.filter((x) => x.t >= it.t0 - 0.2 && x.t <= it.t1 + 0.2), d = cumDist(s), ts = s.map((x) => x.t), g = gForces(s); return { s, d, ts, g }; }), [items]);
  const traces = useMemo(() => items.map((it, i) => ({ pts: prep[i].s.map((s) => [s.lat, s.lon] as LatLon), color: it.color, width: items.length > 1 ? 3 : 4, v: items.length > 1 ? undefined : prep[i].s.map((s) => s.v) })), [prep]);
  const t3 = useMemo(() => items.map((it, i) => ({ s: prep[i].s, color: it.color })), [prep]);
  const lanes = useMemo(() => items.map((it, i) => ({ label: it.label, color: it.color, samples: prep[i].s, ch: it.rec?.ch, ...(it.rec ? carOf(it.rec) : { weightKg: 1500 }), t0: it.t0 })), [prep]);
  const now = items.map((it, i) => sampleAt(prep[i].s, Math.min(it.t0 + c.t, it.t1)) ?? prep[i].s[0]);
  const cmp = useMemo(() => (byPlace ? items.slice(1).map((it) => compareLaps({ s: items[0].samples, t0: items[0].t0, t1: items[0].t1 }, { s: it.samples, t0: it.t0, t1: it.t1 })) : []), [items]);
  // gap: how long ago the first car was where this one is now
  const gap = (i: number) => {
    if (!i) return NaN;
    const end = items[i].t1 - items[i].t0;
    if (byPlace) return c.t >= end ? end - (items[0].t1 - items[0].t0) : cmp[i - 1].d.length ? interp(cmp[i - 1].tLap, cmp[i - 1].delta, c.t) : NaN;
    const tc = Math.min(c.t, end), d = interp(prep[i].ts, prep[i].d, items[i].t0 + tc) - interp(prep[i].ts, prep[i].d, items[i].t0), d0 = d + interp(prep[0].ts, prep[0].d, items[0].t0);
    if (d0 > prep[0].d[prep[0].d.length - 1]) return NaN;      // the first car never got this far
    return d < 1 ? 0 : tc - (interp(prep[0].d, prep[0].ts, d0) - items[0].t0);
  };
  const h = wide ? Math.max(180, win.height - 250) : Math.max(260, win.height * 0.42);
  return (
    <Page>
      <Row style={{ marginBottom: 10 }}>
        <Seg items={[['map', 'Map'], ['alt', '3D height'], ['speed', '3D speed']]} value={view} onChange={setView} />
        {view === 'map' ? <Btn small kind={follow ? 'on' : 'plain'} title="Follow car" onPress={() => setFollow(!follow)} /> : null}
      </Row>
      {view === 'map'
        ? <MapView key={follow ? 'f' : 'a'} height={h} traces={traces} fit={follow ? undefined : traces[0].pts} fitKey="replay" follow={follow ? [now[0].lat, now[0].lon] : null} cars={now.map((s, i) => ({ at: [s.lat, s.lon] as LatLon, hdg: s.hdg, color: items[i].color }))} />
        : <View3D height={h} traces={t3} up={view} cars={now.map((s, i) => ({ s, color: items[i].color }))} />}
      <Scrub value={c.t} max={len} onChange={(t) => { c.t = t; bump(); }} />
      <Row>
        <Btn title={c.play ? 'Pause' : 'Play'} kind="main" onPress={() => { if (!c.play && c.t >= len) c.t = 0; c.play = !c.play; c.at = Date.now(); bump(); }} />
        <Text style={[num, { fontSize: 22, marginHorizontal: 6 }]}>{len > 60 ? lapTime(c.t, 1) : c.t.toFixed(2)}</Text>
        <Seg items={[[0.25, '¼×'], [0.5, '½×'], [1, '1×'], [2, '2×'], [5, '5×']]} value={rate} onChange={setRate} />
      </Row>
      {items.map((it, i) => {
        const g = prep[i].g, at = it.t0 + c.t, gp = gap(i);
        return (
          <View key={i} style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: it.color }} />
            <Text style={[T.body, { flex: 1 }]} numberOfLines={1}>{it.label}{i && Number.isFinite(gp) ? `  ${signed(gp)} s` : ''}</Text>
            <Text style={[T.dim, { width: 130, textAlign: 'right' }]}>{interp(prep[i].ts, g.lon, at).toFixed(2)} g  {Math.abs(interp(prep[i].ts, g.lat, at)).toFixed(2)} g side</Text>
            <Text style={[num, { fontSize: 24, width: 92, textAlign: 'right' }]}>{S(now[i].v, 0)}<Text style={T.dim}> {SU()}</Text></Text>
          </View>
        );
      })}
      <PlayCharts lanes={lanes} t={c.t} len={len} onSeek={(t) => { c.t = t; bump(); }} onOpen={() => { c.play = false; bump(); }} />
    </Page>
  );
}
