import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { alignRuns, runDelta } from '../core/compare';
import { compareLaps, lapSamples } from '../core/laps';
import { interp, sampleAt } from '../core/trace';
import { FT, lapTime, MILE, signed, speedVal } from '../core/units';
import type { DragRec, LapRec, LatLon, Sample } from '../core/types';
import { db } from '../io/db';
import { Chart } from '../ui/Chart';
import { Btn, C, Card, Empty, Page, Row, SERIES, T, useNav } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { CompareChannels, ZoomRow, type Lane } from '../ui/DataView';
import { clampWin } from '../core/plot';
import { carOf, DU, GCircle, longDist, S, SU, TableRow, trackGates, useDb, when } from '../ui/parts';
import { ReplayScreen, type ReplayItem } from './Replay';

export interface Entry { id: string; lap?: number }

export function CompareScreen({ entries }: { entries: Entry[] }) {
  useDb();
  const recs = entries.map((e) => ({ r: db.load(e.id), lap: e.lap })).filter((x) => x.r);
  if (recs.length < 2) return <Empty text="Two recordings are needed to compare." />;
  if (recs.every((x) => x.r!.kind === 'lap')) return <Laps list={recs as { r: LapRec; lap: number }[]} />;
  if (recs.every((x) => x.r!.kind === 'drag')) return <Runs list={recs.map((x) => x.r as DragRec)} />;
  return <Empty text="Drag runs and laps can't be compared with each other." />;
}

function names(l: { carName: string; driver: string; date: number }[], extra: (i: number) => string): string[] {
  const who = l.map((r) => r.driver || r.carName), same = new Set(who).size < who.length;
  return l.map((r, i) => [same ? '' : who[i], extra(i)].filter(Boolean).join(' '));
}
const Legend = ({ rows }: { rows: { name: string; sub: string; color: string }[] }) => (
  <Card>{rows.map((r, i) => <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}><View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: r.color }} /><Text style={[T.body, { fontWeight: '700' }]}>{r.name}</Text><Text style={[T.dim, { flex: 1 }]} numberOfLines={1}>{r.sub}</Text></View>)}</Card>
);

