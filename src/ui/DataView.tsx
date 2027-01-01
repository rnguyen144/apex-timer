// The workbench for a recording: any channel, zoomed together, against time or distance, against each other, as a dyno, or as numbers.
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Text, View } from 'react-native';
import Svg, { Path, Rect, Text as SvgText } from 'react-native-svg';
import { channelsOf, chosenOf, dynoPulls, range, type Ch, type ViewKind } from '../core/channels';
import { chAt, type Channels } from '../core/cardata';
import { shown } from '../core/obd';
import { clampWin, linePath, nice, pageOf, stretch, tickText } from '../core/plot';
import { cumDist, interp, sampleAt } from '../core/trace';
import { MILE } from '../core/units';
import type { Gate, LatLon, Sample } from '../core/types';
import { db } from '../io/db';
import { Chart, type Line2 } from './Chart';
import { Btn, C, Card, Empty, Field, Item, num, Page, Row, Seg, SERIES, T, useNav } from './kit';
import { MapView, speedColor } from './MapView';
import { Chip, TableRow, useDb } from './parts';

/** The chosen channels for this kind of view, and the button that changes them. */
function useChosen(kind: ViewKind, all: Ch[], onOpen?: () => void) {
  useDb();
  const nav = useNav(), get = () => chosenOf(kind, all, db.settings.views[kind]), n = all.filter((c) => c.car).length;
  const open = () => { onOpen?.(); nav.push('Signals', <PickChannels title="Shown, from top to bottom" all={all} get={get} set={(list) => db.set({ views: { ...db.settings.views, [kind]: list } })} reset={() => { const v = { ...db.settings.views }; delete v[kind]; db.set({ views: v }); }} />); };
  const ids = get();
  return { ids, open, button: (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
      <Btn small kind="main" title="Choose signals" onPress={open} />
      <Text style={[T.dim, { flex: 1 }]}>{ids.length} of {all.length} shown. {n ? `${n} are from the car.` : 'This recording has no data from the car.'}</Text>
    </View>) };
}

