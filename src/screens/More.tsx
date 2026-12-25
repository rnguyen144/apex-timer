import React, { useState } from 'react';
import { Image, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { engine } from '../engine';
import { db, newId } from '../io/db';
import { fileUri, keepFile, removeFile, shareText } from '../io/files';
import { clearTiles } from '../io/tiles';
import { makeWeather } from '../core/weather';
import { LB } from '../core/units';
import type { Car } from '../core/types';
import { attempt, Btn, C, Card, confirm, Field, Item, Page, Row, say, Seg, Stat, T, Toggle, useNav } from '../ui/kit';
import { D, DU, isDemo, useDb, when } from '../ui/parts';
import { DeviceScreen } from './Device';
import { TestsScreen } from './Drag';
import { importFiles, LeaderboardScreen, ReportScreen } from './History';
import { TracksScreen } from './Tracks';
import { ClipsScreen } from './Video';

export function MoreScreen() {
  useDb();
  const nav = useNav(), st = db.settings, go = (t: string, n: React.ReactNode) => () => nav.push(t, n);
  return (
    <Page>
      <Card title="Garage" right={<Btn small title="Add a car" onPress={go('New car', <CarScreen />)} />}>
        {db.cars.map((c) => (
          <Item key={c.id} title={c.name} sub={[c.year, c.power && `${c.power} hp`, c.id === st.carId ? 'In use' : ''].filter(Boolean).join(', ') || 'Tap to add details'} mark={c.id === st.carId ? C.accent : C.line} onPress={go('Car', <CarScreen car={c} />)}
            right={c.id === st.carId ? <Btn small title="Report" onPress={go('Performance report', <ReportScreen carId={c.id} />)} /> : <Btn small title="Use" onPress={() => db.set({ carId: c.id })} />} />
        ))}
      </Card>
      <Card>
        <Item title="Leaderboard" sub="Your runs and laps against your friends'" right="›" onPress={go('Leaderboard', <LeaderboardScreen />)} />
        <Item title="Tracks" sub={`${db.tracks.length} saved`} right="›" onPress={go('Tracks', <TracksScreen />)} />
        <Item title="Tests" sub={`${st.tests.length} chosen, ${st.custom.length} of your own`} right="›" onPress={go('Tests', <TestsScreen />)} />
        <Item title="Videos" sub={`${db.clips.length} in the app`} right="›" onPress={go('Videos', <ClipsScreen />)} />
        <Item title="Weather" sub={st.weather ? `Density altitude ${D(st.weather.daM)} ${DU()}` : 'Not set'} right="›" onPress={go('Weather', <WeatherScreen />)} />
        <Item title="GPS device" sub={engine.source ? engine.source.name : 'Not connected'} right="›" onPress={go('GPS device', <DeviceScreen />)} />
      </Card>
      <Settings />
    </Page>
  );
}

function Settings() {
  const st = db.settings, [driver, setDriver] = useState(st.driver);
  return (
    <>
      <Card title="Settings">
        <Row style={{ marginBottom: 8 }}><Text style={T.body}>Units</Text><Seg items={[['imperial', 'mph, feet'], ['metric', 'km/h, metres']]} value={st.units} onChange={(units) => db.set({ units })} /></Row>
        <Toggle label="1 ft rollout" sub="Starts the clock after the first foot, as a drag strip does" value={st.rollout} onChange={(rollout) => db.set({ rollout })} />
        <Toggle label="Spoken times" value={st.voice} onChange={(voice) => db.set({ voice })} />
        <View style={{ height: 10 }} />
        <Field label="Driver name on new recordings" value={driver} onChange={(v) => { setDriver(v); db.set({ driver: v.trim() }); }} />
      </Card>
      <Card title="Backup">
        <Row>
          <Btn small title="Back up everything" onPress={() => attempt('Could not back up', () => shareText(`apex_backup_${new Date().toISOString().slice(0, 10)}.json`, db.backup(), 'application/json'))} />
          <Btn small title="Restore or import" onPress={importFiles} />
          {db.index.some(isDemo) ? <Btn small title="Delete demo recordings" onPress={() => confirm('Delete all demo recordings?', 'Your real ones stay.', 'Delete', () => db.index.filter(isDemo).forEach((s) => db.remove(s.id)))} /> : null}
          <Btn small title="Delete saved maps" onPress={() => confirm('Delete saved maps?', 'They download again when there is internet.', 'Delete', clearTiles)} />
        </Row>
        <Text style={[T.dim, { marginTop: 8 }]}>Holds recordings, cars, tracks and tests, without photos and videos. Restoring only adds what is missing.</Text>
      </Card>
      <Text style={T.dim}>Use a closed road or track. Don't touch the phone while driving.</Text>
    </>
  );
}

function CarScreen({ car }: { car?: Car }) {
  const nav = useNav(), imp = db.settings.units === 'imperial';
  const [c, setC] = useState<Car>(car ?? { id: newId(), name: '', year: '', power: '', weightKg: 1500, drive: 'RWD', tires: '', mods: '', photo: '' });
  const [w, setW] = useState(String(Math.round(imp ? c.weightKg / LB : c.weightKg)));
  const set = (p: Partial<Car>) => setC({ ...c, ...p });
  const photo = () => attempt('Could not add the photo', async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: true, aspect: [16, 9] });
    if (r.canceled) return;
    const name = await keepFile(r.assets[0].uri, `car_${newId()}.jpg`);
    set({ photo: name });
  });
  const save = () => {
    const kg = Number(w.replace(',', '.')) * (imp ? LB : 1);
    if (!c.name.trim()) return say('Give the car a name');
    if (!(kg > 100 && kg < 20000)) return say('Check the weight');
    if (car?.photo && car.photo !== c.photo) removeFile(car.photo);
    db.saveCar({ ...c, name: c.name.trim(), weightKg: Math.round(kg) });
    if (!car) db.set({ carId: c.id });
    nav.pop();
  };
  return (
    <Page>
      {c.photo ? <Image source={{ uri: fileUri(c.photo) }} style={{ height: 200, borderRadius: 12, marginBottom: 12 }} resizeMode="cover" /> : null}
      <Card>
        <Btn small title={c.photo ? 'Change photo' : 'Add photo'} style={{ alignSelf: 'flex-start', marginBottom: 12 }} onPress={photo} />
        <Field label="Name" value={c.name} onChange={(name) => set({ name })} placeholder="Make and model" />
        <Field label="Year" value={c.year} onChange={(year) => set({ year })} numeric />
        <Field label="Power (hp)" value={c.power} onChange={(power) => set({ power })} numeric />
        <Field label={`Weight with driver (${imp ? 'lb' : 'kg'})`} value={w} onChange={setW} numeric />
        <Row style={{ marginBottom: 12 }}><Text style={T.dim}>Driven wheels</Text><Seg items={[['RWD', 'Rear'], ['FWD', 'Front'], ['AWD', 'All']]} value={c.drive} onChange={(drive) => set({ drive })} /></Row>
        <Field label="Tyres" value={c.tires} onChange={(tires) => set({ tires })} />
        <Field label="Modifications" value={c.mods} onChange={(mods) => set({ mods })} multiline />
        <Row>
          <Btn title="Save" kind="main" onPress={save} />
          {car ? <Btn title="Performance report" onPress={() => nav.push('Performance report', <ReportScreen carId={car.id} />)} /> : null}
          {car && db.cars.length > 1 ? <Btn title="Delete" kind="bad" onPress={() => confirm('Delete this car?', 'Its recordings stay.', 'Delete', () => { db.deleteCar(car.id); if (car.photo) removeFile(car.photo); nav.pop(); })} /> : null}
        </Row>
      </Card>
    </Page>
  );
}

