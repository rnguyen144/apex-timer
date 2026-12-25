import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { engine } from '../engine';
import { db, newId } from '../io/db';
import { isBrake, prepareAccel } from '../core/drag';
import { gForces } from '../core/trace';
import { FT, speedFrom } from '../core/units';
import type { Test } from '../core/types';
import { Btn, C, Card, Field, Item, num, Page, Row, say, Seg, Stat, T, Toggle, useNav, useTick } from '../ui/kit';
import { bestOf, Chip, D, DU, gpsLine, S, SU, testGroup, testLabel, useDb } from '../ui/parts';
import { DeviceScreen } from './Device';
import { DragDetail } from './DragDetail';
import { WeatherScreen } from './More';
import { CameraScreen } from './Video';

export function ConnBar() {
  const nav = useNav(), g = gpsLine();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="GPS status" onPress={() => nav.push('GPS device', <DeviceScreen />)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: g.color }} />
      <Text style={[T.dim, { flex: 1, color: C.text }]}>{g.text}</Text>
      <Text style={{ color: C.accent, fontWeight: '600' }}>{engine.source ? 'Details' : 'Connect'}</Text>
    </Pressable>
  );
}

const STATE = { nofix: ['Waiting for GPS', C.warn], moving: ['Stop for a standing start, or roll into it', C.dim], ready: ['Ready. Go when you like', C.good], accel: ['Timing', C.accent], brake: ['Slowing down', C.blue] } as const;

export function DragScreen() {
  useTick(12); useDb();
  const nav = useNav(), e = engine, s = e.last, live = e.fresh && !!s, st = db.settings;
  const g = live ? gForces(e.trail.slice(-8), 0.25).lon.at(-3) ?? 0 : 0;
  const [text, color] = !e.source ? ['Connect a GPS to start', C.dim] : e.lap ? ['The lap timer is running', C.blue] : !e.armed ? ['Timing is off', C.dim] : live ? STATE[e.det.state] : STATE.nofix;
  let clock = '0.00';
  if (e.det.state === 'accel' && s) { const p = prepareAccel(e.det.cur); clock = (s.t - (p.t0 ?? p.s[0]?.t ?? s.t)).toFixed(2); }
  const timing = e.det.state === 'accel', last = e.lastRun;
  const shown = db.allTests.filter((t) => st.tests.includes(t.id));
  const val = (t: Test) => (timing || e.live.length ? e.live : last?.results ?? []).find((r) => r.testId === t.id) ?? (timing ? undefined : last?.results.find((r) => r.testId === t.id));
  return (
    <Page>
      <ConnBar />
      <Card>
        <View style={{ alignItems: 'center' }}>
          <Text style={{ color, fontSize: 17, fontWeight: '700' }}>{text}</Text>
          <Text style={[num, { fontSize: 92, lineHeight: 104 }]} testID="speed">{live ? S(s!.v, 0) : '--'}</Text>
          <Text style={T.dim}>{SU()}</Text>
        </View>
        <Row style={{ marginTop: 8 }}>
          <Stat label="Timer" value={clock} unit="s" color={timing ? C.accent : C.text} />
          <Stat label="Acceleration" value={live ? g.toFixed(2) : '--'} unit="g" />
          <Stat label="Satellites" value={live && s!.sats ? String(s!.sats) : '--'} />
        </Row>
        {live && !e.good ? <Text style={[T.dim, { color: C.warn }]}>{e.source?.kind === 'phone' ? 'Phone GPS updates about once a second. Times from it are marked as not valid.' : 'GPS is not accurate enough yet. Wait with a clear view of the sky.'}</Text> : null}
        {e.error ? <Text style={{ color: C.bad }}>{e.error}</Text> : null}
        <Row style={{ marginTop: 10 }}>
          {e.source ? <Btn title={e.armed ? 'Stop timing' : 'Start timing'} kind={e.armed ? 'plain' : 'main'} onPress={() => e.arm(!e.armed)} /> : <Btn title="Connect" kind="main" onPress={() => nav.push('GPS device', <DeviceScreen />)} />}
          <Btn title="Record video" onPress={() => nav.push('Camera', <CameraScreen />)} />
        </Row>
      </Card>
      <Card title={timing ? 'This run' : last ? 'Last run' : 'Tests'} right={<Btn small title="Choose tests" onPress={() => nav.push('Tests', <TestsScreen />)} />}>
        {shown.map((t) => {
          const r = val(t), pb = bestOf(t.id, (x) => x.mine && x.carId === st.carId), best = pb ? db.timeOf(pb.res[t.id]) : NaN;
          const isPb = r?.valid && r.time <= best + 5e-4;
          return (
            <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: C.line }}>
              <View style={{ flex: 1 }}><Text style={T.body}>{t.label}</Text><Text style={T.dim}>{pb ? `Best ${best.toFixed(2)}` : 'No time yet'}</Text></View>
              {r && r.kind === 'dist' ? <Text style={[T.dim, { marginRight: 14 }]}>{S(r.endSpeed)} {SU()}</Text> : r && isBrake(t) ? <Text style={[T.dim, { marginRight: 14 }]}>{D(r.dist, 1)} {DU()}</Text> : null}
              <Text style={[num, { fontSize: 24, color: !r ? C.line : !r.valid ? C.warn : isPb ? C.good : C.text }]}>{r ? r.time.toFixed(2) : '--'}</Text>
            </View>
          );
        })}
        {!shown.length ? <Text style={T.dim}>No tests chosen.</Text> : null}
        {last ? <Btn style={{ marginTop: 12 }} title="Open timeslip" onPress={() => nav.push('Timeslip', <DragDetail id={last.id} />)} /> : null}
      </Card>
      <Card title="Set-up">
        <Toggle label="1 ft rollout" sub="Starts the clock after the first foot, as a drag strip does" value={st.rollout} onChange={(rollout) => db.set({ rollout })} />
        <Item title="Weather" sub={st.weather ? `Density altitude ${D(st.weather.daM)} ${DU()}` : 'Not set'} onPress={() => nav.push('Weather', <WeatherScreen />)} right="›" />
        <Item title="Car" sub={db.car.name} onPress={() => nav.tab(4)} right="›" />
      </Card>
    </Page>
  );
}

