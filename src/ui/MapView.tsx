// Map: tiles with traces, timing lines and cars drawn on top. Drag to move, pinch to zoom.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import type { Gate, LatLon } from '../core/types';
import { bounds, fromWorldPx, metersPerPx, niceMetres, worldPx } from '../core/geo';
import { LAYERS, MAX_ZOOM } from '../io/layers';
import { db } from '../io/db';
import { saveTiles, tileUri } from '../io/tiles';
import { C, say, useBump } from './kit';

export interface Trace { pts: LatLon[]; color: string; width?: number; v?: number[]; vmax?: number }   // v: colour by speed, over 0..vmax or its own range
export interface Car { at: LatLon; hdg: number; color: string; label?: string }
interface Props {
  traces?: Trace[]; tail?: Trace[];                               // tail: the part of a live trace that still grows
  gates?: { g: Gate; color: string }[]; cars?: Car[];
  follow?: LatLon | null; fit?: LatLon[]; fitKey?: string;       // follow a point, or show all of `fit` (again when fitKey changes)
  onCentre?: (c: LatLon) => void; cross?: boolean; focus?: { at: LatLon; zoom: number; key: string } | null;
  height?: number; style?: any;
}
/** What the map shows, for the log. */
export const mapSeen = { at: 0, lat: NaN, lon: NaN, z: 0, layer: '', follows: false, tiles: 0, wanted: 0, traces: 0 };
const BINS = 12, NONE: Trace[] = [];
/** Blue (slow) through green and yellow to red (fast). */
export const speedColor = (f: number) => `hsl(${Math.round(225 * (1 - Math.max(0, Math.min(1, f))))}, 95%, 55%)`;
const clamp = (z: number) => Math.max(2, Math.min(21, z));