export function DataView({ kind, samples, ch, weightKg, gears, zero, gates, mapKey, map = true }: {
  kind: ViewKind; samples: Sample[]; ch?: Channels; weightKg: number; gears?: number[]; /** GPS time that counts as 0 */ zero?: number; gates?: { g: Gate; color: string }[]; mapKey: string; map?: boolean;
}) {
  useDb();
  const nav = useNav(), st = db.settings, u = st.units, t0 = zero ?? samples[0].t;
  const [tab, setTab] = useState<'charts' | 'xy' | 'dyno' | 'numbers'>('charts'), [win, setW] = useState<[number, number] | null>(null), [cur, setCur] = useState<number | null>(null);
  const all = useMemo(() => channelsOf(samples, ch, { weightKg, gears }), [samples, ch, weightKg, gears]);
  const { ids, button } = useChosen(kind, all);
  // x axis: seconds, or miles / km (feet / metres on short runs)
  const ts = useMemo(() => samples.map((s) => s.t), [samples]), dist = useMemo(() => cumDist(samples), [samples]), d0 = useMemo(() => interp(ts, dist, t0), [ts, dist, t0]);
  const byD = st.axis === 'd', long = dist[dist.length - 1] > 3000, dk = u === 'imperial' ? (long ? MILE : 0.3048) : long ? 1000 : 1, xUnit = !byD ? 's' : u === 'imperial' ? (long ? 'mi' : 'ft') : long ? 'km' : 'm';
  const toX = (t: number) => (byD ? (interp(ts, dist, t) - d0) / dk : t - t0), toT = (x: number) => (byD ? interp(dist, ts, x * dk + d0) : x + t0);
  const full: [number, number] = [toX(ts[0]), toX(ts[ts.length - 1])], w = win ?? full, setWin = (a: number, b: number) => setW(clampWin(full, a, b));
  const lineOf = (c: Ch, color = SERIES[0]) => { const s = shown(c.unit, c.digits, u); return { label: c.label, color, x: c.t.map(toX), y: c.v.map((v) => v * s.k + s.o) }; };
  const charts = useMemo(() => ids.map((id) => { const c = all.find((x) => x.id === id)!, s = shown(c.unit, c.digits, u); return { id, c, s, lines: [lineOf(c)] }; }), [all, ids.join(), byD, u, t0]);
  const over = useMemo(() => lineOf(all[0]), [all, byD, u, t0]);
  const by = all.find((c) => c.id === st.colorBy) ?? all[0], bs = shown(by.unit, by.digits, u);
  const track = useMemo(() => {
    const v = by.t === all[0].t ? by.v : ts.map((t) => chAt(by, t)), ok = v.filter(Number.isFinite).sort((a, b) => a - b), lo = ok[Math.floor(ok.length * 0.01)] ?? 0, hi = ok[Math.floor(ok.length * 0.99)] ?? 1;
    return { lo, hi, traces: [{ pts: samples.map((s) => [s.lat, s.lon] as LatLon), color: SERIES[0], width: 4, v: v.map((x) => (Number.isFinite(x) ? Math.max(0, x - lo) : 0)), vmax: Math.max(1e-6, hi - lo) }] };
  }, [samples, by]);
  const pts = track.traces[0].pts, at = cur === null ? null : sampleAt(samples, toT(cur));
  const zoomed = useMemo(() => { if (!win) return pts; const a = toT(win[0]), b = toT(win[1]), p = pts.filter((_, i) => ts[i] >= a && ts[i] <= b); return p.length > 2 ? p : pts; }, [win?.[0], win?.[1], byD, pts]);
  return (
    <View>
      {map ? <>
        <MapView height={250} style={{ marginBottom: 6 }} traces={track.traces} gates={gates} fit={zoomed} fitKey={mapKey + (win ? win.map((x) => x.toFixed(2)).join() : '')} cars={at ? [{ at: [at.lat, at.lon], hdg: at.hdg, color: '#ffffff' }] : []} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Btn small title={`Colour: ${by.label}`} onPress={() => nav.push('Colour the line by', <PickOne all={all} value={by.id} onPick={(colorBy) => db.set({ colorBy })} />)} />
          <Text style={[T.dim, { flex: 1, textAlign: 'right' }]}>{(track.lo * bs.k + bs.o).toFixed(bs.digits)}</Text>
          <Scale /><Text style={T.dim}>{(track.hi * bs.k + bs.o).toFixed(bs.digits)} {bs.unit}</Text>
        </View>
      </> : null}
      <Card>
        <Row style={{ marginBottom: 10, justifyContent: 'space-between' }}>
          <Seg items={[['charts', 'Charts'], ['xy', 'X-Y'], ...(rpmOf(ch) ? [['dyno', 'Dyno'] as ['dyno', string]] : []), ['numbers', 'Numbers']]} value={tab} onChange={setTab} />
        </Row>
        {tab === 'charts' || tab === 'numbers' ? button : null}
        {tab !== 'dyno' ? <>
          <Strip line={over} full={full} w={w} onWin={setWin} cursor={cur} />
          <Row style={{ justifyContent: 'space-between' }}>
            <ZoomRow full={full} win={win} onWin={setW} cursor={cur} />
            <View style={{ marginBottom: 10 }}><Seg items={[['t', 'Time'], ['d', 'Distance']]} value={st.axis} onChange={(axis) => { setW(null); setCur(null); db.set({ axis }); }} /></View>
          </Row>
        </> : null}
        {tab === 'charts' ? <>
          <Text style={[T.dim, { marginBottom: 6 }]}>{cur === null ? 'Drag along a chart to read values. Two fingers zoom.' : `At ${tickText(cur, nice(w[1] - w[0], 6) / 10)} ${xUnit}`}</Text>
          {charts.map(({ id, c, s, lines }, i) => <Chart key={id} title={c.label} lines={lines} unit={s.unit} digits={s.digits} xUnit={xUnit} height={i === charts.length - 1 ? 124 : 104} noX={i < charts.length - 1} win={w} onWin={(x) => setWin(x[0], x[1])} cursor={cur} onCursor={setCur} />)}
        </> : tab === 'numbers' ? <Numbers list={all} first={ids} a={toT(w[0])} b={toT(w[1])} at={cur === null ? null : toT(cur)} />
          : tab === 'xy' ? <Scatter kind={kind} all={all} a={toT(w[0])} b={toT(w[1])} ts={ts} /> : <Dyno samples={samples} ch={ch} weightKg={weightKg} gears={gears} />}
      </Card>
    </View>
  );
}
const rpmOf = (ch?: Channels) => ch?.rpm ?? ch?.['p987.rpm'];
const Scale = () => { const n = 24; return <View style={{ flexDirection: 'row' }}>{Array.from({ length: n }, (_, i) => <View key={i} style={{ width: 4, height: 8, backgroundColor: speedColor(i / (n - 1)) }} />)}</View>; };

