// What the OBD board reads from the car: connection, which values, the car's own extras, fault codes.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { engine } from '../engine';
import { db, newId } from '../io/db';
import { chosen, customProblem, hasTwin, isBmw, dtcText, plan, PROFILES, type Custom, type Def } from '../core/obd';
import { attempt, Btn, C, Card, confirm, Empty, Field, Item, num, Page, Row, say, Seg, Stat, T, Toggle, useNav, useTick } from '../ui/kit';
import { shareText } from '../io/files';
import { useDb } from '../ui/parts';
import { showValue } from './Live';
import { shown } from '../core/obd';

/** A BMW's engine computer answers standard questions only. */
export const BMW_MUTE = 'The engine computer isn\'t answering BMW\'s own questions, so boost, torque, oil and the like are missing. Switch the ignition off for 15 seconds, then start again with both boards plugged in.';
/** The old firmware's limit, in words. */
export const OLD_ONLY = 'The OBD board\'s old firmware reads seven values: rpm, speed, throttle, engine load, coolant, intake air and manifold pressure. BMW, Porsche and other values need the Apex firmware on it.';
const RATES: [number, string][] = [[2, '2'], [5, '5'], [10, '10'], [20, '20'], [0, 'Fastest']];

/** In a BMW, reading the codes costs its own values until the ignition has been off. */
export function openFaults(nav: ReturnType<typeof useNav>) {
  const go = () => nav.push('Fault codes', <FaultsScreen />);
  if (engine.ownOnly) confirm('Read fault codes?', 'After that this BMW may stop sending boost, torque, oil and the like until the ignition has been off for 15 seconds.', 'Read', go); else go();
}

