import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text } from 'react-native';
import { engine } from '../engine';
import { db, newId } from '../io/db';
import { searchPlaces, trackOutlines, type Place } from '../io/online';
import { angDiff, distM, fromLocal, gateCentre, gateWidth, makeGate, toLocal } from '../core/geo';
import type { Gate, LatLon, Sample, Track } from '../core/types';
import { attempt, Btn, C, Card, confirm, Empty, Field, Item, Page, Row, say, Seg, SERIES, T, useNav } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { Chip, D, DU, trackGates, useDb } from '../ui/parts';

export function TracksScreen({ pick }: { pick?: boolean }) {
  useDb();
  const nav = useNav(), here: LatLon | null = engine.last ? [engine.last.lat, engine.last.lon] : null;
  const list = [...db.tracks].sort((a, b) => (here ? distM(here, gateCentre(a.start)) - distM(here, gateCentre(b.start)) : a.name.localeCompare(b.name)));
  return (
    <Page>
      <Row style={{ marginBottom: 12 }}><Btn title="Add a track" kind="main" onPress={() => nav.push('Find a track', <FindTrack />)} /></Row>
      <Card>
        {list.map((t) => <Item key={t.id} title={t.name} sub={[t.closed ? 'Circuit' : 'Point to point', `${t.sectors.length + 1} sector${t.sectors.length ? 's' : ''}`, here ? `${(distM(here, gateCentre(t.start)) / 1000).toFixed(1)} km away` : ''].filter(Boolean).join(', ')}
          onPress={() => { if (pick) { db.set({ trackId: t.id }); nav.pop(); } else nav.push('Track lines', <TrackEditor track={t} />); }} right={pick ? <Btn small title="Edit" onPress={() => nav.push('Track lines', <TrackEditor track={t} />)} /> : '›'} />)}
        {!list.length ? <Empty text="No tracks yet. Find yours by name, or record a drive and place the lines on it." /> : null}
      </Card>
    </Page>
  );
}

function FindTrack() {
  const nav = useNav(), [q, setQ] = useState(''), [found, setFound] = useState<Place[] | null>(null), [busy, setBusy] = useState(false);
  const work = (f: () => Promise<void>) => attempt('That didn\'t work', async () => { setBusy(true); try { await f(); } finally { setBusy(false); } });
  const open = (name: string, at: LatLon) => nav.push('Track lines', <TrackEditor fresh track={{ id: newId(), name, closed: true, start: makeGate(at[0], at[1], 0, 0.01), finish: null, sectors: [], outline: [] }} />);
  const here = engine.last;
  return (
    <Page>
      <Card title="Search by name (needs internet)">
        <Field label="Race track or place" value={q} onChange={setQ} placeholder="Laguna Seca" />
        <Row><Btn title={busy ? 'Searching' : 'Search'} kind="main" disabled={busy || q.trim().length < 2} onPress={() => work(async () => setFound(await searchPlaces(q.trim())))} />
          <Btn title="Where I am now" disabled={!here || busy} onPress={() => here && open('New track', [here.lat, here.lon])} /></Row>
        {found?.map((p, i) => <Item key={i} title={p.name} sub={p.detail} right="›" onPress={() => { if (!busy) open(p.name, [p.lat, p.lon]); }} />)}
        {found && !found.length ? <Empty text="Nothing found. Try the nearest town." /> : null}
        <Text style={[T.dim, { marginTop: 8 }]}>Places and track shapes © OpenStreetMap contributors.</Text>
      </Card>
    </Page>
  );
}

/** Nearest piece of any known line on the road: its position and direction. */
function snap(at: LatLon, lines: LatLon[][], maxM: number): { at: LatLon; dir: number } | null {
  let best: { at: LatLon; dir: number } | null = null, bd = maxM;
  for (const l of lines) for (let i = 1; i < l.length; i++) {
    const [ax, ay] = toLocal(l[i - 1][0], l[i - 1][1], at[0], at[1]), [bx, by] = toLocal(l[i][0], l[i][1], at[0], at[1]);
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    if (L < 1e-6) continue;
    const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)), x = ax + f * dx, y = ay + f * dy, d = Math.hypot(x, y);
    if (d < bd) { bd = d; best = { at: fromLocal(x, y, at[0], at[1]), dir: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 }; }
  }
  return best;
}

