// A stand-in for the OBD board (XIAO-C6-Apex-OBD) with a make-believe car, for testing the real GPS board's relay.
// The PC has to be on the network "Apex":   node --no-warnings tools/fake-obd.mjs [host]
import { createSocket } from 'node:dgram';
import { SimObd } from '../src/core/simcar.ts';

const host = process.argv[2] ?? '192.168.77.1', port = 4210, obd = new SimObd(), s = createSocket('udp4');
s.on('message', (m, from) => { if (from.address === host) obd.command(m.toString()); });
s.bind(port, () => console.log(`Fake OBD board, talking to ${host}:${port}`));
const t0 = Date.now(), drive = (t) => { const x = t % 30; return x < 5 ? [0, 0] : x < 17 ? [(x - 5) * 3.5, 3.5] : x < 22 ? [42, 0] : [Math.max(0, 42 - (x - 22) * 6), x < 29 ? -6 : 0]; };
setInterval(() => {
  const t = (Date.now() - t0) / 1000, [v, a] = drive(t);
  for (const l of obd.tick(t, v, a, (at) => Math.max(0, Math.round((t - at) * 1e6)))) s.send(l + '\n', port, host);
}, 15);
