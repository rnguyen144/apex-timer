import React, { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { engine } from '../engine';
import { db } from '../io/db';
import { alarm } from '../core/live';
import { chosenOf } from '../core/channels';
import { shown, type Def } from '../core/obd';
import { Btn, C, Card, Item, num, Page, Row, SERIES, T, useLow, useNav, useTick } from '../ui/kit';
import { Chart } from '../ui/Chart';
import { OwnCharts, ownScale, PickChannels, Together } from '../ui/DataView';
import { S, SU, useDb } from '../ui/parts';
import { BMW_MUTE, CarDataScreen, OLD_ONLY, openFaults } from './CarData';
import { CameraScreen } from './Video';
import { GoProBtn } from './GoPro';

const sh = (d: Def) => shown(d.unit, d.digits, db.settings.units);
export const showValue = (d: Def, v: number) => { const s = sh(d); return Number.isFinite(v) ? (v * s.k + s.o).toFixed(s.digits).replace(/^-(0\.?0*)$/, '$1') : '--'; };

export function LiveScreen() {
  useTick(10); useDb();
  const e = engine, nav = useNav(), low = useLow(), width = useWindowDimensions().width, wide = !low && width > 600;
  const [peaks, setPeaks] = useState(false);
  if (!e.source) return <Welcome />;
  const defs = e.liveDefs, dash = e.dash.map((id) => defs.find((d) => d.id === id)).filter((d) => !!d), rpm = e.rpm, gear = e.value('gear'); 
  const all = defs.map((d) => ({ ...d, t: [], v: [], car: !!d.req })), graphs = () => chosenOf('live', all, db.settings.views.live), on = graphs(), live = e.fresh;
  const setGraphs = (live: string[]) => db.set({ views: { ...db.settings.views, live } });
  // a tap puts a signal in the graphs or takes it out; one always stays
  const flip = (id: string) => { const n = on.includes(id) ? on.filter((x) => x !== id) : [...on, id]; if (n.length) setGraphs(n); };
  const edit = () => nav.push('Gauges', <PickChannels title="Gauges, in this order" all={all} get={() => e.dash} set={(x) => db.set({ dash: x })} reset={() => db.set({ dash: [] })} note={e.fixedCar ? OLD_ONLY : undefined} />);
  const rest = e.car.list.filter((d) => !e.dash.includes(d.id) && Number.isFinite(e.value(d.id)));
  return (
    <Page>
      {low && Number.isFinite(rpm) ? <Rpm rpm={rpm} /> : null}
      <View style={low ? { flexDirection: 'row', alignItems: 'center', gap: 12 } : null}>
      <Pressable accessibilityRole="button" accessibilityLabel="Speed, in the graphs or not" onPress={() => flip('speed')} style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', marginBottom: 4, ...(low ? { width: '38%' } : {}) }}>
        {!Number.isFinite(gear) ? <View style={{ width: 44 }} /> : <View style={{ width: 70, alignItems: 'center', paddingBottom: 16 }}><Text style={[num, { fontSize: 44 }]}>{gear > 0 ? gear : '–'}</Text><Text style={T.dim}>gear</Text></View>}
        <Text testID="speed" style={[num, { fontSize: 104, lineHeight: 116, textAlign: 'center' }]}>{live ? S(e.speed, 0) : '--'}</Text>
        <Text style={[T.dim, { width: Number.isFinite(gear) ? 70 : 44, paddingLeft: 6, paddingBottom: 24 }]}>{SU()}</Text>
      </Pressable>
      {!low && Number.isFinite(rpm) ? <Rpm rpm={rpm} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10, ...(low ? { flex: 1 } : {}) }}>
        {dash.map((d) => {
          const v = e.value(d.id), p = e.peak(d.id), bad = alarm(d.id, v, rpm);
          return (
            <Pressable key={d.id} accessibilityRole="button" accessibilityLabel={`${d.label}, in the graphs or not`} accessibilityState={{ selected: on.includes(d.id) }} onPress={() => flip(d.id)} style={{ flexGrow: 1, flexBasis: wide ? '18%' : '30%', backgroundColor: bad ? '#5c2226' : C.card, borderRadius: 12, padding: 10, borderWidth: 1.5, borderColor: on.includes(d.id) ? C.accent : 'transparent' }}>
              <Text style={{ color: C.dim, fontSize: 12 }} numberOfLines={1}>{d.label}</Text>
              <Text style={[num, { fontSize: 27 }]} numberOfLines={1} adjustsFontSizeToFit>{showValue(d, v)}<Text style={{ fontSize: 12, color: C.dim }}> {sh(d).unit}</Text></Text>
              {peaks ? <Text style={[T.dim, { fontSize: 11, fontVariant: ['tabular-nums'] }]} numberOfLines={1}>{p ? `${showValue(d, p.lo)} to ${showValue(d, p.hi)}` : ' '}</Text> : null}
            </Pressable>
          );
        })}
      </View>
      </View>
      <Row style={{ marginBottom: 12 }}>
        <Btn small title="Change gauges" onPress={edit} />
        <Btn small kind={peaks ? 'on' : 'plain'} title="Peaks" onPress={() => setPeaks(!peaks)} />
        {peaks ? <Btn small title="Reset peaks" onPress={() => e.resetPeaks()} /> : null}
        <Btn small title="Film" onPress={() => nav.push('Camera', <CameraScreen />)} />
        <GoProBtn small />
        {e.car.on && !e.fixedCar ? <Btn small title="Fault codes" onPress={() => openFaults(nav)} /> : null}
      </Row>
      <Card>
        <Row style={{ marginBottom: 6 }}>
          <Btn small kind="main" title="Choose signals" onPress={() => nav.push('Signals', <PickChannels title="Shown, from top to bottom" all={all} get={graphs} set={setGraphs} reset={() => { const v = { ...db.settings.views }; delete v.live; db.set({ views: v }); }} />)} />
          {on.length > 1 ? <Together /> : null}
        </Row>
        <Text style={[T.dim, { marginBottom: 8 }]}>Last 30 seconds. Tap a value above to add or remove it.</Text>
        <LiveCharts list={on.map((id) => defs.find((d) => d.id === id)!)} />
      </Card>
      {rest.length ? <Card title="Also from the car" right={<Btn small title="Add all" onPress={() => db.set({ dash: [...e.dash, ...rest.map((d) => d.id)] })} />}>
        {rest.map((d) => <Item key={d.id} title={d.label} right={`${showValue(d, e.value(d.id))} ${sh(d).unit}`} mark={on.includes(d.id) ? C.accent : C.line} onPress={() => flip(d.id)} />)}
      </Card> : null}
      <Card title="Grip"><LiveG /></Card>
      {!e.car.linked && e.source.kind === 'board' ? <Card title="Engine data">
        <Text style={[T.dim, { marginBottom: 10 }]}>Plug the OBD board into the car and it joins by itself: engine speed, throttle, temperatures and more, on every chart.</Text>
        <Btn small style={{ alignSelf: 'flex-start' }} title="How to set it up" onPress={() => nav.push('Car data', <CarDataScreen />)} />
      </Card> : null}
      {e.bmw && e.car.on && e.own.mixed ? <Text style={{ color: C.warn, marginBottom: 8 }}>{BMW_MUTE}</Text> : null}
      {e.error ? <Text style={{ color: C.bad }}>{e.error}</Text> : null}
    </Page>
  );
}