export function TestsScreen() {
  useDb();
  const st = db.settings, [kind, setKind] = useState<'speed' | 'dist'>('speed'), [from, setFrom] = useState('0'), [to, setTo] = useState('');
  const has = (id: string) => st.tests.includes(id);
  const flip = (id: string) => db.set({ tests: has(id) ? st.tests.filter((x) => x !== id) : [...st.tests, id] });
  const groups = [...new Set(db.allTests.map(testGroup))];
  const add = () => {
    const a = Number(from.replace(',', '.') || 0), b = Number(to.replace(',', '.'));
    if (!to || !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0 || (kind === 'speed' ? a === b : b <= 0)) return say('Check the numbers', kind === 'speed' ? 'Enter two different speeds.' : 'Enter a distance above zero.');
    const label = testLabel(kind, a, b, SU(), DU());
    if (db.allTests.some((t) => t.label === label)) return say('That test is already in the list');
    const id = 'c' + newId(), base = { id, from: speedFrom(a, st.units), label, custom: true };
    const t: Test = kind === 'speed' ? { ...base, kind, to: speedFrom(b, st.units) } : { ...base, kind, dist: st.units === 'imperial' ? b * FT : b };
    db.set({ custom: [...st.custom, t], tests: [...st.tests, id] });
    db.reindexRuns();
    setTo('');
  };
  return (
    <Page>
      <Text style={[T.dim, { marginBottom: 10 }]}>Chosen tests are shown and spoken. Every run stores all of them that it covers.</Text>
      {groups.map((g) => <Card key={g} title={g}><Row>{db.allTests.filter((t) => testGroup(t) === g).map((t) => <Chip key={t.id} text={t.label} on={has(t.id)} onPress={() => flip(t.id)} />)}</Row></Card>)}
      <Card title="Add your own">
        <Seg items={[['speed', 'Speed range'], ['dist', 'Distance']]} value={kind} onChange={setKind} />
        <Row style={{ marginTop: 10, alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}><Field label={`From speed (${SU()})`} value={from} onChange={setFrom} numeric /></View>
          <View style={{ flex: 1 }}><Field label={kind === 'speed' ? `To speed (${SU()})` : `Distance (${DU()})`} value={to} onChange={setTo} numeric /></View>
        </Row>
        <Text style={[T.dim, { marginBottom: 10 }]}>For braking, make the first speed the higher one.</Text>
        <Btn title="Add test" kind="main" onPress={add} />
        {st.custom.map((t) => <Item key={t.id} title={t.label} right={<Btn small kind="bad" title="Delete" onPress={() => db.set({ custom: st.custom.filter((x) => x.id !== t.id), tests: st.tests.filter((x) => x !== t.id) })} />} />)}
      </Card>
    </Page>
  );
}