/** The whole recording in small, with the shown part marked: drag to move it. */
function Strip({ line, full, w, onWin, cursor }: { line: { x: number[]; y: number[] }; full: [number, number]; w: [number, number]; onWin: (a: number, b: number) => void; cursor: number | null }) {
  const [px, setPx] = useState(0), H = 40;
  const X = (v: number) => ((v - full[0]) / (full[1] - full[0])) * px, d = useMemo(() => { if (!px) return ''; const m = Math.max(1e-6, line.y.reduce((a, x) => (x > a ? x : a), 0)); return linePath(line.x, line.y, 0, line.x.length - 1, X, (v) => H - 3 - (v / m) * (H - 8), px); }, [line, px, full[0], full[1]]);
  const live = useRef({ full, w, onWin, px }); live.current = { full, w, onWin, px };
  const go = (x: number) => { const l = live.current, s = l.w[1] - l.w[0], v = l.full[0] + (x / l.px) * (l.full[1] - l.full[0]); if (s < (l.full[1] - l.full[0]) * 0.999) l.onWin(v - s / 2, v + s / 2); };
  const pan = useRef(PanResponder.create({ onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false, onPanResponderGrant: (e) => go(e.nativeEvent.locationX), onPanResponderMove: (e) => go(e.nativeEvent.locationX) })).current;
  return (
    <View accessibilityLabel="Overview" onLayout={(e) => setPx(e.nativeEvent.layout.width)} style={{ height: H, marginBottom: 8, backgroundColor: C.raised, borderRadius: 6, overflow: 'hidden' }} {...pan.panHandlers}>
      {px ? <Svg width={px} height={H} pointerEvents="none">
        <Rect x={X(w[0])} y={0} width={Math.max(3, X(w[1]) - X(w[0]))} height={H} fill="#ffffff22" />
        <Path d={d || 'M0 0'} stroke={C.dim} strokeWidth={1.2} fill="none" />
        {cursor !== null ? <Rect x={X(cursor)} y={0} width={1.5} height={H} fill={C.text} /> : null}
      </Svg> : null}
    </View>
  );
}

function Numbers({ list, first, a, b, at }: { list: Ch[]; first: string[]; a: number; b: number; at: number | null }) {
  const [every, setEvery] = useState(false), u = db.settings.units, show = every ? list : list.filter((c) => first.includes(c.id));
  return <>
    <TableRow head cells={['In the shown part', ...(at !== null ? ['Cursor'] : []), 'Lowest', 'Average', 'Highest']} />
    {show.map((c) => { const r = range(c, a, b), s = shown(c.unit, c.digits, u), f = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '--' : (v * s.k + s.o).toFixed(s.digits)); return <TableRow key={c.id} cells={[<View key="n"><Text style={T.body}>{c.label}</Text>{s.unit ? <Text style={T.dim}>{s.unit}</Text> : null}</View>, ...(at !== null ? [f(chAt(c, at))] : []), f(r?.min), f(r?.mean), f(r?.max)]} />; })}
    <Btn small style={{ alignSelf: 'flex-start', marginTop: 10 }} title={every ? 'Only the charted ones' : `All ${list.length} channels`} onPress={() => setEvery(!every)} />
  </>;
}

