import React, { useMemo, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { bestLap } from '../core/laps';
import { lapTime } from '../core/units';
import { correctedTime } from '../core/weather';
import type { Weather } from '../core/types';
import { db, type Summary } from '../io/db';
import { pickText } from '../io/files';
import { attempt, Btn, C, Card, confirm, Empty, Field, Item, num, Page, Row, say, Seg, SERIES, T, Toggle, useNav } from '../ui/kit';
import { Chart } from '../ui/Chart';
import { Chip, counted, D, DU, recLine, S, SU, useDb, when } from '../ui/parts';
import { CompareScreen, type Entry } from './Compare';
import { DragDetail } from './DragDetail';
import { LapDetail } from './LapDetail';

export const importFiles = () => attempt('Could not import', async () => {
  const done: string[] = [];
  for (const f of await pickText()) { try { done.push(db.importText(f.text)); } catch (e: any) { done.push(`${f.name}: ${String(e?.message ?? e)}`); } }
  if (done.length) say('Import', done.join('\n'));
});

export function useOpen() {
  const nav = useNav();
  return (s: Summary) => (s.kind === 'drag' ? nav.push('Timeslip', <DragDetail id={s.id} />) : nav.push(s.auto ? 'Drive' : 'Session', <LapDetail id={s.id} />));
}

export function LogsScreen() {
  useDb();
  const nav = useNav(), open = useOpen();
  const [kind, setKind] = useState<'all' | 'drag' | 'lap' | 'drive'>('all'), [q, setQ] = useState(''), [car, setCar] = useState(''), [sel, setSel] = useState<string[] | null>(null);
  const cars = [...new Set(db.index.map((s) => s.carName))];
  const list = db.index.filter((s) => (kind === 'all' || (s.auto ? 'drive' : s.kind) === kind) && (!car || s.carName === car) &&
    (!q || `${s.title} ${s.carName} ${s.driver} ${s.trackName} ${when(s.date)} ${Object.values(s.res).map((r) => r.label).join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  const picked = (sel ?? []).map((id) => db.index.find((s) => s.id === id)!).filter(Boolean);
  const compare = () => {
    if (new Set(picked.map((s) => s.kind)).size > 1) return say('Choose only runs or only lap sessions');
    if (picked[0].kind === 'drag' && new Set(picked.map((s) => s.brake)).size > 1) return say('Acceleration and braking can\'t be compared with each other');
    if (picked[0].kind === 'lap' && new Set(picked.map((s) => s.trackId)).size > 1) return say('Choose sessions on the same track');
    if (picked.some((s) => s.auto)) return say('Drives have no laps to compare', 'Place a start line in the drive first.');
    if (picked.some((s) => s.kind === 'lap' && !s.bestLap)) return say('One of these sessions has no full lap');
    const e: Entry[] = picked.map((s) => { const r = db.load(s.id); return { id: s.id, lap: r?.kind === 'lap' ? bestLap(r.laps)?.n : undefined }; });
    nav.push('Compare', <CompareScreen entries={e} />); setSel(null);
  };
  const tap = (s: Summary) => { if (!sel) open(s); else setSel(sel.includes(s.id) ? sel.filter((x) => x !== s.id) : sel.length < 4 ? [...sel, s.id] : sel); };
  return (
    <FlatList style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 40 }} data={list} keyExtractor={(s) => s.id} keyboardShouldPersistTaps="handled" extraData={sel}
      ListHeaderComponent={
        <View style={{ marginBottom: 8 }}>
          <Row style={{ marginBottom: 10 }}>
            <Seg items={[['all', 'All'], ['drag', 'Runs'], ['lap', 'Laps'], ['drive', 'Drives']]} value={kind} onChange={setKind} />
          </Row>
          <Row style={{ marginBottom: 10 }}>
            <Btn small title={sel ? 'Cancel' : 'Select'} onPress={() => setSel(sel ? null : [])} />
            <Btn small title="Import" onPress={importFiles} />
            <Btn small title="Rankings" onPress={() => nav.push('Rankings', <LeaderboardScreen />)} />
          </Row>
          {sel ? <Row style={{ marginBottom: 10 }}>
            <Btn title={`Compare ${sel.length || ''}`} kind="main" disabled={sel.length < 2} onPress={compare} />
            <Btn title="Delete" kind="bad" disabled={!sel.length} onPress={() => confirm(`Delete ${sel.length} recording${sel.length > 1 ? 's' : ''}?`, 'They can\'t be brought back.', 'Delete', () => { sel.forEach((id) => db.remove(id)); setSel(null); })} />
            <Text style={T.dim}>Choose up to 4</Text>
          </Row> : null}
          <Field label="Search" value={q} onChange={setQ} placeholder="Car, driver, track, test or date" />
          {cars.length > 1 ? <Row>{cars.map((c) => <Chip key={c} text={c} on={car === c} onPress={() => setCar(car === c ? '' : c)} />)}</Row> : null}
        </View>}
      ListEmptyComponent={<Empty text={db.index.length ? 'Nothing matches.' : 'Every drive, run and lap session is saved here by itself.'} />}
      renderItem={({ item: s }) => { const l = recLine(s), i = sel?.indexOf(s.id) ?? -1; return <Item title={l.title} sub={l.sub} mark={i >= 0 ? SERIES[i] : s.auto ? C.line : s.kind === 'lap' ? C.blue : C.accent} right={<Text style={[num, { fontSize: 18 }]}>{l.right}</Text>} onPress={() => tap(s)} onLong={() => setSel([s.id])} />; }} />
  );
}

/** Ranking of every run on this phone: own ones and those friends sent. */
export function LeaderboardScreen() {
  useDb();
  const open = useOpen(), st = db.settings;
  const [kind, setKind] = useState<'drag' | 'lap'>('drag'), [test, setTest] = useState(''), [track, setTrack] = useState(''), [each, setEach] = useState(true), [valid, setValid] = useState(true);
  const pool = counted(), tests = db.allTests.filter((t) => pool.some((s) => s.res[t.id])), tid = tests.some((t) => t.id === test) ? test : (tests.find((t) => t.id === '0-60') ?? tests[0])?.id ?? '';
  const tracks = [...new Map(pool.filter((s) => s.kind === 'lap' && s.bestLap).map((s) => [s.trackId, s.trackName])).entries()], tr = tracks.some(([i]) => i === track) ? track : tracks[0]?.[0] ?? '';
  const rows = useMemo(() => {
    const all = kind === 'drag'
      ? pool.filter((s) => s.res[tid] && (!valid || s.res[tid].ok)).map((s) => { const b = s.res[tid], t = db.timeOf(b); return { s, t: st.correct && s.ratio && !s.brake ? correctedTime(t, { ratio: s.ratio } as Weather) : t }; })
      : pool.filter((s) => s.kind === 'lap' && s.trackId === tr && s.bestLap).map((s) => ({ s, t: s.bestLap! }));
    all.sort((a, b) => a.t - b.t);
    const seen = new Set<string>();
    return each ? all.filter(({ s }) => { const k = `${s.driver}/${s.carName}/${s.mine}`; return !seen.has(k) && !!seen.add(k); }) : all;
  }, [db.version, kind, tid, tr, each, valid, st.correct, st.rollout]);
  const isDist = db.allTests.find((t) => t.id === tid)?.kind === 'dist';
  return (
    <Page>
      <Row style={{ marginBottom: 10 }}><Seg items={[['drag', 'Runs'], ['lap', 'Laps']]} value={kind} onChange={setKind} /><Btn small title="Import a friend's" onPress={importFiles} /></Row>
      <Row style={{ marginBottom: 10 }}>{kind === 'drag' ? tests.map((t) => <Chip key={t.id} text={t.label} on={t.id === tid} onPress={() => setTest(t.id)} />) : tracks.map(([i, n]) => <Chip key={i} text={n} on={i === tr} onPress={() => setTrack(i)} />)}</Row>
      <Card>
        {rows.map(({ s, t }, i) => (
          <Item key={s.id} title={`${i + 1}.  ${s.driver || (s.mine ? 'Me' : 'Friend')}`} sub={`${s.carName}, ${when(s.date)}`} onPress={() => open(s)}
            right={<View style={{ alignItems: 'flex-end' }}><Text style={[num, { fontSize: 20, color: i ? C.text : C.good }]}>{kind === 'lap' ? lapTime(t) : t.toFixed(2)}</Text>{kind === 'drag' && isDist ? <Text style={T.dim}>{S(s.res[tid].end)} {SU()}</Text> : kind === 'drag' && s.brake ? <Text style={T.dim}>{D(s.res[tid].dist, 1)} {DU()}</Text> : null}</View>} />
        ))}
        {!rows.length ? <Empty text="No times here yet." /> : null}
      </Card>
      <Card>
        <Toggle label="Best of each driver and car only" value={each} onChange={setEach} />
        {kind === 'drag' ? <><Toggle label="Valid runs only" value={valid} onChange={setValid} /><Toggle label="Correct to sea-level air" sub="Only for runs with weather" value={st.correct} onChange={(correct) => db.set({ correct })} /></> : null}
      </Card>
      <Text style={T.dim}>The ranking is on this phone. Ask friends for the Apex file of their run and import it here.</Text>
    </Page>
  );
}

/** Best times of a car and how they changed. */
export function ReportScreen({ carId }: { carId: string }) {
  useDb();
  const open = useOpen(), mine = counted().filter((s) => s.mine && s.carId === carId), car = db.cars.find((c) => c.id === carId);
  const tests = db.allTests.filter((t) => mine.some((s) => s.res[t.id]?.ok)), [test, setTest] = useState('');
  const tid = tests.some((t) => t.id === test) ? test : (tests.find((t) => t.id === '0-60') ?? tests[0])?.id ?? '';
  const hist = mine.filter((s) => s.res[tid]?.ok).reverse(), line = useMemo(() => [{ label: 'Time', color: SERIES[0], x: hist.map((_, i) => i + 1), y: hist.map((s) => db.timeOf(s.res[tid])) }], [db.version, tid]);
  const laps = new Map<string, Summary>();
  for (const s of mine) if (s.bestLap && !(laps.get(s.trackId)?.bestLap! <= s.bestLap)) laps.set(s.trackId, s);
  if (!mine.length) return <Empty text="No recordings with this car yet." />;
  return (
    <Page>
      <Text style={[T.big, { marginBottom: 10 }]}>{car?.name}</Text>
      {tests.length ? <Card title="Best times">{tests.map((t) => { const b = mine.filter((s) => s.res[t.id]?.ok).sort((x, y) => db.timeOf(x.res[t.id]) - db.timeOf(y.res[t.id]))[0]; return <Item key={t.id} title={t.label} sub={when(b.date)} onPress={() => open(b)} right={<Text style={[num, { fontSize: 18 }]}>{db.timeOf(b.res[t.id]).toFixed(2)}{t.kind === 'dist' ? <Text style={T.dim}>  {S(b.res[t.id].end)} {SU()}</Text> : null}</Text>} />; })}</Card> : null}
      {laps.size ? <Card title="Best laps">{[...laps.values()].map((s) => <Item key={s.id} title={s.trackName} sub={when(s.date)} right={lapTime(s.bestLap)} onPress={() => open(s)} />)}</Card> : null}
      {hist.length > 1 ? <Card title="Progress"><Row style={{ marginBottom: 10 }}>{tests.map((t) => <Chip key={t.id} text={t.label} on={t.id === tid} onPress={() => setTest(t.id)} />)}</Row><Chart title={`${tests.find((t) => t.id === tid)?.label}, seconds by run`} lines={line} digits={2} /></Card> : null}
    </Page>
  );
}