export function MapView({ traces = NONE, tail = NONE, gates = [], cars = [], follow, fit, fitKey = '', onCentre, cross, focus, height, style }: Props) {
  const bump = useBump();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const { w, h } = size;
  const cam = useRef({ lat: NaN, lon: NaN, z: 17, following: true, fitted: '', focused: '' }).current;
  const layer = db.settings.layer;

  if (w > 0 && fit?.length && cam.fitted !== fitKey + w) {
    const b = bounds(fit);
    if (b) {
      const [ax, ay] = worldPx(b.lat1, b.lon0, 0), [bx, by] = worldPx(b.lat0, b.lon1, 0);
      cam.z = clamp(Math.min(18.5, Math.log2(Math.min(((w - 60) * 0.88) / Math.max(bx - ax, 1e-9), (h * 0.86) / Math.max(by - ay, 1e-9)))));
      [cam.lat, cam.lon] = fromWorldPx((ax + bx) / 2, (ay + by) / 2, 0);
      const [mx, my] = worldPx(cam.lat, cam.lon, cam.z);
      [cam.lat, cam.lon] = fromWorldPx(mx + 28, my, cam.z);      // clear of the buttons on the right
      cam.fitted = fitKey + w;
    }
  }
  if (focus && cam.focused !== focus.key) { [cam.lat, cam.lon] = focus.at; cam.z = focus.zoom; cam.focused = focus.key; cam.following = false; }
  if (follow && (cam.following || Number.isNaN(cam.lat))) [cam.lat, cam.lon] = follow;
  const ok = w > 0 && !Number.isNaN(cam.lat);

  // tiles arrive in the background: look again now and then
  useEffect(() => { const t = setInterval(bump, 700); return () => clearInterval(t); }, []);
  const lat = cam.lat, lon = cam.lon;
  useEffect(() => { if (!Number.isNaN(lat)) onCentre?.([lat, lon]); }, [lat, lon]);

  const org = useRef<Pt | null>(null), sheet = useRef<Sheet | null>(null);
  const g0 = useRef<{ n: number; x: number; y: number; d: number; z: number; cx: number; cy: number } | null>(null);
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { g0.current = null; }, onPanResponderRelease: () => { g0.current = null; },
    onPanResponderMove: (e) => {
      const t = e.nativeEvent.touches?.length ? e.nativeEvent.touches : [e.nativeEvent as any];
      if (Number.isNaN(cam.lat)) return;
      const n = Math.min(t.length, 2), two = n === 2;
      const x = two ? (t[0].pageX + t[1].pageX) / 2 : t[0].pageX, y = two ? (t[0].pageY + t[1].pageY) / 2 : t[0].pageY;
      const d = two ? Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY) : 0;
      const s = g0.current;
      if (!s || s.n !== n) { const [cx, cy] = worldPx(cam.lat, cam.lon, cam.z); g0.current = { n, x, y, d, z: cam.z, cx, cy }; return; }
      if (two && s.d > 10) cam.z = clamp(s.z + Math.log2(Math.max(d, 1) / s.d));
      if (!two || !cam.following) { cam.following = false; [cam.lat, cam.lon] = fromWorldPx(s.cx - (x - s.x), s.cy - (y - s.y), s.z); }
      bump();
    },
  })).current;

  const [cx, cy] = ok ? worldPx(cam.lat, cam.lon, cam.z) : [0, 0];
  const px = (p: LatLon): [number, number] => { const [x, y] = worldPx(p[0], p[1], cam.z); return [w / 2 + x - cx, h / 2 + y - cy]; };
  const tiles: React.ReactNode[] = [], tz = Math.max(1, Math.min(MAX_ZOOM, Math.round(cam.z))), k = 2 ** (cam.z - tz), ts = 256 * k;
  let missing = 0;
  const range = (z: number) => { const f = 2 ** (z - cam.z) / 256; return { z, x0: Math.floor((cx - w / 2) * f), x1: Math.floor((cx + w / 2) * f), y0: Math.floor((cy - h / 2) * f), y1: Math.floor((cy + h / 2) * f) }; };
  if (ok) {
    const r = range(tz);
    for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) {
      const box = { position: 'absolute' as const, left: w / 2 + x * ts - cx, top: h / 2 + y * ts - cy, width: ts + 0.6, height: ts + 0.6 };
      const uri = tileUri(layer, tz, x, y);
      if (uri) { tiles.push(<Image key={`${layer}${tz}/${x}/${y}`} source={{ uri }} fadeDuration={0} style={box} />); continue; }
      // until it arrives: the matching quarter of a wider tile, if that one is here
      missing++;
      const up = tz > 3 ? tileUri(layer, tz - 1, x >> 1, y >> 1) : null;
      if (up) tiles.push(<View key={`p${tz}/${x}/${y}`} style={[box, { overflow: 'hidden' }]}><Image source={{ uri: up }} fadeDuration={0} style={{ position: 'absolute', left: -(x & 1) * ts, top: -(y & 1) * ts, width: 2 * ts, height: 2 * ts }} /></View>);
    }
  }
  if (ok) Object.assign(mapSeen, { at: Date.now(), lat: cam.lat, lon: cam.lon, z: cam.z, layer, follows: cam.following, tiles: tiles.length, wanted: missing, traces: traces.length });
  // The traces are drawn on a sheet larger than the screen. Following a car only slides the sheet; it is
  // drawn again after a zoom, or when its edge comes near.
  const o = org.current, z0 = 2 ** cam.z, ax = cx / z0, ay = cy / z0, first = traces[0]?.pts[0] ?? tail[0]?.pts[0];
  if (first) { const [x, y] = worldPx(first[0], first[1], 0); if (!o || Math.hypot(o.x - x, o.y - y) > 0.05) org.current = { x, y }; }
  const sh = sheet.current;
  if (ok && (!sh || sh.z !== cam.z || sh.w !== w || sh.h !== h || Math.abs(ax - sh.x) * z0 > MARGIN || Math.abs(ay - sh.y) * z0 > MARGIN)) sheet.current = { x: ax, y: ay, z: cam.z, w, h };
  const at = sheet.current, slide = at ? { position: 'absolute' as const, left: -MARGIN, top: -MARGIN, transform: [{ translateX: (at.x - ax) * z0 }, { translateY: (at.y - ay) * z0 }] } : null;
  const mpp = ok ? metersPerPx(cam.lat, cam.z) : 1, bar = niceMetres(mpp * 90);
  return (
    <View style={[{ overflow: 'hidden', backgroundColor: '#1a1f26' }, height ? { height, borderRadius: 12 } : { flex: 1 }, style]} onLayout={(e) => setSize({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
      <View style={StyleSheet.absoluteFill} {...pan.panHandlers}>
        {tiles}
        {ok && slide && org.current ? <View pointerEvents="none" style={slide}>
          <TraceSheet traces={traces} org={org.current} at={at!} />
          {tail.length ? <View style={{ position: 'absolute', left: 0, top: 0 }}><TraceSheet traces={tail} org={org.current} at={at!} /></View> : null}
        </View> : null}
        {ok ? (
          <Svg width={w} height={h} style={StyleSheet.absoluteFill} pointerEvents="none">
            {gates.map(({ g, color }, i) => {
              const [ax, ay] = px(g.a), [bx, by] = px(g.b), mx = (ax + bx) / 2, my = (ay + by) / 2, a = (g.dir * Math.PI) / 180;
              return <React.Fragment key={'g' + i}><Line x1={ax} y1={ay} x2={bx} y2={by} stroke="#000" strokeWidth={6} /><Line x1={ax} y1={ay} x2={bx} y2={by} stroke={color} strokeWidth={3.5} /><Path d={arrow(mx + 16 * Math.sin(a), my - 16 * Math.cos(a), g.dir, 7)} fill={color} stroke="#000" strokeWidth={1} /></React.Fragment>;
            })}
            {cars.map((c, i) => { const [x, y] = px(c.at); return <React.Fragment key={'c' + i}><Circle cx={x} cy={y} r={13} fill={c.color} opacity={0.3} /><Path d={arrow(x, y, c.hdg, 10)} fill={c.color} stroke="#fff" strokeWidth={1.5} /></React.Fragment>; })}
            {cross ? <><Line x1={w / 2 - 14} x2={w / 2 + 14} y1={h / 2} y2={h / 2} stroke="#fff" strokeWidth={1.5} /><Line x1={w / 2} x2={w / 2} y1={h / 2 - 14} y2={h / 2 + 14} stroke="#fff" strokeWidth={1.5} /></> : null}
          </Svg>
        ) : null}
      </View>
      {!ok ? <Text style={{ color: C.dim, textAlign: 'center', marginTop: 60 }}>Waiting for a position</Text> : null}
      <View style={{ position: 'absolute', right: 8, top: 8, gap: 6 }} pointerEvents="box-none">
        <Tool label="Zoom in" text="+" onPress={() => { cam.z = clamp(cam.z + 1); bump(); }} />
        <Tool label="Zoom out" text="−" onPress={() => { cam.z = clamp(cam.z - 1); bump(); }} />
        <Tool label="Switch map" text={layer === 'satellite' ? 'Street' : 'Photo'} onPress={() => { db.set({ layer: layer === 'satellite' ? 'street' : 'satellite' }); bump(); }} />
        {follow && !cam.following ? <Tool label="Follow" text="Follow" onPress={() => { cam.following = true; bump(); }} /> : null}
        {fit?.length ? <Tool label="Show all" text="All" onPress={() => { cam.fitted = ''; bump(); }} /> : null}
        <Tool label="Save map area" text="Save" onPress={() => { if (!ok) return; const n = saveTiles(layer, [0, 1, 2].map((d) => range(tz + d))); say(n ? `Downloading ${n} map tiles` : 'This area is already saved', n ? 'They stay on the phone, so the map works on the board\'s Wi-Fi.' : ''); }} />
      </View>
      {ok ? <View style={{ position: 'absolute', left: 10, bottom: 8 }} pointerEvents="none">
        <View style={{ width: bar / mpp, height: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: '#000' }} />
        <Text style={st.cap}>{bar >= 1000 ? `${bar / 1000} km` : `${bar} m`}   {LAYERS[layer].credit}</Text>
      </View> : null}
    </View>
  );
}
// ---- traces
interface Pt { x: number; y: number }                       // world pixels at zoom 0
interface Sheet extends Pt { z: number; w: number; h: number }
interface Part { color: string; width: number; d: string }
const MARGIN = 140, UNIT = 2 ** 20;
const cache = new WeakMap<Trace, { org: Pt; parts: Part[] }>();

/** A trace as path data relative to `org`, one part per colour. Worked out once per trace. */
function partsOf(t: Trace, org: Pt): Part[] {
  const c = cache.get(t);
  if (c && c.org === org) return c.parts;
  const P: string[] = [], V: number[] = [], n = t.pts.length;
  // points closer together than this can't be told apart at any zoom, and a parked car has thousands
  const gap = 0.8 / (metersPerPx(t.pts[0]?.[0] ?? 0, 0) / UNIT);
  let lx = NaN, ly = NaN;
  for (let i = 0; i < n; i++) {
    const [wx, wy] = worldPx(t.pts[i][0], t.pts[i][1], 0), x = (wx - org.x) * UNIT, y = (wy - org.y) * UNIT;
    if (i && i < n - 1 && Math.hypot(x - lx, y - ly) < gap) continue;
    P.push(`${x.toFixed(1)} ${y.toFixed(1)}`); if (t.v) V.push(t.v[i]);
    lx = x; ly = y;
  }
  const parts: Part[] = [];
  if (P.length > 1 && !t.v) parts.push({ color: t.color, width: t.width ?? 3, d: 'M' + P.join('L') });
  else if (P.length > 1) {
    let lo = Infinity, hi = -Infinity;
    if (t.vmax !== undefined) { lo = 0; hi = t.vmax; } else for (const v of V) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const bins = new Array<string>(BINS).fill('');
    let was = -1;
    for (let i = 1; i < P.length; i++) {
      const k = Math.max(0, Math.min(BINS - 1, Math.floor((((V[i] + V[i - 1]) / 2 - lo) / (hi - lo || 1)) * BINS)));
      bins[k] += k === was ? `L${P[i]}` : `M${P[i - 1]}L${P[i]}`; was = k;
    }
    bins.forEach((d, k) => { if (d) parts.push({ color: speedColor(k / (BINS - 1)), width: t.width ?? 4, d }); });
  }
  cache.set(t, { org, parts });
  return parts;
}

/** All traces, drawn only when they, the zoom or the sheet's place change. */
const TraceSheet = React.memo(function TraceSheet({ traces, org, at }: { traces: Trace[]; org: Pt; at: Sheet }) {
  const paths = useMemo(() => {
    const m = new Map<string, Part>();
    for (const t of traces) for (const p of partsOf(t, org)) { const k = p.color + p.width, q = m.get(k); if (q) q.d += p.d; else m.set(k, { ...p }); }
    return [...m.values()];
  }, [traces, org]);
  const K = 2 ** at.z, S = K / UNIT, W = at.w + 2 * MARGIN, H = at.h + 2 * MARGIN;
  return (
    <Svg width={W} height={H}>
      {paths.map((t) => <Path key={t.color + t.width} d={t.d} transform={`translate(${W / 2 + (org.x - at.x) * K} ${H / 2 + (org.y - at.y) * K}) scale(${S})`} stroke={t.color} strokeWidth={t.width / S} strokeLinecap="round" strokeLinejoin="round" fill="none" />)}
    </Svg>
  );
});

const Tool = ({ label, text, onPress }: { label: string; text: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [st.tool, pressed && { opacity: 0.6 }]}><Text style={{ color: C.text, fontWeight: '700', fontSize: text.length > 1 ? 12 : 20 }}>{text}</Text></Pressable>
);
function arrow(x: number, y: number, hdg: number, r: number): string {
  const a = (hdg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
  return ([[0, -1], [0.7, 0.8], [0, 0.4], [-0.7, 0.8]] as const).map(([u, v], i) => `${i ? 'L' : 'M'}${(x + (u * c - v * s) * r).toFixed(1)} ${(y + (u * s + v * c) * r).toFixed(1)}`).join('') + 'Z';
}
const st = StyleSheet.create({
  tool: { minWidth: 42, height: 38, paddingHorizontal: 8, borderRadius: 9, backgroundColor: 'rgba(18,22,28,0.86)', alignItems: 'center', justifyContent: 'center' },
  cap: { color: '#fff', fontSize: 10, marginTop: 2, textShadowColor: '#000', textShadowRadius: 3 },
});
