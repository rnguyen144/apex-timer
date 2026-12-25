// The driven line in 3D: height above the ground plane is altitude or speed. Drag to turn it, pinch to zoom.
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import type { Sample } from '../core/types';
import { toLocal } from '../core/geo';
import { C, useBump } from './kit';
import { speedColor } from './MapView';

export function View3D({ traces, cars, up, height = 300 }: { traces: { s: Sample[]; color: string }[]; cars: { s: Sample; color: string }[]; up: 'alt' | 'speed'; height?: number }) {
  const bump = useBump(), [w, setW] = useState(0);
  const cam = useRef({ yaw: 0.6, tilt: 0.95, zoom: 1 }).current;
  const world = useMemo(() => {
    const all = traces.flatMap((t) => t.s);
    if (!all.length) return null;
    const la = all[0].lat, lo = all[0].lon;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const zOf = (s: Sample) => (up === 'alt' ? s.alt : s.v);
    for (const s of all) {
      const [x, y] = toLocal(s.lat, s.lon, la, lo), z = zOf(s);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    const size = Math.max(x1 - x0, y1 - y0, 20), rise = up === 'speed' ? 0.28 / Math.max(z1 - z0, 5) : Math.min(8 / size, 0.25 / Math.max(z1 - z0, 0.5));
    const pt = (s: Sample): [number, number, number] => { const [x, y] = toLocal(s.lat, s.lon, la, lo); return [(x - (x0 + x1) / 2) / size, (y - (y0 + y1) / 2) / size, (zOf(s) - z0) * rise]; };
    const vmax = Math.max(...traces.map((t) => t.s.reduce((a, s) => Math.max(a, s.v), 1)));
    return { pt, vmax, lines: traces.map((t) => { const k = Math.max(1, Math.floor(t.s.length / 260)); return t.s.filter((_, i) => i % k === 0 || i === t.s.length - 1).map((s) => ({ p: pt(s), v: s.v })); }) };
  }, [traces, up]);

  const g0 = useRef({ yaw: 0, tilt: 0, zoom: 1, d: 0 });
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { g0.current = { ...cam, d: 0 }; },
    onPanResponderMove: (e, g) => {
      const t = e.nativeEvent.touches;
      if (t && t.length > 1) { const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY); if (!g0.current.d) g0.current.d = d; cam.zoom = Math.max(0.5, Math.min(6, (g0.current.zoom * d) / g0.current.d)); }
      else if (!g0.current.d) { cam.yaw = g0.current.yaw + g.dx * 0.01; cam.tilt = Math.max(0.1, Math.min(1.5, g0.current.tilt - g.dy * 0.006)); }
      bump();
    },
  })).current;

  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), ct = Math.cos(cam.tilt), st = Math.sin(cam.tilt), k = Math.min(w, height * 1.35) * 0.8 * cam.zoom;
  const P = ([x, y, z]: [number, number, number]): [number, number] => { const a = x * cy - y * sy, b = x * sy + y * cy, depth = 1 / (1 + 0.35 * (b * st - z * ct)); return [w / 2 + a * k * depth, height * 0.55 - (b * ct + z * st) * k * depth]; };
  const f = (p: [number, number]) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  return (
    <View style={{ height, backgroundColor: '#0f1318', borderRadius: 12, overflow: 'hidden' }} onLayout={(e) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}>
      {w > 0 && world ? (
        <Svg width={w} height={height} pointerEvents="none">
          {[-0.5, -0.25, 0, 0.25, 0.5].map((v) => { const a = P([v, -0.5, 0]), b = P([v, 0.5, 0]), c = P([-0.5, v, 0]), d = P([0.5, v, 0]); return <React.Fragment key={v}><Line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={C.line} strokeWidth={0.7} /><Line x1={c[0]} y1={c[1]} x2={d[0]} y2={d[1]} stroke={C.line} strokeWidth={0.7} /></React.Fragment>; })}
          {world.lines.map((l, i) => <Path key={'s' + i} d={'M' + l.map((q) => f(P([q.p[0], q.p[1], 0]))).join('L')} stroke="#000" strokeWidth={3} opacity={0.5} fill="none" />)}
          {world.lines[0]?.filter((_, i) => i % 6 === 0).map((q, i) => { const a = P(q.p), b = P([q.p[0], q.p[1], 0]); return <Line key={'w' + i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={speedColor(q.v / world.vmax)} strokeWidth={1} opacity={0.35} />; })}
          {traces.length === 1
            ? world.lines[0].slice(1).map((q, i) => <Path key={i} d={`M${f(P(world.lines[0][i].p))}L${f(P(q.p))}`} stroke={speedColor(q.v / world.vmax)} strokeWidth={3.5} strokeLinecap="round" />)
            : world.lines.map((l, i) => <Path key={'l' + i} d={'M' + l.map((q) => f(P(q.p))).join('L')} stroke={traces[i].color} strokeWidth={3} fill="none" />)}
          {cars.map((c, i) => { const [x, y] = P(world.pt(c.s)); return <Circle key={'c' + i} cx={x} cy={y} r={7} fill={c.color} stroke="#fff" strokeWidth={2} />; })}
        </Svg>
      ) : null}
    </View>
  );
}
