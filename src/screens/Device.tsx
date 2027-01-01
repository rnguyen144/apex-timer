import React from 'react';
import { Text } from 'react-native';
import { engine } from '../engine';
import { db } from '../io/db';
import { tileStats } from '../io/tiles';
import { orbits } from '../io/orbits';
import { BOARD_URL } from '../io/address';
import { readText, shareText, writeText } from '../io/files';
import { attempt, Btn, C, Card, Field, Page, Row, say, Stat, T, Toggle, useNav, useTick } from '../ui/kit';
import { D, DU, gpsLine, S, SU } from '../ui/parts';
import { FirmwareScreen } from './Firmware';
import { BoardSource, type SourceKind } from '../io/sources';

const KINDS: [SourceKind, string, string][] = [
  ['board', 'Apex GPS board', 'Join the Wi-Fi network "Apex" (password apextimer1) in the phone\'s settings first. If the phone says it has no internet, stay connected.'],
  ['mapache', 'Old OBD board (Mapache)', 'The OBD board on its older firmware. Join the Wi-Fi network "Mapache" (password mapache123) first and stay connected. Gives rpm, speed, throttle, load, coolant, intake air and manifold pressure of any car. Place and speed come from the phone, so times are not valid.'],
  ['phone', 'This phone\'s GPS', 'About one reading a second: good for the map and for trying the app, too slow for valid times.'],
  ['demo-drag', 'Demo: drag strip', 'Simulated runs, to try everything at home. They are saved like real ones, marked as demo.'],
  ['demo-lap', 'Demo: race track', 'Simulated laps on a made-up track.'],
];

export function DeviceScreen() {
  useTick(4);
  const nav = useNav();
  const [more, setMore] = React.useState(false);
  const [url, setUrl] = React.useState(db.settings.url);
  const e = engine, s = e.source, st = s?.status, l = e.last, g = gpsLine();
  return (
    <Page>
      <Card title={s ? s.name : 'Choose a GPS'} right={s ? <Btn small title="Disconnect" onPress={() => e.leave()} /> : null}>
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
          <Text style={T.body}>{st.id ? `Board ${st.id}. ` : ''}Firmware {st.fw || 'unknown'}, set to {st.gpsHz || '--'} Hz{st.gnss ? `, ${st.gnss === 'gps_only' ? 'GPS satellites only' : st.gnss === 'gps_galileo' ? 'GPS and Galileo' : 'all satellites'}` : ''}</Text>
          {st.sky ? <Text style={T.dim}>Hears {st.sky.seen} satellites, uses {st.sky.used}. Strongest signal {st.sky.best || '--'} dB-Hz (good is 35 or more).</Text> : null}
          {s instanceof BoardSource && s.corrected !== null && l && l.fix >= 3 ? <Text style={T.dim}>{s.corrected ? 'Uses correction signals from WAAS satellites.' : 'No correction signals (WAAS) right now. They come from satellites low in the sky, so a clear view helps.'}</Text> : null}
          {st.dropKB > 0 ? <Text style={{ color: C.warn }}>Weak Wi-Fi: {st.dropKB} kB/s lost</Text> : null}
          <Row style={{ marginVertical: 10 }}>
            <Btn small title="Fast, 18 Hz" kind={st.gpsHz >= 18 ? 'on' : 'plain'} onPress={() => s.send('F')} />
            <Btn small title="More satellites, 10 Hz" kind={st.gpsHz && st.gpsHz < 18 ? 'on' : 'plain'} onPress={() => s.send('N')} />
          </Row>
          <Text style={T.dim}>Fast is best for timing. More satellites helps where trees or buildings hide the sky. A change takes a few seconds.</Text>
          {st.fw.startsWith('apex') ? <Btn small style={{ marginTop: 10, alignSelf: 'flex-start' }} title="Firmware" onPress={() => nav.push('Firmware', <FirmwareScreen />)} /> : null}
          {st.messages.slice(-5).map((m, i) => <Text key={i} style={[T.dim, { fontSize: 11 }]}>{m}</Text>)}
        </Card>
      ) : null}
      {s?.kind === 'board' && st ? <MotionCard /> : null}
      <Btn small style={{ alignSelf: 'flex-start', marginBottom: 12 }} title={more ? 'Less' : 'More: quick start data, raw recording, address'} onPress={() => setMore(!more)} />
      {more ? <>
      <RawCard />
      <OrbitCard />
      <Card title="Board address">
        <Field label="WebSocket address" value={url} onChange={setUrl} />
        <Row>
          <Btn small title="Save" disabled={url === db.settings.url || !/^wss?:\/\/[^\s/]+/.test(url)} onPress={() => { db.set({ url: url.trim() }); if (s?.kind === 'board') e.connect('board'); }} />
          <Btn small title="Back to normal" onPress={() => { setUrl(BOARD_URL); db.set({ url: BOARD_URL }); }} />
        </Row>
      </Card>
      </> : null}
      {tileStats.pending ? <Text style={T.dim}>{tileStats.pending} map tiles still downloading</Text> : null}
    </Page>
  );
}