/** One recording among several: x() gives the place on the shared axis for a GPS time, NaN outside. */
export interface Lane { label: string; color: string; samples: Sample[]; ch?: Channels; weightKg: number; gears?: number[]; x: (t: number) => number }
/** The same channels of several laps or runs on top of each other. Speed is left to the caller's own chart. */
export function CompareChannels({ kind, lanes, xUnit, cursor, onCursor, win, onWin }: { kind: ViewKind; lanes: Lane[]; xUnit: string; cursor: number | null; onCursor: (x: number) => void; win?: [number, number]; onWin?: (w: [number, number]) => void }) {
  useDb();
  const u = db.settings.units;
  const each = useMemo(() => lanes.map((l) => channelsOf(l.samples, l.ch, l)), [lanes]);
  const all = useMemo(() => { const seen = new Map<string, Ch>(); for (const c of each.flat()) if (!seen.has(c.id)) seen.set(c.id, c); return [...seen.values()]; }, [each]);
  const { ids: picked, button } = useChosen(kind, all), ids = picked.filter((id) => id !== 'speed');
  const charts = useMemo(() => ids.map((id) => {
    const c = all.find((x) => x.id === id)!, s = shown(c.unit, c.digits, u);
    return { id, c, s, lines: lanes.flatMap((l, i) => { const h = each[i].find((x) => x.id === id); if (!h) return []; const x: number[] = [], y: number[] = []; h.t.forEach((t, k) => { const at = l.x(t); if (Number.isFinite(at) && !(at < x[x.length - 1])) { x.push(at); y.push(h.v[k] * s.k + s.o); } }); return x.length ? [{ label: l.label, color: l.color, x, y }] : []; }) };
  }), [all, each, ids.join(), u]);
  return <>
    {button}
    {charts.map(({ id, c, s, lines }) => <Chart key={id} title={c.label} lines={lines} unit={s.unit} digits={s.digits} xUnit={xUnit} height={130} cursor={cursor} onCursor={onCursor} win={win} onWin={onWin} />)}
  </>;
}
/** Four lines to a graph: more can't be told apart. */
const fours = <X,>(l: X[]) => Array.from({ length: Math.ceil(l.length / SERIES.length) }, (_, i) => l.slice(i * SERIES.length, (i + 1) * SERIES.length));
export const Together = () => <Seg items={[[false, 'Separate'], [true, 'Together']]} value={db.settings.together} onChange={(together) => db.set({ together })} />;
export const OwnScales = () => <Text style={T.dim}>Each line runs from its own lowest to its own highest value.</Text>;
/** One signal of several in a graph, k-th in the list. */
export function ownScale(c: { label: string; unit: string; digits: number }, k: number, x: number[], y: number[], lo: number, hi: number, now?: number): Line2 {
  const s = shown(c.unit, c.digits, db.settings.units), g = stretch(y, lo, hi), text = (v: number) => (Number.isFinite(v) ? `${(v * s.k + s.o).toFixed(s.digits)} ${s.unit}` : '--');
  return { label: c.label, color: SERIES[k % SERIES.length], x, y: g.y, text: (v) => text(g.back(v)), ...(now === undefined ? {} : { now: text(now) }) };
}
export const OwnCharts = ({ lines, xUnit, ...p }: { lines: Line2[]; xUnit: string; win: [number, number]; cursor?: number; onCursor?: (x: number) => void; dragOnly?: boolean }) =>
  <>{fours(lines).map((l, i) => <Chart key={i} title="" lines={l} own xUnit={xUnit} height={220} {...p} />)}<OwnScales /></>;