export function CarDataScreen() {
  useTick(3); useDb();
  const nav = useNav(), e = engine, c = e.car, s = c.status, car = db.car, o = car.obd, [busy, setBusy] = useState(false);
  const all = e.allDefs, on = chosen(o), ids = on.map((d) => d.id), polls = e.bmw ? e.polls : plan(on, o, db.settings.poll), groups = [...new Set(all.map((d) => d.group))];
  const set = (x: string[]) => e.saveObd({ chans: x }), flip = (d: Def) => set(ids.includes(d.id) ? ids.filter((x) => x !== d.id) : [...ids, d.id]);
  const scan = async () => { setBusy(true); const m = await e.scan(); setBusy(false); if (m) say('Not done', m); };
  const [head, sub] = e.fixedCar ? !c.linked ? ['Looking for the Mapache board', 'Join its Wi-Fi network "Mapache" and plug the board into the car.'] : s.state !== 'ok' ? ['Looking for the engine computer', 'The ignition has to be on. It tries again every few seconds.'] : [`${s.rate} answers a second`, `${OLD_ONLY} So do fault codes.`]
    : !c.linked ? ['The OBD board isn\'t connected', 'Flash XIAO-C6-Apex-OBD onto the OBD board and plug it into the car. It finds the GPS board by itself; that one needs firmware 1.4 or newer.']
    : s.state === 'wait' ? ['Linked. The car is asleep', 'Switch the ignition on.'] : s.state === 'search' ? ['Looking for the engine computer', 'It takes a few seconds. The ignition has to be on.']
    : [`${c.perSec} values a second`, `${s.rate} answers a second; ${polls.length} questions bring ${e.bmw ? c.list.length : on.length} values. Fewer values come more often.`];
  return (
    <Page>
      <Card title={car.name}>
        <Text style={[T.big, { color: s.state === 'ok' && c.linked ? C.good : C.text }]}>{head}</Text>
        <Text style={[T.dim, { marginBottom: 10 }]}>{sub}</Text>
        {e.bmw && c.on && e.own.mixed ? <Text style={{ color: C.warn, marginBottom: 10 }}>{BMW_MUTE}</Text> : null}
        <Row>
          <Btn small title="Fault codes" kind="main" disabled={!c.on || e.fixedCar} onPress={() => openFaults(nav)} />
          <Btn small title={busy || e.scanning ? 'Asking the car' : 'Ask what the car has'} disabled={!c.on || busy || e.scanning || e.fixedCar || e.ownOnly} onPress={scan} />
        </Row>
        {o?.pids ? <Text style={[T.dim, { marginTop: 10 }]}>{all.filter((d) => d.tx === '0' && d.req.startsWith('01')).length} standard values found{o.vin ? `. VIN ${o.vin}` : ''}{o.gears ? `. ${o.gears.length} gears learned` : ''}</Text> : null}
        {o?.gears ? <Btn small title="Learn the gears again" style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => e.saveObd({ gears: undefined })} /> : null}
      </Card>
      <Card title="Readings a second">
        <Seg items={RATES} value={e.pollHz} onChange={(hz) => e.setPoll(hz)} />
        <Text style={[T.dim, { marginTop: 8 }]}>{!e.fixedCar ? 'The most often each quick value is asked for. Temperatures and the like always come more slowly. With many values chosen the car may not keep up.'
          : e.pageHz ? `Now ${e.pageHz.toFixed(1)} a second. This is how often the app fetches from the board; how fast the board asks the car is fixed in its old firmware.`
          : 'How often the app fetches from the board. Firmware that sends by itself ignores this.'}</Text>
      </Card>
      {e.fixedCar ? <Card title="Values">{c.list.map((d) => <Item key={d.id} title={d.label} right={`${showValue(d, c.get(d.id))} ${shown(d.unit, d.digits, db.settings.units).unit}`} />)}</Card> : null}
      <Card title="Kind of car">
        {e.fixedCar ? <Text style={[T.dim, { marginBottom: 8 }]}>Saved for later: the old firmware on this OBD board can't read these values. They start working once it has the Apex firmware.</Text> : null}
        {PROFILES.map((p) => <Item key={p.id} title={p.name} sub={p.note} mark={(o?.profile ?? '') === p.id ? C.accent : C.line} right={(o?.profile ?? '') === p.id ? 'In use' : undefined} onPress={() => e.saveObd({ profile: p.id, chans: undefined })} />)}
        {isBmw(o?.profile) && /^obd-1\.0/.test(s.fw) ? <Text style={{ color: C.warn }}>The OBD board has firmware 1.0, which can't ask a BMW's computers. Flash 1.2.</Text> : null}
        {isBmw(o?.profile) && /^obd-1\.1/.test(s.fw) ? <Text style={T.dim}>The OBD board has firmware 1.1. With 1.2 it asks several of the car's computers at the same time, so values come more often.</Text> : null}
      </Card>
      {e.fixedCar ? null : <>
      {groups.map((g) => <Card key={g} title={g}>{all.filter((d) => d.group === g).map((d) => { const use = ids.includes(d.id), dead = use && !e.fixedCar && c.dead.has(`${d.tx}/${d.req}`); return <Toggle key={d.id} label={d.label} sub={!use ? undefined : e.ownOnly && d.tx === '0' && !hasTwin(o?.profile, d.id) ? 'Not available together with BMW\'s own values' : dead ? 'The car doesn\'t answer this' : c.on && Number.isFinite(c.get(d.id)) ? `${showValue(d, c.get(d.id))} ${shown(d.unit, d.digits, db.settings.units).unit}` : undefined} value={use} onChange={() => flip(d)} />; })}</Card>)}
      <Row style={{ marginBottom: 12 }}>
        <Btn small title="The usual ones" onPress={() => e.saveObd({ chans: undefined })} />
        <Btn small title="All" onPress={() => set(all.map((d) => d.id))} />
      </Row>
      <Card title="Your own values" right={<Btn small title="Add" onPress={() => nav.push('New value', <CustomScreen />)} />}>
        {(o?.custom ?? []).map((x) => <Item key={x.id} title={x.label} sub={`${x.tx === '0' ? 'Engine' : x.tx} ${x.req}`} right="›" onPress={() => nav.push('Value', <CustomScreen c={x} />)} />)}
        <Text style={T.dim}>For anything your car knows that isn't listed, if you have the request and the formula, for example from a forum or a decode of the maker's tester.</Text>
      </Card>
      </>}
    </Page>
  );
}

function CustomScreen({ c }: { c?: Custom }) {
  const nav = useNav(), e = engine, old = db.car.obd?.custom ?? [];
  const [x, setX] = useState<Custom>(c ?? { id: 'x' + newId(), label: '', unit: '', tx: '0', rx: '0', req: '', at: 0, bytes: 1, signed: false, little: false, scale: 1, offset: 0, rate: 'mid' }), [k, setK] = useState(String(x.scale)), [f, setF] = useState(String(x.offset)), [at, setAt] = useState(String(x.at)), [raw, setRaw] = useState('');
  const put = (p: Partial<Custom>) => setX({ ...x, ...p }), n = (s: string) => Number(s.replace(',', '.')), hex = (s: string) => s.replace(/\s|0x/g, '').toUpperCase();
  const full: Custom = { ...x, scale: n(k), offset: n(f), at: n(at) }, why = customProblem(full);
  const save = () => { if (why) return say('Not saved', why); const list = [...old.filter((q) => q.id !== x.id), full], ch = db.car.obd?.chans; e.saveObd({ custom: list, ...(ch && !ch.includes(x.id) ? { chans: [...ch, x.id] } : {}) }); nav.pop(); };
  const test = async () => { if (why) return say('Not sent', why); const b = await e.ask(full.tx, full.rx, full.req); setRaw(!b ? 'No answer' : b[0] === 0x7f ? `Refused: ${b.map((q) => q.toString(16).padStart(2, '0')).join(' ')}` : b.slice(full.req.length / 2).map((q, i) => `${i}:${q.toString(16).padStart(2, '0').toUpperCase()}`).join('  ')); };
  return (
    <Page>
      <Card title="What to ask">
        <Field label="Name" value={x.label} onChange={(label) => put({ label })} placeholder="Gearbox oil" />
        <Field label="Request (hex)" value={x.req} onChange={(r) => put({ req: hex(r) })} placeholder="221940" />
        <Row style={{ alignItems: 'flex-start' }}><View style={{ flex: 1 }}><Field label="Send to (0 = engine)" value={x.tx} onChange={(r) => put({ tx: hex(r), ...(hex(r) === '0' ? { rx: '0' } : {}) })} placeholder="7E1" /></View><View style={{ flex: 1 }}><Field label="Answers from" value={x.rx} onChange={(r) => put({ rx: hex(r) })} placeholder="7E9" /></View></Row>
        <Btn small title="Try it" disabled={!e.car.on || e.fixedCar} style={{ alignSelf: 'flex-start' }} onPress={test} />
        {raw ? <Text style={[num, { fontSize: 13, marginTop: 8 }]}>{raw}</Text> : <Text style={[T.dim, { marginTop: 8 }]}>Shows the bytes that come back, numbered from 0. Only requests that read are possible.</Text>}
      </Card>
      <Card title="What the answer means">
        <Row style={{ alignItems: 'flex-start' }}><View style={{ flex: 1 }}><Field label="First byte" value={at} onChange={setAt} numeric /></View><View style={{ flex: 1 }}><Text style={T.dim}>Bytes</Text><Seg items={[[1, '1'], [2, '2'], [4, '4']]} value={x.bytes} onChange={(bytes) => put({ bytes: bytes as 1 | 2 | 4 })} /></View></Row>
        <Toggle label="Can be negative" value={x.signed} onChange={(signed) => put({ signed })} /><Toggle label="Low byte first" value={x.little} onChange={(little) => put({ little })} />
        <View style={{ height: 10 }} />
        <Row style={{ alignItems: 'flex-start' }}><View style={{ flex: 1 }}><Field label="Times" value={k} onChange={setK} numeric /></View><View style={{ flex: 1 }}><Field label="Plus" value={f} onChange={setF} numeric /></View><View style={{ flex: 1 }}><Field label="Unit" value={x.unit} onChange={(unit) => put({ unit })} placeholder="°C" /></View></Row>
        <Row style={{ marginBottom: 12 }}><Text style={T.dim}>How often</Text><Seg items={[['fast', 'Always'], ['mid', '4 a second'], ['slow', 'Every 2 s']]} value={x.rate} onChange={(rate) => put({ rate })} /></Row>
        <Row><Btn title="Save" kind="main" onPress={save} />{c ? <Btn title="Delete" kind="bad" onPress={() => confirm('Delete this value?', 'Recordings keep what they have.', 'Delete', () => { e.saveObd({ custom: old.filter((q) => q.id !== c.id) }); nav.pop(); })} /> : null}</Row>
      </Card>
    </Page>
  );
}

export function FaultsScreen() {
  useDb();
  const e = engine, [r, setR] = useState<Awaited<ReturnType<typeof e.faults>> | null>(null), [busy, setBusy] = useState(true);
  const go = async () => { setBusy(true); setR(await e.faults()); setBusy(false); };
  useEffect(() => { void go(); }, []);
  const n = r ? new Set([...(r.stored ?? []), ...(r.pending ?? []), ...(r.permanent ?? [])]).size : 0;
  const part = (t: string, sub: string, list: string[] | null | undefined) => <Card title={t}><Text style={[T.dim, { marginBottom: 4 }]}>{sub}</Text>{list === null ? <Text style={T.dim}>The car didn't answer this.</Text> : !list?.length ? <Text style={[T.body, { color: C.good }]}>None</Text> : list.map((c) => <Item key={c} title={c} sub={dtcText(c)} />)}</Card>;
  return (
    <Page>
      <Card><Row><Stat label="Engine fault codes" value={busy ? '...' : r?.stored ? String(n) : '--'} color={n ? C.warn : C.good} /><Btn small title={busy ? 'Asking' : 'Read again'} disabled={busy} onPress={go} />{n ? <Btn small title="Share" onPress={() => attempt('Could not share', () => shareText('fault_codes.txt', [db.car.name, new Date().toLocaleString(), ...(['stored', 'pending', 'permanent'] as const).flatMap((k) => (r?.[k] ?? []).map((c) => `${k}: ${c} ${dtcText(c)}`))].join('\n'), 'text/plain'))} /> : null}</Row></Card>
      {busy && !r ? <Empty text="Asking the car" /> : <>{part('Confirmed', 'These switch the engine light on.', r?.stored)}{part('Pending', 'Seen once; they go away if it doesn\'t happen again.', r?.pending)}{part('Permanent', 'Stay until the car has checked the repair itself.', r?.permanent)}</>}
      <Text style={T.dim}>This app only reads. It can't clear codes, on purpose: clearing also wipes the readiness tests that an emissions check needs.</Text>
    </Page>
  );
}
