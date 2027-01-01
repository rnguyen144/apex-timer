// Line chart with a cursor you drag; several charts can share one cursor and one window.
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { interp } from '../core/trace';
import { linePath, nice, tickText, visible } from '../core/plot';
import { C, num, T } from './kit';

export interface Line2 { label: string; color: string; x: number[]; y: number[]; /** How to write a value of y. */ text?: (y: number) => string; /** The newest value, shown while there is no cursor. */ now?: string }
const L = 42, R = 8, TOP = 8, B = 20;

export function Chart({ title, lines, height = 170, unit = '', xUnit = '', cursor, onCursor, zero, digits = 1, win, onWin, noX, right, dragOnly, own }: {
  title: string; lines: Line2[]; height?: number; unit?: string; xUnit?: string; cursor?: number | null; onCursor?: (x: number) => void; zero?: boolean; digits?: number;
  /** Shown part of the x axis; two fingers change it. */ win?: [number, number]; onWin?: (w: [number, number]) => void; noX?: boolean; right?: React.ReactNode; /** A touch alone doesn't move the cursor, only a drag sideways. */ dragOnly?: boolean; /** Lines run from 0 to 1, each on its own scale. */ own?: boolean;
}) {
  const [w, setW] = useState(0), b = noX ? 6 : B, id = useMemo(() => 'c' + Math.random().toString(36).slice(2), []);
  const view = useMemo(() => {
    let x0 = win?.[0] ?? Infinity, x1 = win?.[1] ?? -Infinity, y0 = zero ? 0 : Infinity, y1 = zero ? 0 : -Infinity;
    if (!win) for (const l of lines) if (l.x.length) { x0 = Math.min(x0, l.x[0]); x1 = Math.max(x1, l.x[l.x.length - 1]); }
    if (!(x1 > x0)) return null;
    const vis = lines.map((l) => visible(l.x, l.y, x0, x1));
    for (const v of vis) { y0 = Math.min(y0, v.min); y1 = Math.max(y1, v.max); }
    if (own) { y0 = 0; y1 = 1; }
    if (!(y1 >= y0)) return null;
    if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
    const low = y0, high = y1, ph = height - TOP - b, ys = nice(y1 - y0, ph > 90 ? 4 : 2), pw = Math.max(1, w - L - R), xs = nice(x1 - x0, Math.min(6, pw / 60));
    y0 = Math.floor(y0 / ys + 1e-9) * ys; y1 = Math.ceil(y1 / ys - 1e-9) * ys;
    const X = (x: number) => L + ((x - x0) / (x1 - x0)) * pw, Y = (y: number) => TOP + (1 - (y - y0) / (y1 - y0)) * ph;
    const paths = lines.map((l, i) => linePath(l.x, l.y, vis[i].from, vis[i].to, X, Y, pw));
    const gx: number[] = [], gy: number[] = [];
    for (let v = Math.ceil(x0 / xs - 1e-9) * xs; v <= x1 + 1e-9; v += xs) gx.push(v);
    for (let v = y0; v <= y1 + ys * 0.01; v += ys) gy.push(v);
    return { x0, x1, pw, X, Y, paths, gx, gy, xs, ys, low, high };
  }, [lines, w, height, zero, win?.[0], win?.[1], b, own]);

  const live = useRef({ view, onCursor, onWin, dragOnly }); live.current = { view, onCursor, onWin, dragOnly };
  const pinch = useRef<{ d: number; c: number; w: [number, number] } | null>(null);
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !!live.current.onCursor && !live.current.dragOnly,
    onMoveShouldSetPanResponder: (e, g) => !!live.current.onCursor && (e.nativeEvent.touches.length > 1 || Math.abs(g.dx) > Math.abs(g.dy)),
    onPanResponderTerminationRequest: () => !pinch.current,
    onPanResponderGrant: (e) => { pinch.current = null; move(e.nativeEvent.locationX); },
    onPanResponderMove: (e) => {
      const t = e.nativeEvent.touches, v = live.current.view, f = live.current.onWin;
      if (t.length < 2 || !f || !v) { if (!pinch.current) move(e.nativeEvent.locationX); return; }
      const d = Math.max(30, Math.abs(t[0].pageX - t[1].pageX)), c = (t[0].pageX + t[1].pageX) / 2;
      if (!pinch.current) { pinch.current = { d, c, w: [v.x0, v.x1] }; return; }
      // the point between the fingers stays between them
      const p = pinch.current, span = (p.w[1] - p.w[0]) * (p.d / d), mid = (p.w[0] + p.w[1]) / 2 - ((c - p.c) / v.pw) * span;
      f([mid - span / 2, mid + span / 2]);
    },
    onPanResponderRelease: () => { pinch.current = null; },
  })).current;
  const move = (px: number) => {
    const { view: v, onCursor: f } = live.current;
    if (v && f) f(Math.max(v.x0, Math.min(v.x1, v.x0 + ((px - L) / v.pw) * (v.x1 - v.x0))));
  };
  const has = cursor !== null && cursor !== undefined && !!view, cx = has ? Math.max(view.x0, Math.min(view.x1, cursor)) : null;
  const at = (l: Line2) => { const v = cx === null || !l.x.length || cx < l.x[0] - 1e-6 || cx > l.x[l.x.length - 1] + 1e-6 ? NaN : interp(l.x, l.y, cx); return Number.isFinite(v) ? l.text?.(v) ?? v.toFixed(digits) : '--'; };
  // drawn once: a moving cursor is a line on top of it
  const plot = useMemo(() => (w > 0 && view ? (
    <Svg width={w} height={height} pointerEvents="none">
      <Defs><ClipPath id={id}><Rect x={L} y={0} width={view.pw} height={height} /></ClipPath></Defs>
      {view.gy.map((v) => <React.Fragment key={'y' + v}><Line x1={L} x2={w - R} y1={view.Y(v)} y2={view.Y(v)} stroke={Math.abs(v) < 1e-9 ? C.dim : C.line} strokeWidth={0.7} />{own ? null : <SvgText x={L - 5} y={view.Y(v) + 4} fontSize={11} fill={C.dim} textAnchor="end">{tickText(v, view.ys)}</SvgText>}</React.Fragment>)}
      {noX ? null : view.gx.map((v) => <SvgText key={'x' + v} x={view.X(v)} y={height - 5} fontSize={11} fill={C.dim} textAnchor="middle">{tickText(v, view.xs)}</SvgText>)}
      <G clipPath={`url(#${id})`}>{view.paths.map((d, i) => <Path key={i} d={d || 'M0 0'} stroke={lines[i].color} strokeWidth={2} fill="none" strokeLinejoin="round" />)}</G>
    </Svg>
  ) : null), [view]);
  return (
    <View style={{ marginBottom: noX ? 4 : 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, marginBottom: 2, alignItems: 'baseline' }}>
        {title || (cx !== null && !noX) ? <Text style={[T.dim, { color: C.text, fontWeight: '600' }]}>{[title, cx !== null && !noX ? `at ${tickText(cx, view!.xs / 10)} ${xUnit}` : ''].filter(Boolean).join(' ')}</Text> : null}
        {lines.length > 1 || own ? lines.map((l, i) => <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}><View style={{ width: 10, height: 3, borderRadius: 2, backgroundColor: l.color }} /><Text style={{ color: C.text, fontSize: 13, fontVariant: ['tabular-nums'] }}>{l.label} {cx !== null ? at(l) : l.now ?? ''}</Text></View>)
          : cx !== null ? <Text style={[num, { fontSize: 14 }]}>{at(lines[0])} <Text style={T.dim}>{unit}</Text></Text> : lines[0]?.now ? <Text style={[num, { fontSize: 14 }]}>{lines[0].now}</Text> : view ? <Text style={[T.dim, { fontVariant: ['tabular-nums'] }]}>{view.low.toFixed(digits)} to {view.high.toFixed(digits)} {unit}</Text> : null}
        {right ? <View style={{ flex: 1, alignItems: 'flex-end' }}>{right}</View> : null}
      </View>
      <View accessibilityLabel={`Chart: ${title || lines.map((l) => l.label).join(', ')}`} style={{ height }} onLayout={(e) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}>
        {plot}
        {plot && cx !== null ? <View pointerEvents="none" style={{ position: 'absolute', left: view!.X(cx) - 0.5, top: TOP, width: 1, height: height - b - TOP, backgroundColor: C.text }} /> : null}
        {!plot && w > 0 ? <Text style={[T.dim, { textAlign: 'center', marginTop: height / 2 - 10 }]}>No data</Text> : null}
      </View>
    </View>
  );
}