/** One recording in a replay or video; t0 is where its clock starts. */
export interface PlayLane { label: string; color: string; samples: Sample[]; ch?: Channels; weightKg: number; gears?: number[]; t0: number }
/** Charts that follow a replay. t: seconds since the start, of len. Drag along one to go there. */
export function PlayCharts({ lanes, t, len, onSeek, onOpen }: { /** keep the same array between drawings */ lanes: PlayLane[]; t: number; len: number; onSeek: (t: number) => void; onOpen?: () => void }) {
  const u = db.settings.units, [span, setSpan] = useState(0);
  const each = useMemo(() => lanes.map((l) => channelsOf(l.samples, l.ch, l)), [lanes]);
  const all = useMemo(() => { const seen = new Map<string, Ch>(); for (const c of each.flat()) if (!seen.has(c.id)) seen.set(c.id, c); return [...seen.values()]; }, [each]);
  const { ids, button } = useChosen('replay', all, onOpen);
  const charts = useMemo(() => ids.map((id) => {
    const c = all.find((x) => x.id === id)!, s = shown(c.unit, c.digits, u);
    return { id, c, s, lines: lanes.flatMap((l, i) => { const h = each[i].find((x) => x.id === id); return h ? [{ label: l.label, color: l.color, x: h.t.map((q) => q - l.t0), y: h.v.map((v) => v * s.k + s.o) }] : []; }) };
  }), [all, each, ids.join(), u]);
  // with several cars the colours tell the cars apart, so each signal keeps its own graph
  const one = lanes.length === 1, mixed = useMemo(() => (one && db.settings.together ? charts.map(({ c, lines }, k) => { const ok = c.v.filter(Number.isFinite); return ownScale(c, k, lines[0].x, c.v, ok.reduce((a, b) => Math.min(a, b), Infinity), ok.reduce((a, b) => Math.max(a, b), -Infinity)); }) : null), [charts, db.settings.together]);
  const spans = ([[60, '1 min'], [15, '15 s']] as [number, string][]).filter(([x]) => x < len), seek = (x: number) => onSeek(Math.max(0, Math.min(len, x)));
  const win = pageOf(t, len, spans.some(([x]) => x === span) ? span : 0);
  return (
    <Card style={{ marginTop: 12 }}>
      {button}
      {one || spans.length ? <Row style={{ marginBottom: 10 }}>{one ? <Together /> : null}{spans.length ? <Seg items={[[0, 'Everything'], ...spans]} value={span} onChange={setSpan} /> : null}</Row> : null}
      {mixed ? <OwnCharts lines={mixed} xUnit="s" win={win} cursor={t} onCursor={seek} dragOnly /> : charts.map(({ id, c, s, lines }, i) => <Chart key={id} title={c.label} lines={lines} unit={s.unit} digits={s.digits} xUnit="s" height={i === charts.length - 1 ? 110 : 90} noX={i < charts.length - 1} win={win} cursor={t} onCursor={seek} dragOnly />)}
    </Card>
  );
}
/** Buttons that zoom a shared window around the cursor. */
export function ZoomRow({ full, win, onWin, cursor }: { full: [number, number]; win: [number, number] | null; onWin: (w: [number, number] | null) => void; cursor: number | null }) {
  const w = win ?? full, span = w[1] - w[0], to = (a: number, s: number) => onWin(clampWin(full, a, a + s));
  const zoom = (k: number) => { const m = middle(cursor, w), f = (m - w[0]) / span; to(m - f * span * k, span * k); };
  return <Row style={{ marginBottom: 10, gap: 6 }}>
    <Btn small title="Zoom in" onPress={() => zoom(0.5)} /><Btn small title="Out" disabled={!win} onPress={() => zoom(2)} /><Btn small title="All" disabled={!win} onPress={() => onWin(null)} />
    {win ? <><Btn small title="◂" onPress={() => to(w[0] - span / 2, span)} /><Btn small title="▸" onPress={() => to(w[0] + span / 2, span)} /></> : null}
  </Row>;
}
const middle = (c: number | null, w: [number, number]) => (c !== null && c > w[0] && c < w[1] ? c : (w[0] + w[1]) / 2);