export function WeatherScreen() {
  useDb();
  const w = db.settings.weather, imp = db.settings.units === 'imperial', [busy, setBusy] = useState(false);
  const [t, setT] = useState(w ? (imp ? w.tempC * 1.8 + 32 : w.tempC).toFixed(0) : ''), [h, setH] = useState(w ? w.rh.toFixed(0) : ''), [p, setP] = useState(w ? w.hpa.toFixed(0) : '');
  const n = (x: string) => Number(x.replace(',', '.'));
  const manual = () => {
    const c = imp ? (n(t) - 32) / 1.8 : n(t);
    if (!t || !h || !p || !(c > -50 && c < 60) || !(n(h) >= 0 && n(h) <= 100) || !(n(p) > 500 && n(p) < 1100)) return say('Check the numbers', 'Humidity is 0 to 100, pressure about 600 to 1050 hPa.');
    db.set({ weather: makeWeather(c, n(h), n(p), 'Typed in') });
  };
  return (
    <Page>
      <Card title="Now">
        {w ? <>
          <Row>
            <Stat label="Density altitude" value={D(w.daM)} unit={DU()} />
            <Stat label="Temperature" value={(imp ? w.tempC * 1.8 + 32 : w.tempC).toFixed(0)} unit={imp ? '°F' : '°C'} />
            <Stat label="Humidity" value={w.rh.toFixed(0)} unit="%" />
            <Stat label="Air pressure" value={w.hpa.toFixed(0)} unit="hPa" />
            <Stat label="Air density" value={(w.ratio * 100).toFixed(1)} unit="% of standard" />
          </Row>
          <Text style={[T.dim, { color: Date.now() - w.at > 3 * 3600e3 ? C.warn : C.dim }]}>{w.source}, {when(w.at)}{Date.now() - w.at > 3 * 3600e3 ? '. Too old: new runs are saved without weather until you update it.' : ''}</Text>
        </> : <Text style={T.dim}>Not set. With weather, runs show the density altitude and can be corrected to sea level.</Text>}
        <Row style={{ marginTop: 10 }}><Btn title={busy ? 'Getting it' : 'Get the weather here'} kind="main" disabled={busy || !engine.last} onPress={() => attempt('No weather', async () => { setBusy(true); try { const x = await engine.updateWeather(); setT((imp ? x.tempC * 1.8 + 32 : x.tempC).toFixed(0)); setH(x.rh.toFixed(0)); setP(x.hpa.toFixed(0)); } finally { setBusy(false); } })} /></Row>
        <Text style={[T.dim, { marginTop: 8 }]}>{engine.last ? 'Needs internet (Open-Meteo).' : 'Needs a GPS position and internet. The phone\'s own GPS is enough.'}</Text>
      </Card>
      <Card title="Type it in">
        <Field label={`Temperature (${imp ? '°F' : '°C'})`} value={t} onChange={setT} numeric />
        <Field label="Humidity (%)" value={h} onChange={setH} numeric />
        <Field label="Air pressure at the track (hPa, not corrected to sea level)" value={p} onChange={setP} numeric />
        <Btn title="Use these" onPress={manual} />
      </Card>
    </Page>
  );
}
