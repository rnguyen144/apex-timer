// Pieces shared by several screens.
import React, { useMemo, useSyncExternalStore } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { engine } from '../engine';
import { db, type Summary } from '../io/db';
import { fileName, title, toCsv, toGpx, toVbo, pack } from '../core/export';
import { gForces } from '../core/trace';
import { distUnit, distVal, fmt, lapTime, speedUnit, speedVal } from '../core/units';
import type { Gate, Rec, Sample, Test, Track } from '../core/types';
import { shareText } from '../io/files';
import type { TrailChunk } from '../core/trail';
import { attempt, Btn, C, Card, num, Row, T } from './kit';
import type { Trace } from './MapView';

/** Redraw when anything saved changes. */
export const useDb = () => { useSyncExternalStore(db.sub, () => db.version, () => db.version); return db; };

export const S = (v: number, d = 1) => fmt(speedVal(v, db.settings.units), d);
export const SU = () => speedUnit(db.settings.units);
export const D = (m: number, d = 0) => fmt(distVal(m, db.settings.units), d);
export const DU = () => distUnit(db.settings.units);
/** Longer distances, for laps. */
export const longDist = (m: number) => (db.settings.units === 'imperial' ? `${fmt(m / 1609.344, 2)} mi` : `${fmt(m / 1000, 2)} km`);
export const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The year only when it isn't this one. */
const whenShort = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }), hour: 'numeric', minute: '2-digit' });
/** One line about the GPS, always on top of the live screens. */
export function gpsLine(): { text: string; color: string } {
  const e = engine, s = e.source;
  if (!s) return { text: 'Not connected', color: C.dim };
  if (s.state !== 'open') return { text: s.error || 'Connecting', color: s.state === 'closed' ? C.bad : C.warn };
  if (!e.fresh || !e.last) return { text: `${s.name}: waiting for GPS`, color: C.warn };
  if (e.last.fix < 3) {
    const k = s.status.sky, heard = k && Date.now() - k.at < 12000 ? k : null;
    return { text: heard ? `Searching: hears ${heard.seen} satellite${heard.seen === 1 ? '' : 's'}${heard.seen && heard.best < 30 ? ', signals too weak. Needs open sky' : ''}` : `Searching for satellites (${e.last.sats} so far)`, color: C.warn };
  }
  return { text: `${s.name}  ${e.last.sats ? `${e.last.sats} satellites  ` : ''}${e.hz.toFixed(0)} Hz  ±${D(e.posError)} ${DU()}`, color: e.good ? C.good : C.warn };
}

const drawn = new WeakMap<TrailChunk, Trace>();
const steps = [10, 20, 30, 45, 60, 90, 150];
/** The line behind the car: finished chunks, drawn once, and the end that still grows. */
export function useTrail(on: boolean, color: string, bySpeed: boolean): { traces: Trace[]; tail: Trace[]; vmax: number } {
  const t = engine.trail, vmax = steps.find((x) => x >= t.vmax) ?? 150;
  const make = (c: TrailChunk): Trace => ({ pts: c.pts, color, width: 4, ...(bySpeed ? { v: c.v, vmax } : {}) });
  const traces = useMemo(() => (on ? t.chunks.map((c) => { const d = drawn.get(c); if (d && d.color === color && d.vmax === (bySpeed ? vmax : undefined)) return d; const n = make(c); drawn.set(c, n); return n; }) : []), [on, t.chunks, color, bySpeed, vmax]);
  const tail = useMemo(() => (on && t.tail.pts.length > 1 ? [make({ pts: [...t.tail.pts], v: [...t.tail.v] })] : []), [on, t.version, color, bySpeed, vmax]);
  return { traces, tail, vmax };
}

export function bestResult(s: Summary) {
  // the best known number first: a 0-60 or a quarter mile says more than whichever test comes last
  const top = db.settings.units === 'imperial' ? ['quarter', '0-60', '60-130', '60-0'] : ['quarter', '0-100k', '100-200k', '100-0k'];
  const id = [...top, ...[...db.settings.tests].reverse()].find((t) => db.settings.tests.includes(t) && s.res[t]) ?? Object.keys(s.res)[0];
  return id ? { id, ...s.res[id] } : null;
}
/** The times worth showing in a list row. */
export function headline(s: Summary): { big: string; sub: string } {
  if (s.auto) return { big: s.dist !== undefined ? longDist(s.dist) : '', sub: `${lapTime(s.dur, 0)}, top ${S(s.vmax ?? 0, 0)} ${SU()}` };
  if (s.kind === 'lap') return { big: s.bestLap ? lapTime(s.bestLap) : '--', sub: `${s.trackName}, ${s.laps} lap${s.laps === 1 ? '' : 's'}` };
  const b = bestResult(s), show = db.settings.tests.filter((t) => s.res[t]).slice(0, 4).map((t) => `${s.res[t].label} ${db.timeOf(s.res[t]).toFixed(2)}`);
  return { big: b ? `${db.timeOf(b).toFixed(2)} s` : '--', sub: show.join('   ') };
}
export function recLine(s: Summary) {
  const h = headline(s), b = bestResult(s);
  return { title: s.auto ? 'Drive' : s.kind === 'lap' ? s.trackName : b?.label ?? s.title, right: h.big, sub: `${[whenShort(s.date), s.driver, db.cars.length > 1 || !s.mine ? s.carName : '', s.mine ? '' : 'imported', isDemo(s) ? 'demo' : '', s.car ? 'OBD' : '', s.video ? 'video' : ''].filter(Boolean).join(', ')}\n${s.auto ? h.sub : s.kind === 'lap' ? `${s.laps} lap${s.laps === 1 ? '' : 's'}` : h.sub}${b && !b.ok ? '  Not valid' : ''}` };
}

