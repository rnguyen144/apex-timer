import React from 'react';
import { Linking, Text } from 'react-native';
import { engine } from '../engine';
import { db } from '../io/db';
import { tileStats } from '../io/tiles';
import { BOARD_URL } from '../io/address';
import { attempt, Btn, C, Card, Field, Page, Row, Stat, T, useTick } from '../ui/kit';
import { D, DU, gpsLine, S, SU } from '../ui/parts';
import type { SourceKind } from '../io/sources';

const KINDS: [SourceKind, string, string][] = [
  ['board', 'Apex GPS board', 'Join the Wi-Fi network "Apex" (password apextimer1) in the phone\'s settings first. If the phone says it has no internet, stay connected.'],
  ['phone', 'This phone\'s GPS', 'About one reading a second: good for the map and for trying the app, too slow for valid times.'],
  ['demo-drag', 'Demo: drag strip', 'Simulated runs, to try everything at home. They are saved like real ones, marked as demo.'],
  ['demo-lap', 'Demo: race track', 'Simulated laps on a made-up track.'],
];

export function DeviceScreen() {
  useTick(4);
  const [url, setUrl] = React.useState(db.settings.url);
  const e = engine, s = e.source, st = s?.status, l = e.last, g = gpsLine();
  return (
    <Page>
      <Card title={s ? s.name : 'Choose a GPS'} right={s ? <Btn small title="Disconnect" onPress={() => e.disconnect()} /> : null}>
        <Text style={{ color: g.color, fontWeight: '600', marginBottom: 8 }}>{g.text}</Text>
        {KINDS.filter(([k]) => k !== s?.kind).map(([k, name, sub]) => <React.Fragment key={k}><Btn title={name} kind={!s && k === 'board' ? 'main' : 'plain'} onPress={() => e.connect(k)} style={{ marginTop: 6 }} /><Text style={[T.dim, { marginTop: 4, marginBottom: 8 }]}>{sub}</Text></React.Fragment>)}
      </Card>
      {l && s ? (
        <Card title="GPS quality">
          <Row>
            <Stat label="Fix" value={!e.fresh ? 'Lost' : l.fix >= 3 ? '3D' : l.fix === 2 ? '2D' : 'None'} color={e.fresh && l.fix >= 3 ? C.good : C.warn} />
            <Stat label="Satellites" value={l.sats ? String(l.sats) : '--'} />
            <Stat label="Readings" value={e.hz.toFixed(1)} unit="Hz" color={e.hz >= 8 ? C.good : C.warn} />
            <Stat label="Position" value={l.fix >= 2 ? '±' + D(e.posError) : '--'} unit={DU()} />
            <Stat label="Speed" value={'±' + S(l.sacc, 2)} unit={SU()} color={l.sacc <= 0.5 ? C.good : C.warn} />
            <Stat label="Height" value={D(l.alt)} unit={DU()} />
          </Row>
          {l.fix >= 2 ? <Text style={T.dim}>{l.lat.toFixed(6)}, {l.lon.toFixed(6)}</Text> : null}
          {e.fresh && e.pos.still ? <Text style={T.dim}>Parked: the map holds its place.{e.pos.wander >= 0 ? ` The raw position strayed ${D(e.pos.wander)} ${DU()} in the last minute.` : ''}</Text> : null}
        </Card>
      ) : null}
      {s?.kind === 'board' && st ? (
        <Card title="Board">
          <Text style={T.body}>Firmware {st.fw || 'unknown'}, set to {st.gpsHz || '--'} Hz{st.gnss ? `, ${st.gnss === 'gps_only' ? 'GPS satellites only' : st.gnss === 'gps_galileo' ? 'GPS and Galileo' : 'all satellites'}` : ''}</Text>
          {st.sky ? <Text style={T.dim}>Hears {st.sky.seen} satellites, uses {st.sky.used}. Strongest signal {st.sky.best || '--'} dB-Hz (good is 35 or more).</Text> : null}
          {st.dropKB > 0 ? <Text style={{ color: C.warn }}>Weak Wi-Fi: {st.dropKB} kB/s lost</Text> : null}
          <Row style={{ marginVertical: 10 }}>
            <Btn small title="Fast, 18 Hz" kind={st.gpsHz >= 18 ? 'on' : 'plain'} onPress={() => s.send('F')} />
            <Btn small title="More satellites, 10 Hz" kind={st.gpsHz && st.gpsHz < 18 ? 'on' : 'plain'} onPress={() => s.send('N')} />
          </Row>
          <Text style={T.dim}>Fast is best for timing. More satellites helps where trees or buildings hide the sky. A change takes a few seconds.</Text>
          {st.fw.startsWith('apex') ? <Btn small style={{ marginTop: 10, alignSelf: 'flex-start' }} title="Update the firmware" onPress={() => attempt('Could not open the page', () => Linking.openURL(db.settings.url.replace(/^ws/, 'http').replace(/:\d+\/?.*$/, '/')))} /> : null}
          {st.messages.slice(-5).map((m, i) => <Text key={i} style={[T.dim, { fontSize: 11 }]}>{m}</Text>)}
        </Card>
      ) : null}
      <Card title="Board address">
        <Field label="WebSocket address" value={url} onChange={setUrl} />
        <Row>
          <Btn small title="Save" disabled={url === db.settings.url || !/^wss?:\/\/[^\s/]+/.test(url)} onPress={() => { db.set({ url: url.trim() }); if (s?.kind === 'board') e.connect('board'); }} />
          <Btn small title="Back to normal" onPress={() => { setUrl(BOARD_URL); db.set({ url: BOARD_URL }); }} />
        </Row>
      </Card>
      {tileStats.pending ? <Text style={T.dim}>{tileStats.pending} map tiles still downloading</Text> : null}
    </Page>
  );
}
