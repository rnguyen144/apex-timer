import React, { useMemo, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { analyze, isBrake, STANDARD_TESTS } from '../core/drag';
import { alignRuns } from '../core/compare';
import { gForces } from '../core/trace';
import { correctedSpeed, correctedTime, trapHp } from '../core/weather';
import type { DragRec, Rec } from '../core/types';
import { db } from '../io/db';
import { shareUri } from '../io/files';
import { DataView } from '../ui/DataView';
import { attempt, Btn, C, Card, confirm, Empty, Field, Item, num, Page, Row, SERIES, Stat, T, Toggle, useNav } from '../ui/kit';
import { bestOf, carOf, D, DU, Exports, recLine, S, SU, TableRow, useDb, when } from '../ui/parts';
import { CompareScreen } from './Compare';
import { ReplayScreen } from './Replay';
import { VideoCard } from './Video';

export function DragDetail({ id }: { id: string }) {
  useDb();
  const r = db.load(id);
  return r?.kind === 'drag' ? <Detail r={r} /> : <Empty text="This run is no longer on the phone." />;
}

/** The parts every recording has: car, note, video, exports, delete. */
export function RecFooter({ r }: { r: Rec }) {
  const nav = useNav(), [note, setNote] = useState(r.note), [driver, setDriver] = useState(r.driver);
  const dirty = note !== r.note || driver !== r.driver;
  return (
    <>
      <VideoCard r={r} />
      <Card title="Notes">
        <Field label="Driver" value={driver} onChange={setDriver} />
        <Field label="Note" value={note} onChange={setNote} multiline />
        {db.cars.length > 1 && r.mine ? <Row style={{ marginBottom: 10 }}>{db.cars.map((c) => <Btn key={c.id} small kind={c.id === r.carId ? 'on' : 'plain'} title={c.name} onPress={() => db.save({ ...r, carId: c.id, carName: c.name })} />)}</Row> : null}
        {dirty ? <Btn title="Save notes" kind="main" onPress={() => db.save({ ...r, note, driver })} /> : null}
      </Card>
      <Exports rec={r} />
      <Btn title="Delete this recording" kind="bad" onPress={() => confirm('Delete this recording?', r.video ? 'It can\'t be brought back. Its video stays under Videos.' : 'It can\'t be brought back.', 'Delete', () => { db.remove(r.id); nav.pop(); })} />
    </>
  );
}

function Detail({ r }: { r: DragRec }) {
  const nav = useNav(), slip = useRef<React.ComponentRef<typeof View>>(null), st = db.settings;
  const tests = useMemo(() => [...STANDARD_TESTS, ...r.tests.filter((t) => t.custom), ...st.custom.filter((c) => !r.tests.some((t) => t.id === c.id))], [r, st.custom]);
  const res = useMemo(() => analyze(r.samples, tests.filter((t) => isBrake(t) === r.brake), { rollout: st.rollout }), [r, tests, st.rollout]);
  const a = useMemo(() => alignRuns([r])[0], [r]);
  const w = st.correct && !r.brake ? r.weather : null;
  const g = useMemo(() => gForces(a.s), [a]);
  const q = res.find((x) => x.testId === 'quarter'), car = db.cars.find((c) => c.id === r.carId);
  const top = Math.max(...a.v), peakG = r.brake ? Math.min(...g.lon) : Math.max(...g.lon);
  const why = [...new Set(res.flatMap((x) => x.why))];
  const gpsOnly = r.gpsOnly && !w ? 'GPS alone would have said ' + st.tests.filter((t) => r.gpsOnly![t] && res.some((x) => x.testId === t)).slice(0, 4).map((t) => { const x = res.find((q) => q.testId === t)!; return `${x.label} ${(r.gpsOnly![t] + (x.rollout === r.results.find((q) => q.testId === t)?.rollout ? 0 : NaN)).toFixed(3)}`; }).filter((t) => !t.endsWith('NaN')).join(', ') : '';
  const others = db.index.filter((s) => s.kind === 'drag' && s.id !== r.id && s.brake === r.brake);
  const mainTest = [...st.tests].reverse().find((t) => res.some((x) => x.testId === t && x.valid)), pb = mainTest ? bestOf(mainTest, (s) => s.id !== r.id) : null;
  return (
    <Page>
      <View ref={slip} collapsable={false} style={{ backgroundColor: C.card, borderRadius: 14, padding: 14, marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}><Text style={T.big}>{r.carName}</Text><Text style={T.dim}>{r.driver ? `${r.driver}, ` : ''}{when(r.date)}</Text></View>
          <Text style={{ color: C.accent, fontWeight: '800', fontSize: 16 }}>Apex</Text>
        </View>
        <View style={{ marginTop: 10 }}>
          <TableRow head cells={['Test', 'Time (s)', r.brake ? `Dist (${DU()})` : `Speed (${SU()})`, 'Slope']} />
          {res.map((x) => {
            const best = bestOf(x.testId, (s) => s.mine && s.carId === r.carId), isPb = x.valid && r.mine && best?.id === r.id;
            return <TableRow key={x.testId} color={!x.valid ? C.warn : isPb ? C.good : undefined} cells={[x.label, (w ? correctedTime(x.time, w) : x.time).toFixed(3), r.brake ? D(x.dist, 1) : x.kind === 'dist' ? S(w ? correctedSpeed(x.endSpeed, w) : x.endSpeed, 2) : S(x.endSpeed, 0), `${(r.brake ? Math.abs(x.slope) : x.slope).toFixed(1)}%`]} />;
          })}
          {!res.length ? <Text style={T.dim}>None of the tests was completed in this run.</Text> : null}
        </View>
        <Text style={[T.dim, { marginTop: 8 }]}>
          {[r.brake ? '' : r.standing ? (st.rollout ? '1 ft rollout taken off' : 'No rollout') : 'Rolling start', w ? 'corrected to sea level' : r.weather ? `density altitude ${D(r.weather.daM)} ${DU()}` : '', r.source].filter(Boolean).join(', ')}
        </Text>
        {r.gpsOnly ? <Text style={[T.dim, { marginTop: 4 }]}>GPS and motion sensor. {gpsOnly}</Text> : null}
        {why.length ? <Text style={{ color: C.warn, marginTop: 4 }}>Times in yellow are not valid: {why.join(', ')}</Text> : null}
      </View>
      <Row style={{ marginBottom: 12 }}>
        <Btn title="Share picture" kind="main" onPress={() => attempt('Could not share', async () => shareUri(await captureRef(slip, { format: 'png', result: Platform.OS === 'web' ? 'data-uri' : 'tmpfile' }), 'image/png'))} />
        <Btn title="Replay" onPress={() => nav.push('Replay', <ReplayScreen items={[{ label: r.carName, color: SERIES[0], samples: a.s, t0: a.t0, t1: a.s[a.s.length - 1].t, rec: r }]} />)} />
        <Btn title="Compare" disabled={!others.length} onPress={() => nav.push('Compare with', <PickRun r={r} />)} />
        {pb ? <Btn title="Compare with best" onPress={() => nav.push('Compare', <CompareScreen entries={[{ id: pb.id }, { id: r.id }]} />)} /> : null}
      </Row>
      <Card>
        <Row>
          <Stat label="Top speed" value={S(top)} unit={SU()} />
          <Stat label={r.brake ? 'Hardest braking' : 'Peak acceleration'} value={Math.abs(peakG).toFixed(2)} unit="g" />
          {q && car ? <Stat label="Power estimate" value={trapHp(car.weightKg, q.endSpeed).toFixed(0)} unit="hp" /> : null}
        </Row>
        {q && car ? <Text style={T.dim}>Power at the wheels, from 1/4 mile speed and {db.settings.units === 'imperial' ? `${Math.round(car.weightKg / 0.45359237)} lb` : `${car.weightKg} kg`}. Set the weight in the garage.</Text> : null}
        {r.standing && !r.brake ? <Toggle label="1 ft rollout" value={st.rollout} onChange={(rollout) => db.set({ rollout })} /> : null}
        {!r.brake && r.weather ? <Toggle label="Correct to sea-level air" sub="Estimate, for engines without a turbo" value={st.correct} onChange={(correct) => db.set({ correct })} /> : null}
      </Card>
      <DataView kind="drag" samples={r.samples} ch={r.ch} {...carOf(r)} zero={a.t0} mapKey={r.id} />
      <RecFooter r={r} />
    </Page>
  );
}

function PickRun({ r }: { r: DragRec }) {
  useDb();
  const nav = useNav();
  return <Page><Card>{db.index.filter((s) => s.kind === 'drag' && s.id !== r.id && s.brake === r.brake).map((s) => { const l = recLine(s); return <Item key={s.id} title={l.title} sub={l.sub} right={<Text style={num}>{l.right}</Text>} onPress={() => { nav.pop(); nav.push('Compare', <CompareScreen entries={[{ id: r.id }, { id: s.id }]} />); }} />; })}</Card></Page>;
}
