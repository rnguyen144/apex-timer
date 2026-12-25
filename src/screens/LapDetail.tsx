import React, { useMemo, useState } from 'react';
import { Text } from 'react-native';
import { autoSectors, bestLap, lapSamples, retime, rollingBest, theoreticalBest } from '../core/laps';
import { cumDist, gForces, interp, sampleAt } from '../core/trace';
import { lapTime, MILE, signed, speedVal } from '../core/units';
import type { LapRec, LatLon, Track } from '../core/types';
import { db, newId } from '../io/db';
import { Chart } from '../ui/Chart';
import { Btn, C, Card, Empty, Item, Page, Row, say, SERIES, Stat, T, useNav } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { GCircle, longDist, S, SU, TableRow, trackGates, useDb, when } from '../ui/parts';
import { CompareScreen } from './Compare';
import { RecFooter } from './DragDetail';
import { ReplayScreen } from './Replay';
import { TrackEditor } from './Tracks';

export function LapDetail({ id }: { id: string }) {
  useDb();
  const r = db.load(id);
  return r?.kind === 'lap' ? <Detail r={r} /> : <Empty text="This session is no longer on the phone." />;
}

/** Time the drive again with new lines and store the result. */
function applyTrack(r: LapRec, track: Track) { db.save({ ...r, track, laps: retime(r.samples, track).laps }); }