/** The last half minute of each. All end at the same moment, so what happened together stands together. */
function LiveCharts({ list }: { list: Def[] }) {
  const e = engine, h = list.map((d) => e.tail(d.id, 30)), end = Math.max(...h.map((x) => x.t[x.t.length - 1] ?? -Infinity)), win: [number, number] = [-30, 0], many = list.length;
  const x = h.map((q) => q.t.map((t) => t - end));
  if (many > 1 && db.settings.together) return <OwnCharts xUnit="s" win={win} lines={list.map((d, k) => { const p = e.peak(d.id); let lo = p?.lo ?? Infinity, hi = p?.hi ?? -Infinity; for (const v of h[k].v) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return ownScale(d, k, x[k], h[k].v, lo, hi, e.value(d.id)); })} />;
  return <>{list.map((d, k) => { const s = sh(d), last = k === many - 1; return <Chart key={d.id} title={d.label} lines={[{ label: d.label, color: SERIES[0], x: x[k], y: h[k].v.map((v) => v * s.k + s.o), now: `${showValue(d, e.value(d.id))} ${s.unit}` }]} unit={s.unit} digits={s.digits} xUnit="s" height={many === 1 ? 150 : last ? 116 : 96} noX={!last} win={win} />; })}</>;
}

function Rpm({ rpm }: { rpm: number }) {
  const red = db.car.redline ?? Math.max(6500, Math.ceil((engine.peak('rpm')?.hi ?? engine.peak('p987.rpm')?.hi ?? 0) / 500) * 500), n = 32, top = red * 1.06, on = Math.round((rpm / top) * n);
  return (
    <View accessibilityLabel="Engine speed" style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', gap: 3 }}>{Array.from({ length: n }, (_, i) => { const r = ((i + 0.5) / n) * top; return <View key={i} style={{ flex: 1, height: 26, borderRadius: 3, backgroundColor: i < on ? (rpm > red ? C.bad : r > red ? C.bad : r > red * 0.87 ? C.warn : C.accent) : C.raised }} />; })}</View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 3 }}><Text style={[num, { fontSize: 18 }]}>{Math.round(rpm / 10) * 10} <Text style={T.dim}>rpm</Text></Text><Text style={T.dim}>{db.car.redline ? `Shift at ${red}` : ''}</Text></View>
    </View>
  );
}