const AXES: Record<ViewKind, { x: string; y: string }> = { drag: { x: 'rpm', y: 'power' }, lap: { x: 'glat', y: 'glon' }, drive: { x: 'speed', y: 'rpm' }, replay: { x: 'speed', y: 'rpm' }, live: { x: 'speed', y: 'rpm' } };
function Scatter({ kind, all, a, b, ts }: { kind: ViewKind; all: Ch[]; a: number; b: number; ts: number[] }) {
  const nav = useNav(), u = db.settings.units, [, bump] = useState(0), [px, setPx] = useState(0), H = 280, l = 44, bt = 30;
  const axes = AXES[kind], get = (id: string) => all.find((c) => c.id === id), X = get(axes.x) ?? get('speed') ?? all[0], Y = get(axes.y) ?? all[1] ?? all[0], sx = shown(X.unit, X.digits, u), sy = shown(Y.unit, Y.digits, u);
  const v = useMemo(() => {
    if (!px) return null;
    const p: [number, number][] = [], n = ts.filter((t) => t >= a && t <= b), step = Math.max(1, Math.floor(n.length / 4000));
    for (let i = 0; i < n.length; i += step) { const x = chAt(X, n[i], 0.6) * sx.k + sx.o, y = chAt(Y, n[i], 0.6) * sy.k + sy.o; if (Number.isFinite(x) && Number.isFinite(y)) p.push([x, y]); }
    if (p.length < 2) return null;
    const ext = (k: 0 | 1) => { let lo = Infinity, hi = -Infinity; for (const q of p) { lo = Math.min(lo, q[k]); hi = Math.max(hi, q[k]); } if (hi - lo < 1e-9) { lo -= 1; hi += 1; } const s = nice(hi - lo, 5); return { lo: Math.floor(lo / s) * s, hi: Math.ceil(hi / s) * s, s }; };
    const ex = ext(0), ey = ext(1), PX = (x: number) => l + ((x - ex.lo) / (ex.hi - ex.lo)) * (px - l - 8), PY = (y: number) => 8 + (1 - (y - ey.lo) / (ey.hi - ey.lo)) * (H - bt - 8), tick = (e: typeof ex) => { const o: number[] = []; for (let q = e.lo; q <= e.hi + e.s * 0.01; q += e.s) o.push(q); return o; };
    return { d: p.map(([x, y]) => `M${PX(x).toFixed(1)} ${PY(y).toFixed(1)}h0.1`).join(''), ex, ey, PX, PY, tx: tick(ex), ty: tick(ey) };
  }, [X, Y, a, b, px, u]);
  const pick = (k: 'x' | 'y') => nav.push(k === 'x' ? 'Along the bottom' : 'Up the side', <PickOne all={all} value={axes[k]} onPick={(id) => { AXES[kind] = { ...AXES[kind], [k]: id }; bump((n) => n + 1); }} />);
  return <>
    <Row style={{ marginBottom: 8 }}><Btn small title={`Up: ${Y.label}`} onPress={() => pick('y')} /><Btn small title={`Across: ${X.label}`} onPress={() => pick('x')} /></Row>
    <View onLayout={(e) => setPx(e.nativeEvent.layout.width)} style={{ height: H }}>
      {v ? <Svg width={px} height={H}>
        {v.ty.map((y) => <React.Fragment key={'y' + y}><Path d={`M${l} ${v.PY(y)}H${px - 8}`} stroke={C.line} strokeWidth={0.7} /><SvgText x={l - 5} y={v.PY(y) + 4} fontSize={11} fill={C.dim} textAnchor="end">{tickText(y, v.ey.s)}</SvgText></React.Fragment>)}
        {v.tx.map((x) => <React.Fragment key={'x' + x}><Path d={`M${v.PX(x)} 8V${H - bt}`} stroke={C.line} strokeWidth={0.7} /><SvgText x={v.PX(x)} y={H - bt + 16} fontSize={11} fill={C.dim} textAnchor="middle">{tickText(x, v.ex.s)}</SvgText></React.Fragment>)}
        <Path d={v.d} stroke={SERIES[1]} strokeWidth={4} strokeLinecap="round" opacity={0.45} />
      </Svg> : px ? <Empty text="These two have no values in the shown part." /> : null}
    </View>
    <Text style={T.dim}>{Y.label}{sy.unit ? ` (${sy.unit})` : ''} against {X.label.toLowerCase()}{sx.unit ? ` (${sx.unit})` : ''}, for the part shown above.</Text>
  </>;
}