function Detail({ r }: { r: LapRec }) {
  const nav = useNav(), best = bestLap(r.laps), u = db.settings.units, k = u === 'imperial' ? MILE : 1000, xu = u === 'imperial' ? 'mi' : 'km';
  const [sel, setSel] = useState<number[]>([]), [show, setShow] = useState<number>(best?.n ?? r.laps[0]?.n ?? 0), [cur, setCur] = useState<number | null>(null);
  const lap = r.laps.find((l) => l.n === show) ?? null;
  const s = useMemo(() => (lap ? lapSamples(r.samples, lap.t0, lap.t1) : r.samples), [r, lap]);
  const d = useMemo(() => cumDist(s).map((x) => x / k), [s, k]), g = useMemo(() => gForces(s), [s]);
  const pts = useMemo(() => s.map((x) => [x.lat, x.lon] as LatLon), [s]);
  const traces = useMemo(() => [{ pts, color: SERIES[0], v: s.map((x) => x.v), width: 4 }], [pts]);
  const sp = useMemo(() => [{ label: 'Speed', color: SERIES[0], x: d, y: s.map((x) => speedVal(x.v, u)) }], [d, u]);
  const gl = useMemo(() => [{ label: 'Accel', color: SERIES[1], x: d, y: g.lon }, { label: 'Side', color: SERIES[2], x: d, y: g.lat }], [d, g]);
  const gg = useMemo(() => [{ s, color: SERIES[0] }], [s]);
  const th = theoreticalBest(r.laps), roll = r.track.sectors.length ? rollingBest(r.laps, r.track.closed) : null, ok = r.laps.filter((l) => l.valid);
  const mean = ok.reduce((a, l) => a + l.time, 0) / ok.length, sd = Math.sqrt(ok.reduce((a, l) => a + (l.time - mean) ** 2, 0) / ok.length);
  const at = cur === null ? null : sampleAt(s, interp(d, s.map((x) => x.t), cur));
  const n = r.track.sectors.length + 1, free = !r.track.id;
  const flip = (x: number) => setSel(sel.includes(x) ? sel.filter((y) => y !== x) : sel.length < 4 ? [...sel, x] : sel);
  const editTrack = (t: Track) => nav.push('Track lines', <TrackEditor track={t} trace={r.samples} onSave={(x) => { applyTrack(r, x); setShow(0); setSel([]); }} />);
  const c = s[Math.floor(s.length / 2)];
  return (
    <Page>
      <Card>
        <Text style={T.big}>{r.track.name}</Text>
        <Text style={[T.dim, { marginBottom: 6 }]}>{[r.driver, r.carName, when(r.date), r.source].filter(Boolean).join(', ')}</Text>
        <Row>
          <Stat label="Best lap" value={lapTime(best?.time)} color={C.good} />
          {th && n > 1 ? <Stat label="Ideal lap" value={lapTime(th.time)} /> : null}
          {roll && n > 1 ? <Stat label="Best rolling lap" value={lapTime(roll)} /> : null}
          <Stat label="Laps" value={String(r.laps.length)} />
          <Stat label="Top speed" value={S(r.samples.reduce((a, x) => Math.max(a, x.v), 0))} unit={SU()} />
          {ok.length > 1 ? <Stat label="Average lap" value={lapTime(mean)} /> : null}
          {ok.length > 2 ? <Stat label="Lap time spread" value={`±${sd.toFixed(2)}`} unit="s" /> : null}
        </Row>
      </Card>
      {r.laps.length ? (
        <Card title="Tap a lap to show it below">
          <TableRow head cells={['Lap', 'Time', 'To best', `Top ${SU()}`, 'Compare']} />
          {r.laps.map((l) => <TableRow key={l.n} color={l === best ? C.good : l.valid ? undefined : C.warn} onPress={() => { setShow(l.n); setCur(null); }}
            cells={[`${l.n}${l.n === show ? '  ◂' : ''}`, lapTime(l.time), best && l.valid ? signed(l.time - best.time) : '', S(l.vmax, 0), <Btn key="b" small title={sel.includes(l.n) ? '✓' : '+'} kind={sel.includes(l.n) ? 'on' : 'plain'} onPress={() => flip(l.n)} />]} />)}
          {r.laps.some((l) => !l.valid) ? <Text style={{ color: C.warn, marginTop: 6 }}>Laps in yellow don't count: {[...new Set(r.laps.flatMap((l) => l.why))].join(', ')}</Text> : null}
          <Row style={{ marginTop: 10 }}>
            <Btn title={sel.length ? `Compare ${sel.length} laps` : 'Compare laps'} kind="main" disabled={sel.length < 2} onPress={() => nav.push('Compare', <CompareScreen entries={sel.map((x) => ({ id: r.id, lap: x }))} />)} />
            <Btn title="With another session" onPress={() => nav.push('Compare with', <PickSession r={r} lap={lap?.n ?? best?.n ?? 0} />)} />
          </Row>
        </Card>
      ) : <Card><Text style={T.body}>{free ? 'Recorded without a track. Place a start line and the laps are worked out from this drive.' : 'No full lap was driven.'}</Text></Card>}
      {n > 1 && r.laps.length ? (
        <Card title="Sectors">
          <TableRow head cells={['Lap', ...Array.from({ length: n }, (_, i) => `S${i + 1}`)]} />
          {r.laps.filter((l) => l.sectors.length).map((l) => <TableRow key={l.n} cells={[String(l.n), ...l.sectors.map((x, i) => <Text key={i} style={{ fontVariant: ['tabular-nums'], fontWeight: '600', color: th && x <= th.sectors[i] + 1e-9 ? C.good : C.text }}>{x.toFixed(2)}</Text>)]} />)}
        </Card>
      ) : null}
      <Card title={lap ? `Lap ${lap.n}, ${lapTime(lap.time)}, ${longDist(lap.dist)}` : 'Whole drive'} right={<Btn small title="Replay" onPress={() => nav.push('Replay', <ReplayScreen items={[{ label: lap ? `Lap ${lap.n}` : r.track.name, color: SERIES[0], samples: s, t0: s[0].t, t1: s[s.length - 1].t }]} />)} />}>
        <MapView height={300} style={{ marginBottom: 12 }} traces={traces} gates={trackGates(r.track)} fit={pts} fitKey={r.id + show} cars={at ? [{ at: [at.lat, at.lon], hdg: at.hdg, color: SERIES[0] }] : []} />
        <Chart title="Speed" lines={sp} unit={SU()} xUnit={xu} cursor={cur} onCursor={setCur} zero />
        <Chart title="g" lines={gl} unit="g" xUnit={xu} cursor={cur} onCursor={setCur} height={130} digits={2} zero />
        <GCircle traces={gg} />
      </Card>
      <Card title="Track lines">
        <Row>
          <Btn small title={free ? 'Place a start line' : 'Edit the lines'} kind={free ? 'main' : 'plain'} onPress={() => editTrack(free ? { id: newId(), name: `Track ${new Date(r.date).toLocaleDateString()}`, closed: true, start: { a: [c.lat, c.lon], b: [c.lat, c.lon], dir: c.hdg }, finish: null, sectors: [] } : r.track)} />
          {best && r.track.closed ? [2, 3, 4].map((x) => <Btn key={x} small title={`${x} equal sectors`} onPress={() => { const t = { ...r.track, sectors: autoSectors(lapSamples(r.samples, best.t0, best.t1), x) }; if (db.tracks.some((y) => y.id === t.id)) db.saveTrack(t); applyTrack(r, t); say(`${x} sectors`, 'The laps were timed again with the new lines.'); }} />) : null}
          <Btn small title="Use another track" onPress={() => nav.push('Time with', <PickTrack r={r} />)} />
        </Row>
      </Card>
      <RecFooter r={r} />
    </Page>
  );
}

function PickTrack({ r }: { r: LapRec }) {
  useDb();
  const nav = useNav();
  return <Page><Card>{db.tracks.map((t) => <Item key={t.id} title={t.name} sub={`${retime(r.samples, t).laps.length} laps in this drive`} onPress={() => { applyTrack(r, t); nav.pop(); }} />)}{!db.tracks.length ? <Empty text="No saved tracks." /> : null}</Card></Page>;
}
function PickSession({ r, lap }: { r: LapRec; lap: number }) {
  useDb();
  const nav = useNav();
  const list = db.index.filter((s) => s.kind === 'lap' && s.id !== r.id && s.bestLap && s.trackId === r.track.id).sort((a, b) => a.bestLap! - b.bestLap!);
  return <Page><Card title="Best lap of each session on this track">{list.map((s) => <Item key={s.id} title={`${s.driver || s.carName}${s.mine ? '' : ' (imported)'}`} sub={when(s.date)} right={lapTime(s.bestLap)} onPress={() => {
    const o = db.load(s.id); const b = o?.kind === 'lap' ? bestLap(o.laps) : null;
    if (b && lap) { nav.pop(); nav.push('Compare', <CompareScreen entries={[{ id: s.id, lap: b.n }, { id: r.id, lap }]} />); } else say('This session has no lap to compare');
  }} />)}{!list.length ? <Empty text="No other session on this track. Import a friend's from History." /> : null}</Card></Page>;
}