/** The motion sensor: whether it works, and how far it has learned its place in the car. */
function MotionCard() {
  const e = engine, m = e.nav.mount, imu = e.source!.status.imu, on = db.settings.imu;
  const text = !imu ? 'This firmware doesn\'t send the motion sensor. It needs version 1.2.'
    : imu === 'none' ? 'The board found no motion sensor. Check its wiring.'
    : !on ? 'Off: GPS alone is used.'
    : !e.imuOn ? 'Waiting for readings'
    : m.ready ? 'In use. It fills in between GPS readings, times launches, and bridges short GPS gaps.'
    : !m.levelled ? 'Step 1: waiting for a full stop of about 5 seconds, with Apex open. Stay in the car and leave the board where it is.'
    : Number.isNaN(m.bias[0]) ? 'Waiting for a short full stop, to set the sensor to zero. Only needed once: Apex remembers it.'
    : !e.good ? 'Waiting for better GPS. What it learned so far is kept.'
    : 'Step 2: just drive. It learns which way the board points from speeding up, braking and turning, usually within a few minutes. Steady cruising adds nothing. Until it is done, GPS alone times the runs.';
  return (
    <Card title="Motion sensor">
      <Text style={{ color: on && e.imuOn && m.ready ? C.good : C.text, marginBottom: 8 }}>{text}</Text>
      {on && e.imuOn ? <Row>
        <Stat label="Feels" value={e.nav.still ? 'Still' : 'Moving'} />
        <Stat label="Learned" value={(m.progress * 100).toFixed(0)} unit="%" color={m.ready ? C.good : C.warn} />
        <Stat label="GPS delay" value={(e.nav.latency * 1000).toFixed(0)} unit="ms" />
      </Row> : null}
      {imu && imu !== 'none' ? <Toggle label="Use the motion sensor" sub="Fix the board firmly in the car. If you move it, it learns again by itself." value={on} onChange={(x) => db.set({ imu: x })} /> : null}
      {on && m.levelled ? <Btn small title="Learn again" style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => e.forgetMount()} /> : null}
    </Card>
  );
}

const RAW = 'raw_last.txt';
/** Everything the board sends, in a file: for finding out what went wrong, or how good it could be. */
function RawCard() {
  const e = engine, on = !Number.isNaN(e.rawSecs), board = e.source?.kind === 'board', [kept, setKept] = React.useState(() => !!readText(RAW));
  const share = (t: string | null) => attempt('Could not share the file', async () => { if (t) await shareText(`apex_raw_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.txt`, t, 'text/plain'); });
  const stop = () => { const t = e.stopRaw(); if (!t) return; try { writeText(RAW, t); setKept(true); } catch {} void share(t); };
  if (!board && !on && !kept) return null;
  return (
    <Card title="Raw recording">
      <Text style={[T.dim, { marginBottom: 8 }]}>Saves everything the board sends, up to half an hour, to check and tune the accuracy on a PC. The file shows where you were.</Text>
      {on ? <Text style={[T.body, { marginBottom: 8 }]}>Recording: {Math.floor(e.rawSecs / 60)}:{String(Math.floor(e.rawSecs % 60)).padStart(2, '0')}</Text> : null}
      <Row>
        {on ? <Btn small kind="bad" title="Stop and share" onPress={stop} /> : board ? <Btn small title="Start recording" onPress={() => e.startRaw()} /> : null}
        {!on && kept ? <Btn small title="Share the last one" onPress={() => share(readText(RAW))} /> : null}
      </Row>
    </Card>
  );
}

/** Satellite positions from the internet, for a quicker first fix. */
function OrbitCard() {
  const e = engine, n = orbits.list.length, min = Math.round((Date.now() - orbits.at) / 60e3), aid = e.source?.status.aid;
  return (
    <Card title="Quick start data">
      <Text style={T.body}>{orbits.busy ? 'Downloading' : n ? `${n} satellites, downloaded ${min < 1 ? 'just now' : min < 90 ? `${min} min ago` : `${Math.round(min / 60)} h ago`}` : 'None yet'}</Text>
      {orbits.error && !orbits.busy ? <Text style={{ color: C.warn }}>{orbits.error}</Text> : null}
      {aid ? <Text style={T.dim}>The board took {aid.ok}{aid.bad ? `, refused ${aid.bad}` : ''}.</Text> : null}
      <Text style={[T.dim, { marginVertical: 8 }]}>Tells the board where the satellites are, so it can find itself sooner and with weaker signals. Free, good for about 2 hours. Open the app with internet shortly before you drive; the board gets it when you connect.</Text>
      <Row>
        <Btn small title="Download now" disabled={orbits.busy} onPress={() => { void orbits.refresh(true); }} />
        {e.source?.kind === 'board' ? <Btn small title="Send to the board" onPress={() => { void e.aid().then((x) => { if (x) say('Not sent', x); }); }} /> : null}
      </Row>
    </Card>
  );
}
