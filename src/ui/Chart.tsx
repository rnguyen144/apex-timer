// Line chart with a cursor you drag; several charts can share one cursor.
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Text, View } from 'react-native';
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg';
import { interp } from '../core/trace';
import { C, T } from './kit';

export interface Line2 { label: string; color: string; x: number[]; y: number[] }
const nice = (span: number, n: number) => {
  const raw = Math.max(span, 1e-9) / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f > 5 ? 10 : f > 2 ? 5 : f > 1 ? 2 : 1) * p;
};
const tick = (v: number, step: number) => v.toFixed(Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));

export function Chart({ title, lines, height = 170, unit = '', xUnit = '', cursor, onCursor, zero, digits = 1 }: {
  title: string; lines: Line2[]; height?: number; unit?: string; xUnit?: string; cursor?: number | null; onCursor?: (x: number) => void; zero?: boolean; digits?: number;
}) {
  const [w, setW] = useState(0);
  const L = 38, R = 8, top = 8, B = 20;
  const view = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = zero ? 0 : Infinity, y1 = zero ? 0 : -Infinity;
    for (const l of lines) for (let i = 0; i < l.x.length; i++) {
      if (!Number.isFinite(l.y[i])) continue;
      x0 = Math.min(x0, l.x[i]); x1 = Math.max(x1, l.x[i]); y0 = Math.min(y0, l.y[i]); y1 = Math.max(y1, l.y[i]);
    }
    if (!(x1 > x0)) return null;
    if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
    const ys = nice(y1 - y0, 4), xs = nice(x1 - x0, 5);
    y0 = Math.floor(y0 / ys) * ys; y1 = Math.ceil(y1 / ys) * ys;
    const pw = Math.max(1, w - L - R), ph = height - top - B;
    const X = (x: number) => L + ((x - x0) / (x1 - x0)) * pw, Y = (y: number) => top + (1 - (y - y0) / (y1 - y0)) * ph;
    const paths = lines.map((l) => {
      const step = Math.max(1, Math.floor(l.x.length / (pw * 1.5)));
      let d = '', pen = false;
      for (let i = 0; i < l.x.length; i += step) {
        if (!Number.isFinite(l.y[i])) { pen = false; continue; }
        d += `${pen ? 'L' : 'M'}${X(l.x[i]).toFixed(1)} ${Y(l.y[i]).toFixed(1)}`; pen = true;
      }
      return d;
    });
    const gx: number[] = [], gy: number[] = [];
    for (let v = Math.ceil(x0 / xs) * xs; v <= x1 + 1e-9; v += xs) gx.push(v);
    for (let v = y0; v <= y1 + ys * 0.01; v += ys) gy.push(v);
    return { x0, x1, pw, X, Y, paths, gx, gy, xs, ys };
  }, [lines, w, height, zero]);

  const live = useRef({ view, onCursor }); live.current = { view, onCursor };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !!live.current.onCursor,
    onMoveShouldSetPanResponder: (_, g) => !!live.current.onCursor && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: (e) => move(e.nativeEvent.locationX),
    onPanResponderMove: (e) => move(e.nativeEvent.locationX),
  })).current;
  const move = (px: number) => {
    const { view: v, onCursor: f } = live.current;
    if (v && f) f(Math.max(v.x0, Math.min(v.x1, v.x0 + ((px - L) / v.pw) * (v.x1 - v.x0))));
  };
  const cx = cursor === null || cursor === undefined || !view ? null : Math.max(view.x0, Math.min(view.x1, cursor));
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, marginBottom: 2 }}>
        <Text style={[T.dim, { color: C.text, fontWeight: '600' }]}>{title}{cx !== null ? ` at ${cx.toFixed(view!.xs < 1 ? 2 : view!.xs < 10 ? 1 : 0)} ${xUnit}` : ''}</Text>
        {lines.map((l, i) => lines.length === 1 && cx === null ? null : <Text key={i} style={{ color: l.color, fontSize: 13, fontVariant: ['tabular-nums'] }}>{lines.length > 1 ? l.label : ''}{cx !== null && l.x.length ? ` ${interp(l.x, l.y, cx).toFixed(digits)} ${unit}` : ''}</Text>)}
      </View>
      <View style={{ height }} onLayout={(e) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}>
        {w > 0 && view ? (
          <Svg width={w} height={height} pointerEvents="none">
            {view.gy.map((v) => <React.Fragment key={'y' + v}><Line x1={L} x2={w - R} y1={view.Y(v)} y2={view.Y(v)} stroke={Math.abs(v) < 1e-9 ? C.dim : C.line} strokeWidth={0.7} /><SvgText x={L - 5} y={view.Y(v) + 4} fontSize={11} fill={C.dim} textAnchor="end">{tick(v, view.ys)}</SvgText></React.Fragment>)}
            {view.gx.map((v) => <SvgText key={'x' + v} x={view.X(v)} y={height - 5} fontSize={11} fill={C.dim} textAnchor="middle">{tick(v, view.xs)}</SvgText>)}
            {view.paths.map((d, i) => <Path key={i} d={d} stroke={lines[i].color} strokeWidth={2} fill="none" strokeLinejoin="round" />)}
            {cx !== null ? <Line x1={view.X(cx)} x2={view.X(cx)} y1={top} y2={height - B} stroke={C.text} strokeWidth={1} /> : null}
          </Svg>
        ) : w > 0 ? <Text style={[T.dim, { textAlign: 'center', marginTop: height / 2 - 10 }]}>No data</Text> : null}
      </View>
    </View>
  );
}