function LiveG() {
  const e = engine, size = 210, c = size / 2, m = 1.2, k = (c - 12) / m, cl = (x: number) => Math.max(-m, Math.min(m, x)) * k;
  const a = e.tail('glat', 12).v, b = e.tail('glon', 12).v, n = Math.min(a.length, b.length), path = Array.from({ length: n }, (_, i) => `${i ? 'L' : 'M'}${(c + cl(a[a.length - n + i])).toFixed(1)} ${(c - cl(b[b.length - n + i])).toFixed(1)}`).join('');
  const g = e.fresh ? e.g : null, p = e.peak('glon'), q = e.peak('glat');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <Svg width={size} height={size}>
        {[0.5, 1].map((r) => <Circle key={r} cx={c} cy={c} r={r * k} stroke={C.line} fill="none" />)}
        <Path d={`M${c} 8V${size - 8}M8 ${c}H${size - 8}`} stroke={C.line} /><Path d={path || 'M0 0'} stroke={SERIES[1]} strokeWidth={2} fill="none" opacity={0.7} />
        {g ? <Circle cx={c + cl(g.lat)} cy={c - cl(g.lon)} r={8} fill={C.accent} stroke={C.card} strokeWidth={2} /> : null}
      </Svg>
      <View style={{ flex: 1 }}>{([['Accelerating', p?.hi], ['Braking', p && -p.lo], ['To the left', q && -q.lo], ['To the right', q?.hi]] as const).map(([t, v]) => <View key={t} style={{ marginBottom: 8 }}><Text style={{ color: C.dim, fontSize: 12 }}>{t}</Text><Text style={[num, { fontSize: 19 }]}>{v === undefined || v === null ? '--' : Math.max(0, v).toFixed(2)} <Text style={T.dim}>g</Text></Text></View>)}</View>
    </View>
  );
}

/** Nothing connected: the shortest way to seeing something. */
function Welcome() {
  const e = engine, nav = useNav();
  return (
    <Page>
      <Card>
        <Text style={[T.big, { marginBottom: 6 }]}>Connect your Apex board</Text>
        <Text style={[T.dim, { fontSize: 15, lineHeight: 21, marginBottom: 14 }]}>1. Power the board in the car.{'\n'}2. In the phone's Wi-Fi settings, join "Apex" (password apextimer1). If the phone warns about no internet, stay connected.{'\n'}3. Tap Connect. From then on the app does it by itself.</Text>
        <Btn title="Connect" kind="main" onPress={() => e.connect('board')} />
      </Card>
      <Card title="No board here?">
        <Btn title="Try a simulated drive" onPress={() => e.connect('demo-lap')} />
        <Text style={[T.dim, { marginTop: 6, marginBottom: 12 }]}>A race track with full engine data, to see everything the app does.</Text>
        <Btn title="Simulated drag strip" onPress={() => e.connect('demo-drag')} style={{ marginBottom: 12 }} />
        <Btn title="Use this phone's GPS" onPress={() => e.connect('phone')} />
        <Text style={[T.dim, { marginTop: 6 }]}>Map, speed and drive logs. It updates about once a second, too slow for valid times.</Text>
      </Card>
      {db.index.length ? <Btn title={`Your ${db.index.length} recordings`} onPress={() => nav.tab(2)} /> : null}
    </Page>
  );
}