function Runs({ list }: { list: DragRec[] }) {
  const nav = useNav(), u = db.settings.units, k = u === 'imperial' ? FT : 1;
  const [ct, setCt] = useState<number | null>(null), [cd, setCd] = useState<number | null>(null);
  const al = useMemo(() => alignRuns(list), [list.map((r) => r.id).join()]);
  const nm = names(list, (i) => `Run ${i + 1}`);
  const color = (i: number) => SERIES[i % SERIES.length];
  const byT = useMemo(() => al.map((a, i) => ({ label: nm[i], color: color(i), x: a.t.filter((t) => t >= -0.2), y: a.v.slice(a.t.findIndex((t) => t >= -0.2)).map((v) => speedVal(v, u)) })), [al, u]);
  const byD = useMemo(() => al.map((a, i) => { const f = a.d.findIndex((d) => d >= 0); return { label: nm[i], color: color(i), x: a.d.slice(f).map((d) => d / k), y: a.v.slice(f).map((v) => speedVal(v, u)) }; }), [al, u]);
  const del = useMemo(() => al.slice(1).map((a, i) => { const d = runDelta(al[0], a); return { label: nm[i + 1], color: color(i + 1), x: d.d.map((x) => x / k), y: d.delta }; }), [al, u]);
  const lanes = useMemo<Lane[]>(() => al.map((a, i) => { const end = a.t[a.t.length - 1]; return { label: nm[i], color: color(i), samples: a.s, ch: list[i].ch, ...carOf(list[i]), x: (t: number) => { const r = t - a.t0; return r < 0 || r > end ? NaN : interp(a.t, a.d, r) / k; } }; }), [al, u]);
  const [win, setWin] = useState<[number, number] | null>(null), full: [number, number] = [0, Math.max(...al.map((a) => a.d[a.d.length - 1])) / k], w = win ?? full, zoomTo = (x: [number, number]) => setWin(clampWin(full, x[0], x[1]));
  const atD = cd === null ? null : cd * k, atT = (i: number) => (atD === null ? (ct === null ? null : ct) : interp(al[i].d, al[i].t, atD));
  const traces = useMemo(() => al.map((a, i) => ({ pts: a.s.map((s) => [s.lat, s.lon] as LatLon), color: color(i), width: 4 })), [al]);
  const sums = list.map((r) => db.index.find((s) => s.id === r.id)!), tests = [...new Set(sums.flatMap((s) => Object.keys(s?.res ?? {})))];
  const onD = (x: number) => { setCd(x); setCt(null); };
  const items: ReplayItem[] = al.map((a, i) => ({ label: nm[i], color: color(i), samples: a.s, t0: a.t0, t1: a.s[a.s.length - 1].t, rec: list[i] }));
  return (
    <Page>
      <Legend rows={list.map((r, i) => ({ name: nm[i], sub: `${r.carName}, ${when(r.date)}`, color: color(i) }))} />
      <Row style={{ marginBottom: 12 }}><Btn title="Replay side by side" kind="main" onPress={() => nav.push('Replay', <ReplayScreen items={items} />)} /></Row>
      <Card title={`Times in seconds${db.settings.rollout && !list[0].brake ? ', 1 ft rollout taken off' : ''}`}>
        <TableRow head cells={['Test', ...nm]} />
        {tests.map((t) => {
          const v = sums.map((s) => (s?.res[t] ? db.timeOf(s.res[t]) : NaN)), min = Math.min(...v.filter(Number.isFinite));
          return <TableRow key={t} cells={[sums.find((s) => s?.res[t])!.res[t].label, ...v.map((x, i) => (
            <View key={i} style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: x === min ? C.good : C.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{Number.isFinite(x) ? x.toFixed(2) : '--'}</Text>
              {i && Number.isFinite(x) && Number.isFinite(v[0]) ? <Text style={[T.dim, { fontSize: 11 }]}>{signed(x - v[0])}</Text> : null}
            </View>))]} />;
        })}
      </Card>
      <Card title="Drag along a chart to read values">
        <Chart title="Speed by time" lines={byT} unit={SU()} xUnit="s" cursor={ct} onCursor={(x) => { setCt(x); setCd(null); }} zero />
        <ZoomRow full={full} win={win} onWin={setWin} cursor={cd} />
        <Chart title="Speed by distance" lines={byD} unit={SU()} xUnit={DU()} cursor={cd} onCursor={onD} zero win={w} onWin={zoomTo} />
        <Chart title={`Time behind ${nm[0]}`} lines={del} unit="s" xUnit={DU()} cursor={cd} onCursor={onD} zero digits={2} win={w} onWin={zoomTo} />
        <CompareChannels kind="drag" lanes={lanes} xUnit={DU()} cursor={cd} onCursor={onD} win={w} onWin={zoomTo} />
      </Card>
      <MapView height={260} traces={traces} fit={traces.flatMap((t) => t.pts)} fitKey="cmp" cars={atT(0) === null ? [] : al.map((a, i) => { const s = sampleAt(a.s, a.t0 + atT(i)!)!; return { at: [s.lat, s.lon] as LatLon, hdg: s.hdg, color: color(i) }; })} />
    </Page>
  );
}

