// The boards' firmware: what they have, what the app brings, and installing it over Wi-Fi.
import React, { useEffect } from 'react';
import { Text, View } from 'react-native';
import { BUNDLED } from '../core/bundled';
import { BOARD_NAME, compare, type Board } from '../core/firmware';
import { engine } from '../engine';
import { updater } from '../io/updater';
import { Btn, C, Card, confirm, Page, T, useTick } from '../ui/kit';

const STEP = { send: 'Sending', restart: 'Restarting. Stay on the "Apex" Wi-Fi.', check: 'Checking that it runs. Keep the power on.' };

/** For the Setup page: one line about both boards. */
export function firmwareText(): string {
  const todo = (['gps', 'obd'] as const).filter((b) => updater.linked(b) && compare(b, updater.has(b), BUNDLED[b].fw) === 'update');
  return todo.length ? `New version for the ${todo.map((b) => BOARD_NAME[b]).join(' and the ')}` : updater.linked('gps') ? 'Nothing new to install' : 'Update the boards over Wi-Fi';
}

function BoardCard({ b }: { b: Board }) {
  const u = updater, on = u.linked(b), has = u.has(b), ours = BUNDLED[b].fw, c = has ? compare(b, has, ours) : 'unknown', busy = u.board === b, r = u.result?.board === b ? u.result : null, why = u.blocked(b);
  const id = b === 'gps' ? engine.source?.status.id : engine.car.status.id;
  const go = () => confirm(`Install ${ours}?`, 'Takes about half a minute. Keep the board\'s power on and Apex open. Timing stops meanwhile.', 'Install', () => { void u.install(b); });
  const can = on && (c === 'update' || c === 'same' || c === 'newer');
  return (
    <Card title={BOARD_NAME[b] + (on && id ? ` ${id}` : '')}>
      <Text style={T.body}>{busy ? STEP[u.step!] : !on ? 'Not connected' : `Has ${has || 'an unknown version'}`}</Text>
      <Text style={[T.dim, { marginTop: 4 }]}>This app brings {ours}.{busy || !on ? '' : c === 'same' ? ' Up to date.' : c === 'newer' ? ' The board is ahead of it.' : ''}</Text>
      {busy ? <View style={{ height: 8, borderRadius: 4, backgroundColor: C.line, marginTop: 12, overflow: 'hidden' }}><View style={{ height: 8, width: `${Math.round((u.step === 'send' ? u.part * 0.5 : u.step === 'restart' ? 0.6 : 0.8) * 100)}%`, backgroundColor: C.accent }} /></View> : null}
      {on && !busy && (c === 'usb' || (c === 'unknown' && has)) ? <Text style={{ color: C.warn, marginTop: 8 }}>This version can't be updated over Wi-Fi. Flash it once over USB; after that it works from here.</Text> : null}
      {r && !busy ? <Text style={{ color: r.ok ? C.good : C.warn, marginTop: 8 }}>{r.text}</Text> : null}
      {can && !busy ? <>
        {why ? <Text style={[T.dim, { marginTop: 8 }]}>{why}</Text> : null}
        <Btn title={c === 'update' ? `Install ${ours}` : c === 'same' ? 'Install again' : `Go back to ${ours}`} small={c !== 'update'} kind={c === 'update' ? 'main' : 'plain'} disabled={!!why || !!u.board} style={{ marginTop: 12, alignSelf: c === 'update' ? 'stretch' : 'flex-start' }} onPress={go} />
      </> : null}
    </Card>
  );
}

export function FirmwareScreen() {
  useTick(4);
  useEffect(() => { void updater.prepare(); }, []);
  return (
    <Page>
      <BoardCard b="gps" />
      <BoardCard b="obd" />
      <Text style={T.dim}>{updater.ready.gps && updater.ready.obd ? 'The firmware is on this phone, so no internet is needed.' : updater.missing ? 'The firmware isn\'t on this phone yet. Open this page once with internet.' : 'Getting the firmware onto this phone.'} If new firmware doesn't start, the board goes back to the old one by itself.</Text>
    </Page>
  );
}
