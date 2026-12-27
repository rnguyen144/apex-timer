import React, { useState } from 'react';
import { Text } from 'react-native';
import { db } from '../io/db';
import { logList, logPart, shareText } from '../io/files';
import { pcAddress } from '../core/logtext';
import { log } from '../io/log';
import { pc, PC_PORT } from '../io/pc';
import { attempt, Btn, C, Card, confirm, Field, Page, Row, T, Toggle, useTick } from '../ui/kit';
import { useDb, when } from '../ui/parts';

export const pcText = () => { const p = db.settings.pc; return !p?.base ? 'No PC chosen' : pc.state === 'live' ? `${p.name}: up to date` : pc.state === 'sending' ? `Sending to ${p.name}${Number.isFinite(pc.part) ? ` ${Math.round(pc.part * 100)}%` : ''}` : `${p.name} is not in reach`; };
const SHARE = 15e6;
export function LogScreen() {
  useTick(2); useDb();
  const st = db.settings, [host, setHost] = useState(''), [busy, setBusy] = useState(false), list = logList(), mb = list.reduce((a, f) => a + f.size, 0) / 1e6;
  const run = (what: string, f: () => Promise<unknown>) => attempt(what, async () => { setBusy(true); try { await f(); } finally { setBusy(false); if (db.settings.pc) setHost(''); } });
  const share = () => attempt('Could not share the log', async () => {
    log.flush();
    let left = SHARE; const out: string[] = [];
    for (const f of logList().reverse()) { if (left <= 0) break; const n = Math.min(f.size, left); out.unshift(`## ${f.name}\n${logPart(f.name, f.size - n, n)}`); left -= n; }
    await shareText(`apex_log_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.txt`, out.join(''), 'text/plain');
  });
  return (
    <Page>
      <Card title="Your PC">
        <Text style={{ color: st.pc && pc.state !== 'away' ? C.good : C.text, fontSize: 17, fontWeight: '700' }}>{pcText()}</Text>
        {pc.error ? <Text style={{ color: C.warn, marginTop: 4 }}>{pc.error}</Text> : null}
        <Text style={[T.dim, { marginTop: 6, marginBottom: 12, lineHeight: 19 }]}>{st.pc ? `${st.pc.key ? 'Goes by itself whenever the app is open and there is internet, some 25 MB an hour while the board sends.' : 'Goes by itself whenever the app is open in the same network.'}${pc.sentAt ? ` Last time ${when(pc.sentAt)}.` : ''} On the Apex Wi-Fi it may have to wait.` : 'Start logs.cmd in the apex-timer folder on the PC. With the phone on the same home Wi-Fi, tap Find my PC. The log, your recordings, cars and tracks are then copied there.'}</Text>
        <Row>
          <Btn title={pc.finding ? `Searching ${Math.round(pc.part * 100)}%` : 'Find my PC'} kind={st.pc ? 'plain' : 'main'} small={!!st.pc} disabled={busy} onPress={() => run('PC not found', () => pc.find())} />
          {st.pc ? <Btn small title="Send now" disabled={busy || pc.state === 'sending'} onPress={() => run('Not sent', async () => { await pc.sync(); if (pc.state === 'away') throw new Error(pc.error || 'The PC is not in reach.'); })} /> : null}
          {st.pc ? <Btn small title="Stop sending" onPress={() => { db.set({ pc: null }); void pc.sync(); }} /> : null}
        </Row>
        <Field label="Or paste its address or link, as logs.cmd shows it" value={host} onChange={setHost} placeholder="192.168.4.96:8765" />
        <Btn small style={{ alignSelf: 'flex-start' }} title="Use this address" disabled={busy || !pcAddress(host, PC_PORT)} onPress={() => run('No answer from there', () => pc.use(host))} />
      </Card>
      <Card title="Log">
        <Toggle label="Keep a log" sub="What the board sends, what the app makes of it, the map, and errors" value={st.log} onChange={(x) => { db.set({ log: x }); log.on = x; }} />
        <Toggle label="With the motion sensor" sub="Most of the size, but needed to check how it works with the GPS" value={st.logImu} onChange={(x) => { db.set({ logImu: x }); log.imu = x; }} />
        <Text style={[T.dim, { marginVertical: 8 }]}>{mb.toFixed(1)} MB on the phone. The oldest goes when it reaches 150 MB.</Text>
        {log.error ? <Text style={{ color: C.warn, marginBottom: 8 }}>{log.error}</Text> : null}
        <Row><Btn small title="Share the newest part" disabled={!list.length} onPress={share} /><Btn small title="Delete the log" onPress={() => confirm('Delete the log on this phone?', 'What is on the PC stays.', 'Delete', () => log.clear())} /></Row>
      </Card>
      <Text style={T.dim}>The log shows where you were. It goes only to the PC you choose here.</Text>
    </Page>
  );
}