/** What the maths needs to know about the car of a recording. */
export const carOf = (r: Rec) => { const c = db.cars.find((x) => x.id === r.carId); return { weightKg: c?.weightKg ?? 1500, gears: c?.obd?.gears }; };
export const isDemo = (s: Summary) => s.source.startsWith('Demo');
/** What bests and rankings look at: simulated runs only count while trying the demo, or when there is nothing else. */
export function counted(): Summary[] {
  const real = db.index.filter((s) => !isDemo(s));
  return engine.source?.kind.startsWith('demo') || !real.length ? db.index : real;
}
/** Fastest valid summary for a test. */
export const bestOf = (testId: string, filter: (s: Summary) => boolean = () => true) =>
  counted().filter((s) => s.res[testId]?.ok && filter(s)).sort((a, b) => db.timeOf(a.res[testId]) - db.timeOf(b.res[testId]))[0] ?? null;

export const trackGates = (t: Track): { g: Gate; color: string }[] => t.id === '' ? [] :
  [{ g: t.start, color: '#ffffff' }, ...(t.finish && !t.closed ? [{ g: t.finish, color: C.bad }] : []), ...t.sectors.map((g) => ({ g, color: C.warn }))];

export const testLabel = (kind: 'speed' | 'dist', from: number, to: number, unit: string, dUnit: string): string =>
  kind === 'speed' ? `${from}-${to} ${unit}` : from > 0 ? `${to} ${dUnit} from ${from} ${unit}` : `${to} ${dUnit}`;
export const testGroup = (t: Test) => (t.kind === 'dist' ? 'Distance' : t.from > t.to ? 'Braking' : t.from > 0 ? 'Rolling' : 'Standing start');

export function Exports({ rec }: { rec: Rec }) {
  const name = fileName(rec), go = (ext: string, text: () => string, mime: string) => attempt('Could not share', () => shareText(name + ext, text(), mime));
  return (
    <Card title="Share or export the data">
      <Row>
        <Btn small title="Apex file" onPress={() => go('.apex.json', () => pack({ ...rec, video: undefined } as Rec), 'application/json')} />
        <Btn small title="VBO" onPress={() => go('.vbo', () => toVbo(rec), 'application/octet-stream')} />
        <Btn small title="CSV" onPress={() => go('.csv', () => toCsv(rec), 'text/csv')} />
        <Btn small title="GPX" onPress={() => go('.gpx', () => toGpx(rec), 'application/gpx+xml')} />
      </Row>
      <Text style={[T.dim, { marginTop: 8 }]}>Send the Apex file to a friend and they can compare with you. VBO opens in Circuit Tools and other lap software, CSV in a spreadsheet, GPX in map apps.</Text>
    </Card>
  );
}
export { title };

/** Acceleration, braking and cornering g as a cloud of points. */
export function GCircle({ traces, size = 220 }: { traces: { s: Sample[]; color: string }[]; size?: number }) {
  const max = 1.5, c = size / 2, k = (c - 14) / max;
  const d = React.useMemo(() => traces.map(({ s }) => {
    const g = gForces(s, 0.3), step = Math.max(1, Math.floor(s.length / 900));
    let p = '';
    for (let i = 0; i < s.length; i += step) p += `M${(c + Math.max(-max, Math.min(max, g.lat[i])) * k).toFixed(1)} ${(c - Math.max(-max, Math.min(max, g.lon[i])) * k).toFixed(1)}h0.1`;
    return p;
  }), [traces, size]);
  return (
    <View style={{ alignItems: 'center' }}>
      <Svg width={size} height={size}>
        {[0.5, 1, 1.5].map((r) => <Circle key={r} cx={c} cy={c} r={r * k} stroke={C.line} fill="none" />)}
        <Path d={`M${c} 14V${size - 14}M14 ${c}H${size - 14}`} stroke={C.line} />
        {d.map((p, i) => <Path key={i} d={p || 'M0 0'} stroke={traces[i].color} strokeWidth={3} strokeLinecap="round" opacity={0.7} />)}
      </Svg>
      <Text style={T.dim}>Up: accelerating. Down: braking. Rings at 0.5, 1 and 1.5 g.</Text>
    </View>
  );
}

export function Chip({ text, on, onPress }: { text: string; on: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={text} accessibilityState={{ selected: on }} onPress={onPress} style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 16, backgroundColor: on ? C.accent : C.raised }}><Text style={{ color: on ? '#101216' : C.text, fontSize: 13, fontWeight: '600' }}>{text}</Text></Pressable>;
}
export function TableRow({ cells, head, color, onPress }: { cells: React.ReactNode[]; head?: boolean; color?: string; onPress?: () => void }) {
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={{ flexDirection: 'row', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: C.line, alignItems: 'center' }}>
      {cells.map((x, i) => typeof x === 'string' || typeof x === 'number'
        ? <Text key={i} style={[head ? T.dim : num, { flex: i ? 1 : 1.25, textAlign: i ? 'right' : 'left', fontSize: head ? 12 : 14, fontWeight: i || head ? '600' : '700' }, color ? { color } : null]}>{x}</Text>
        : <View key={i} style={{ flex: i ? 1 : 1.25, alignItems: i ? 'flex-end' : 'flex-start' }}>{x}</View>)}
    </Pressable>
  );
}