function Dyno({ samples, ch, weightKg, gears }: { samples: Sample[]; ch?: Channels; weightKg: number; gears?: number[] }) {
  const pulls = useMemo(() => dynoPulls(samples, ch, { weightKg, gears }), [samples, ch, weightKg, gears]), [on, setOn] = useState<number[]>([0]), [cur, setCur] = useState<number | null>(null), u = db.settings.units;
  const P = shown('W', 0, u), Q = shown('Nm', 0, u), sel = on.filter((i) => pulls[i]);
  const name = (i: number) => (pulls[i].gear ? `Gear ${pulls[i].gear}` : `Pull ${i + 1}`);
  const lines = useMemo(() => [
    sel.map((i, k) => ({ label: name(i), color: SERIES[k], x: pulls[i].rpm, y: pulls[i].power.map((x) => x * P.k) })),
    sel.map((i, k) => ({ label: name(i), color: SERIES[k], x: pulls[i].rpm, y: pulls[i].torque.map((x) => x * Q.k) }))], [pulls, on, u]);
  if (!pulls.length) return <Empty text="No full-throttle pull in here. Hold one gear at full throttle over at least 1200 rpm, and the power curve shows up." />;
  return <>
    {pulls.slice(0, 8).map((p, i) => <Item key={i} title={`${name(i)}: ${(p.peakP * P.k).toFixed(0)} ${P.unit} at ${p.atP} rpm`} sub={`${(p.peakT * Q.k).toFixed(0)} ${Q.unit} at ${p.atT} rpm, from ${p.rpm[0]} to ${p.rpm[p.rpm.length - 1]} rpm`} mark={sel.includes(i) ? SERIES[sel.indexOf(i)] : C.line} onPress={() => setOn(on.includes(i) ? on.filter((x) => x !== i) : on.length < 4 ? [...on, i] : on)} />)}
    <View style={{ height: 12 }} />
    {sel.length ? <><Chart title="Power" lines={lines[0]} unit={P.unit} xUnit="rpm" digits={0} height={190} zero cursor={cur} onCursor={setCur} /><Chart title="Torque" lines={lines[1]} unit={Q.unit} xUnit="rpm" digits={0} height={160} zero cursor={cur} onCursor={setCur} /></> : null}
    <Text style={T.dim}>At the wheels, worked out from speed, weight ({u === 'imperial' ? `${Math.round(weightKg / 0.45359237)} lb` : `${weightKg} kg`}), slope and typical air drag. The weight matters most: set it for the car. Good for comparing changes; the absolute number is an estimate.</Text>
  </>;
}

function groups(all: Ch[]) { const g = new Map<string, Ch[]>(); for (const c of all) g.set(c.group, [...(g.get(c.group) ?? []), c]); const rank = (l: Ch[]) => (l.some((c) => c.car) ? 1 : l[0].group === 'Motion' ? 0 : 2); return [...g].sort((a, b) => rank(a[1]) - rank(b[1])); }
/** Choose several channels, in the order tapped. */
export function PickChannels({ title, all, get, set, reset, note }: { note?: string; title: string; all: Ch[]; get: () => string[]; set: (ids: string[]) => void; reset?: () => void }) {
  useDb();
  const [q, setQ] = useState(''), sel = get(), find = all.filter((c) => c.label.toLowerCase().includes(q.toLowerCase())), nm = (id: string) => all.find((c) => c.id === id)?.label ?? id;
  const flip = (id: string) => { const n = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]; if (n.length) set(n); };
  return (
    <Page>
      {note ? <Text style={[T.dim, { marginBottom: 12 }]}>{note}</Text> : null}
      <Field label="Find" value={q} onChange={setQ} placeholder="rpm, temperature, slip ..." />
      {groups(find).map(([g, list]) => <Card key={g} title={g} right={list.every((c) => sel.includes(c.id)) ? (sel.length > list.length ? <Btn small title="Remove all" onPress={() => set(sel.filter((id) => !list.some((c) => c.id === id)))} /> : null) : <Btn small title="Add all" onPress={() => set([...sel, ...list.map((c) => c.id).filter((id) => !sel.includes(id))])} />}><Row>{list.map((c) => <Chip key={c.id} text={c.label} on={sel.includes(c.id)} onPress={() => flip(c.id)} />)}</Row></Card>)}
      {!find.length ? <Empty text="Nothing by that name." /> : null}
      <Card title={title} right={reset ? <Btn small title="Back to normal" onPress={reset} /> : null}>
        {sel.map((id, i) => <Item key={id} title={nm(id)} mark={C.accent} right={<Row><Btn small title="Up" disabled={!i} onPress={() => { const n = [...sel]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set(n); }} /><Btn small title="Remove" disabled={sel.length < 2} onPress={() => flip(id)} /></Row>} />)}
      </Card>
    </Page>
  );
}
export function PickOne({ all, value, onPick }: { all: Ch[]; value: string; onPick: (id: string) => void }) {
  const nav = useNav();
  return <Page>{groups(all).map(([g, list]) => <Card key={g} title={g}>{list.map((c) => <Item key={c.id} title={c.label} mark={c.id === value ? C.accent : C.line} right={c.id === value ? <Text style={num}>✓</Text> : null} onPress={() => { onPick(c.id); nav.pop(); }} />)}</Card>)}</Page>;
}