function Laps({ list }: { list: { r: LapRec; lap: number }[] }) {
  const nav = useNav(), u = db.settings.units, k = u === 'imperial' ? MILE : 1000, xu = u === 'imperial' ? 'mi' : 'km';
  const [cur, setCur] = useState<number | null>(null);
  const key = list.map((x) => `${x.r.id}/${x.lap}`).join();
  const laps = useMemo(() => list.flatMap(({ r, lap }) => { const l = r.laps.find((x) => x.n === lap); return l ? [{ r, l, s: lapSamples(r.samples, l.t0, l.t1) }] : []; }), [key]);
  const cmp = useMemo(() => laps.slice(1).map((x) => compareLaps({ s: laps[0].s, t0: laps[0].l.t0, t1: laps[0].l.t1 }, { s: x.s, t0: x.l.t0, t1: x.l.t1 })), [laps]);
  const color = (i: number) => SERIES[i % SERIES.length], nm = names(laps.map((x) => x.r), (i) => `Lap ${laps[i].l.n}`);
  const speed = useMemo(() => cmp.length ? [{ label: nm[0], color: color(0), x: cmp[0].d.map((d) => d / k), y: cmp[0].vRef.map((v) => speedVal(v, u)) }, ...cmp.map((c, i) => ({ label: nm[i + 1], color: color(i + 1), x: c.d.map((d) => d / k), y: c.vLap.map((v) => speedVal(v, u)) }))] : [], [cmp, u]);
  const delta = useMemo(() => cmp.map((c, i) => ({ label: nm[i + 1], color: color(i + 1), x: c.d.map((d) => d / k), y: c.delta })), [cmp, u]);
  const traces = useMemo(() => laps.map((x, i) => ({ pts: x.s.map((s) => [s.lat, s.lon] as LatLon), color: color(i), width: 3 })), [laps]);
  const lanes = useMemo<Lane[]>(() => laps.map((x, i) => { const c = cmp[Math.max(0, i - 1)], ts = i ? c?.tLap : c?.tRef; return { label: nm[i], color: color(i), samples: x.s, ch: x.r.ch, ...carOf(x.r), x: (t: number) => { const r = t - x.l.t0; return !ts?.length || r < ts[0] || r > ts[ts.length - 1] ? NaN : interp(ts, c.d, r) / k; } }; }), [laps, cmp, u]);
  const [win, setWin] = useState<[number, number] | null>(null), last = Math.max(0, ...cmp.map((c) => c.d[c.d.length - 1] ?? 0)) / k, full: [number, number] = [0, last || 1], w = win ?? full, zoomTo = (x: [number, number]) => setWin(clampWin(full, x[0], x[1]));
  const gg = useMemo(() => laps.map((x, i) => ({ s: x.s, color: color(i) })), [laps]);
  if (laps.length < 2) return <Empty text="One of these laps is no longer there." />;
  const overlap = cmp.every((c) => c.d.length > 10);
  const at = (i: number): Sample | null => {
    if (cur === null) return null;
    const c = cmp[Math.max(0, i - 1)]; if (!c.d.length) return null;
    return sampleAt(laps[i].s, laps[i].l.t0 + interp(c.d, i ? c.tLap : c.tRef, cur * k));
  };
  const n = Math.max(...laps.map((x) => x.l.sectors.length));
  const row = (label: string, f: (x: (typeof laps)[0]) => number, show: (v: number) => string, best: 'min' | 'max') => {
    const v = laps.map(f), top = v.filter(Number.isFinite).length ? Math[best](...v.filter(Number.isFinite)) : NaN;
    return <TableRow key={label} cells={[label, ...v.map((x, i) => <Text key={i} style={{ color: x === top ? C.good : C.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{Number.isFinite(x) ? show(x) : '--'}</Text>)]} />;
  };
  const items: ReplayItem[] = laps.map((x, i) => ({ label: nm[i], color: color(i), samples: x.s, t0: x.l.t0, t1: x.l.t1, rec: x.r }));
  return (
    <Page>
      <Legend rows={laps.map((x, i) => ({ name: nm[i], sub: `${x.r.track.name}, ${x.r.carName}, ${when(x.r.date)}`, color: color(i) }))} />
      <Row style={{ marginBottom: 12 }}><Btn title="Replay side by side" kind="main" onPress={() => nav.push('Replay', <ReplayScreen items={items} byPlace />)} /></Row>
      <Card title="Lap by lap">
        <TableRow head cells={['', ...nm]} />
        {row('Lap time', (x) => x.l.time, (v) => lapTime(v), 'min')}
        {Array.from({ length: n }, (_, j) => row(`Sector ${j + 1}`, (x) => x.l.sectors[j] ?? NaN, (v) => v.toFixed(3), 'min'))}
        {row(`Top speed (${SU()})`, (x) => x.l.vmax, (v) => S(v), 'max')}
        {row(`Slowest (${SU()})`, (x) => x.l.vmin, (v) => S(v), 'max')}
        <TableRow cells={['Distance', ...laps.map((x) => longDist(x.l.dist))]} />
      </Card>
      {!overlap ? <Text style={{ color: C.warn, marginBottom: 12 }}>These laps don't follow the same road, so the charts have gaps.</Text> : null}
      <Card title="Drag along a chart to read values">
        <ZoomRow full={full} win={win} onWin={setWin} cursor={cur} />
        <Chart title={`Time behind ${nm[0]}`} lines={delta} unit="s" xUnit={xu} cursor={cur} onCursor={setCur} zero digits={2} win={w} onWin={zoomTo} />
        <Chart title="Speed" lines={speed} unit={SU()} xUnit={xu} cursor={cur} onCursor={setCur} height={200} win={w} onWin={zoomTo} />
        <CompareChannels kind="lap" lanes={lanes} xUnit={xu} cursor={cur} onCursor={setCur} win={w} onWin={zoomTo} />
      </Card>
      <MapView height={300} style={{ marginBottom: 12 }} traces={traces} gates={trackGates(laps[0].r.track)} fit={traces[0].pts} fitKey={key} cars={laps.flatMap((_, i) => { const s = at(i); return s ? [{ at: [s.lat, s.lon] as LatLon, hdg: s.hdg, color: color(i) }] : []; })} />
      <Card title="Grip used"><GCircle traces={gg} /></Card>
    </Page>
  );
}
