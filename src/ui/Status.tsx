// The strip on top of every tab: what is connected and what is being recorded. A tap leads to the details.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { engine } from '../engine';
import { lapTime } from '../core/units';
import { C, T, useNav, useTick } from './kit';
import { D, DU } from './parts';
import { DeviceScreen } from '../screens/Device';
import { CarDataScreen } from '../screens/CarData';
import { GoProScreen } from '../screens/GoPro';

const Dot = ({ color }: { color: string }) => <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: color }} />;
export function gpsChip(): { color: string; text: string } {
  const e = engine, s = e.source;
  if (!s) return { color: C.dim, text: 'Not connected' };
  if (s.state !== 'open') return { color: C.warn, text: s.kind === 'board' || s.kind === 'mapache' ? 'Looking for the board' : s.error || 'Starting' };
  if (!e.fresh || !e.last) return { color: C.warn, text: 'No GPS data' };
  if (e.last.fix < 3) return { color: C.warn, text: e.last.sats ? `Finding satellites (${e.last.sats})` : 'Finding satellites' };
  return { color: e.good ? C.good : C.warn, text: `GPS ±${D(e.posError)} ${DU()}` };
}
export function carChip(): { color: string; text: string } | null {
  const c = engine.car, s = c.status;
  if (!engine.source || !c.linked) return null;
  return s.state === 'ok' ? { color: C.good, text: `Car ${s.rate}/s` } : { color: C.warn, text: s.state === 'wait' ? 'Car asleep' : 'Finding the car' };
}
export function camChip(): { color: string; text: string } | null {
  const c = engine.cam, s = c.status;
  if (!engine.source || !c.linked || s.state === 'off' || s.state === 'unpaired') return null;
  return s.rec ? { color: C.bad, text: `GoPro ${lapTime(c.dur, 0)}` } : s.state === 'ready' ? { color: s.batt >= 0 && s.batt < 15 || s.sd > 0 && s.sd < 4 || s.hot ? C.warn : C.good, text: `GoPro ${s.batt}%` } : { color: C.warn, text: 'GoPro' };
}
export function StatusStrip() {
  useTick(2);
  const nav = useNav(), e = engine, g = gpsChip(), c = carChip(), cam = camChip(), imu = e.imuOn, m = e.nav.mount;
  const Chip = ({ color, text, go }: { color: string; text: string; go: () => void }) => <Pressable accessibilityRole="button" accessibilityLabel={text} hitSlop={8} onPress={go} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Dot color={color} /><Text style={{ color: C.text, fontSize: 13, fontWeight: '600' }}>{text}</Text></Pressable>;
  const dev = () => nav.push('Connection', <DeviceScreen />);
  return (
    <View testID="status" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.line }}>
      <Chip color={g.color} text={g.text} go={dev} />
      {imu && !(cam && c && m.ready) ? <Chip color={m.ready ? C.good : C.warn} text={m.ready ? 'Motion' : `Motion ${(m.progress * 100).toFixed(0)}%`} go={dev} /> : null}
      {c ? <Chip color={c.color} text={c.text} go={() => nav.push('Car data', <CarDataScreen />)} /> : null}
      {cam ? <Chip color={cam.color} text={cam.text} go={() => nav.push('GoPro', <GoProScreen />)} /> : null}
      <View style={{ flex: 1 }} />
      {e.lap ? <Chip color={C.bad} text="Laps" go={() => nav.tab(1)} /> : e.drive && e.last ? <Chip color={C.bad} text={lapTime(e.last.t - e.drive.samples[0].t, 0)} go={dev} /> : null}
      {!e.source ? <Text style={[T.dim, { color: C.accent, fontWeight: '700' }]} onPress={dev}>Connect</Text> : null}
    </View>
  );
}