/** A drive without a start line gets one where the car was fastest: usually the main straight. */
function propose(t: Track, trace?: Sample[]): Track {
  if (!trace?.length || gateWidth(t.start) > 1) return t;
  const s = trace.reduce((a, x) => (x.v > a.v ? x : a));
  return { ...t, start: makeGate(s.lat, s.lon, s.hdg, 30) };
}

export function TrackEditor({ track, trace, fresh, onSave }: { track: Track; trace?: Sample[]; fresh?: boolean; onSave?: (t: Track) => void }) {
  const nav = useNav(), [t, setT] = useState(() => propose(track, trace)), [sel, setSel] = useState<number>(0);    // 0 start, -1 finish, n sector
  const centre = useRef<LatLon | null>(null), [jump, setJump] = useState(0), saved = db.tracks.some((x) => x.id === track.id);
  const placed = gateWidth(t.start) > 1, [shape, setShape] = useState(fresh ? 'Loading the track shape' : '');
  useEffect(() => {
    if (!fresh) return;
    let on = true;
    const c = gateCentre(track.start);
    trackOutlines(c[0], c[1]).then((l) => { if (!on) return; setShape(l.length ? '' : 'No race track is drawn here on the map. Place the lines by eye.'); setT((x) => ({ ...x, outline: l.map((y) => y.pts) })); })
      .catch((e) => { if (on) setShape(`The track shape could not be loaded: ${String(e?.message ?? e)} Place the lines by eye.`); });
    return () => { on = false; };
  }, []);
  const drive = useMemo(() => trace?.filter((s) => s.v > 1).map((s) => [s.lat, s.lon] as LatLon), [trace]);
  const lines = useMemo(() => (drive ? [drive] : t.outline ?? []), [drive, t.outline]);
  const traces = useMemo(() => [...(t.outline ?? []).map((pts) => ({ pts, color: C.blue, width: 3 })), ...(drive ? [{ pts: drive, color: SERIES[0], width: 3 }] : [])], [drive, t.outline]);
  const gate: Gate | null = sel === 0 ? (placed ? t.start : null) : sel === -1 ? t.finish : t.sectors[sel - 1] ?? null;
  const put = (g: Gate) => setT(sel === 0 ? { ...t, start: g } : sel === -1 ? { ...t, finish: g } : { ...t, sectors: Object.assign([...t.sectors], { [sel - 1]: g }) });
  const change = (dDir: number, width?: number) => { if (!gate) return; const c = gateCentre(gate); put(makeGate(c[0], c[1], gate.dir + dDir, width ?? gateWidth(gate))); };
  const place = () => {
    const c = centre.current;
    if (!c) return;
    const s = snap(c, lines, drive ? 250 : 80), w = gate ? gateWidth(gate) : 30;
    // a recorded drive knows which way it went; on a map outline keep the way round already chosen
    const dir = s ? (!drive && gate && Math.abs(angDiff(gate.dir, s.dir)) > 90 ? s.dir + 180 : s.dir) : gate?.dir ?? 0;
    put(makeGate((s?.at ?? c)[0], (s?.at ?? c)[1], dir, w));
    if (!s && lines.length) say('Not on the line', 'The cross is far from the track. Move the map so the cross is on it and place the line again.');
  };
  const here = engine.fresh ? engine.last : null;
  const first = gateCentre(t.start), foc = useMemo(() => (jump && gate ? { at: gateCentre(gate), zoom: 18, key: String(jump) } : placed && !drive && !t.outline?.length ? { at: first, zoom: 17, key: 'a' } : fresh && !lines.length ? { at: first, zoom: 15, key: 'b' } : null), [jump]);
  const save = () => {
    if (!placed) return say('Place the start line first');
    if (!t.closed && !t.finish) return say('Place the finish line too', 'Or choose Circuit.');
    const x = { ...t, name: t.name.trim() || 'Track', finish: t.closed ? null : t.finish };
    db.saveTrack(x); db.set({ trackId: x.id }); onSave?.(x); nav.pop();
  };
  const width = u(gate ? gateWidth(gate) : 30);
  return (
    <Page>
      <MapView height={380} style={{ marginBottom: 10 }} cross traces={traces} gates={placed ? trackGates({ ...t, id: 'x' }) : trackGates({ ...t, id: 'x' }).slice(1)} onCentre={(c) => { centre.current = c; }} fit={lines.length ? lines.flat() : undefined} fitKey={t.id} focus={foc}
        cars={here ? [{ at: [here.lat, here.lon], hdg: here.hdg, color: C.accent }] : []} />
      {shape ? <Text style={[T.dim, { color: C.warn, marginBottom: 10 }]}>{shape}</Text> : null}
      <Card title="Move the map so the cross is on the line, then tap Place">
        <Row style={{ marginBottom: 10 }}>
          <Chip text="Start" on={sel === 0} onPress={() => setSel(0)} />
          {!t.closed ? <Chip text="Finish" on={sel === -1} onPress={() => setSel(-1)} /> : null}
          {t.sectors.map((_, i) => <Chip key={i} text={`Sector line ${i + 1}`} on={sel === i + 1} onPress={() => setSel(i + 1)} />)}
          <Chip text="Add sector line" on={sel === t.sectors.length + 1} onPress={() => setSel(t.sectors.length + 1)} />
        </Row>
        <Row>
          <Btn title="Place" kind="main" onPress={place} />
          <Btn small title="My position" disabled={!here} onPress={() => here && put(makeGate(here.lat, here.lon, here.v > 2 ? here.hdg : gate?.dir ?? 0, gate ? gateWidth(gate) : 30))} />
          <Btn small title="Show it" disabled={!gate} onPress={() => setJump(jump + 1)} />
          {sel > 0 && gate ? <Btn small kind="bad" title="Remove" onPress={() => { setT({ ...t, sectors: t.sectors.filter((_, i) => i !== sel - 1) }); setSel(0); }} /> : null}
        </Row>
        <Row style={{ marginTop: 10 }}>
          <Btn small title="Other way" disabled={!gate} onPress={() => change(180)} />
          {[-15, -3, 3, 15].map((d) => <Btn key={d} small title={`${d > 0 ? '+' : ''}${d}°`} disabled={!gate} onPress={() => change(d)} />)}
        </Row>
        <Row style={{ marginTop: 10 }}>
          <Text style={T.dim}>Width {width}</Text>
          {[10, 20, 30, 50].map((w) => <Btn key={w} small title={u(w)} disabled={!gate} onPress={() => change(0, w)} />)}
        </Row>
        <Text style={[T.dim, { marginTop: 10 }]}>{trace && gateWidth(track.start) < 1 ? 'A start line is suggested where you were fastest. ' : ''}The arrow shows the driving direction: only crossings that way count. Place sector lines in the order you drive over them.</Text>
      </Card>
      <Card>
        <Field label="Name" value={t.name} onChange={(name) => setT({ ...t, name })} />
        <Seg items={[[true, 'Circuit'], [false, 'Point to point']]} value={t.closed} onChange={(closed) => { setT({ ...t, closed }); if (closed && sel === -1) setSel(0); }} />
        <Row style={{ marginTop: 12 }}>
          <Btn title="Save track" kind="main" onPress={save} />
          {saved && !onSave ? <Btn title="Delete" kind="bad" onPress={() => confirm('Delete this track?', 'Saved sessions keep their times.', 'Delete', () => { db.deleteTrack(track.id); nav.pop(); })} /> : null}
        </Row>
      </Card>
    </Page>
  );
}
const u = (m: number) => `${D(m)} ${DU()}`;
