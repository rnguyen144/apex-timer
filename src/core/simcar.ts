// A make-believe car with an OBD board, speaking the real board's protocol. For demo mode, the fake board and the tests.
import { bytes, sum, type Poll } from './obd.ts';

const REDLINE = 7300, TURNS = [7.55, 5.0, 3.62, 2.78, 2.23, 1.83];       // engine turns per metre in each gear
const hex = (b: number[]) => b.map((x) => (Math.max(0, Math.min(255, Math.round(x))) & 255).toString(16).toUpperCase().padStart(2, '0')).join('');
const w16 = (x: number) => { const n = Math.max(0, Math.min(65535, Math.round(x))); return [n >> 8, n & 255]; };

export class SimCar {
  gear = 0; rpm = 780; throttle = 14; private oil = 62; private cool = 71; private shiftAt = -9; private last = NaN; private push = 0;
  /** Follow the car: speed m/s, acceleration m/s2, time s. */
  step(t: number, v: number, a: number) {
    const dt = Number.isFinite(this.last) ? Math.max(0, Math.min(1, t - this.last)) : 0; this.last = t;
    const at = (g: number) => v * TURNS[g] * 60;
    if (v < 0.5) this.gear = 0;
    else if (this.gear < 5 && at(this.gear) > (a > 1.2 ? REDLINE : 3300)) { this.gear++; this.shiftAt = t; }
    else if (this.gear > 0 && at(this.gear) < (a < -1.2 ? 2900 : 1500)) this.gear--;
    const want = v < 0.5 ? 780 : Math.max(this.gear ? 900 : a > 2 ? 3400 : 1200, at(this.gear));
    this.rpm += (want - this.rpm) * Math.min(1, dt * 14);
    this.push += (a - this.push) * Math.min(1, dt * 6);              // a foot moves slower than the noise in the speed
    const p = this.push, thr = v < 1 && a < 0.3 ? 13 : Math.max(13, Math.min(100, p > 0 ? 22 + p * 28 + v * 0.7 * Math.min(1, p * 2) : 22 + p * 22));
    this.throttle += ((t - this.shiftAt < 0.15 ? 13 : thr) - this.throttle) * Math.min(1, dt * 12);
    this.oil += (104 - this.oil) * dt * 0.004; this.cool += (88 - this.cool) * dt * 0.01;
  }
  /** Answer of a request, '' = no answer. */
  answer(tx: string, req: string): string {
    const b = bytes(req);
    if (!b?.length || tx !== '0' && tx !== '7E0' && tx !== '7DF') return '';
    const load = Math.max(12, Math.min(100, (this.throttle - 10) * 1.15)), map = 28 + load * 0.72, maf = (this.rpm / 60 / 2) * 3.4 * (map / 100) * 1.15 * 0.92;
    const val: Record<number, () => number[]> = {
      0x04: () => [load * 2.55], 0x05: () => [this.cool + 40], 0x06: () => [128 + 3 * Math.sin(this.last)], 0x07: () => [130], 0x0b: () => [map], 0x0c: () => w16(this.rpm * 4), 0x0d: () => [(this.rpm / 60 / TURNS[this.gear]) * 3.6 * (this.gear || this.rpm > 1300 ? 1 : 0)],
      0x0e: () => [(14 + this.rpm / 420 - load / 12 + 64) * 2], 0x0f: () => [31 + 40], 0x10: () => w16(maf * 100), 0x11: () => [this.throttle * 2.55], 0x1f: () => w16(Math.max(0, this.last % 30000)), 0x24: () => [...w16((load > 85 ? 0.87 : 1) * 32768), 0, 0], 0x2f: () => [160],
      0x33: () => [99], 0x42: () => w16(14100), 0x44: () => w16((load > 85 ? 0.86 : 1) * 32768), 0x46: () => [24 + 40], 0x49: () => [(this.throttle - 12) * 2.6], 0x5c: () => [this.oil + 40],
    };
    const have = Object.keys(val).map(Number);
    if (b[0] === 1) {
      const out = [0x41];
      for (const p of b.slice(1)) {
        if (p % 32 === 0) { const m = [0, 0, 0, 0]; for (const h of [...have, 0x20, 0x40]) if (h > p && h <= p + 32) m[(h - p - 1) >> 3] |= 0x80 >> ((h - p - 1) & 7); if (p > 0x40) continue; out.push(p, ...m); }
        else if (val[p]) out.push(p, ...val[p]());
      }
      return out.length > 1 ? hex(out) : '';
    }
    if (req === '03') return '43020133' + '0420'; if (req === '07') return '4700'; if (req === '0A') return '4A00';
    if (req === '0902') return '490201' + [...'APEXDEM0CAR000001'].map((c) => c.charCodeAt(0).toString(16)).join('');
    return hex([0x7f, b[0], 0x11]);
  }
}

/** The OBD board itself: keeps the list, asks one question after the other, reports once a second. */
export class SimObd {
  readonly car = new SimCar();
  /** Like a BMW: the engine computer ignores standard questions that go to it alone. */
  shy = false;
  /** Like the 2016 328i GT: a standard question makes the engine computer deaf to BMW's own until the ignition has been off. */
  bmw = false; deaf = false; duo = true;
  /** Questions it takes in one, at most, and firmware 1.2: longer questions, and it says how long they took. */
  most = 99; long = 0;
  /** Nobody answers just now. */
  mute = false;
  private reply(tx: string, req: string): string {
    if (this.mute) return '';
    if (this.bmw && tx === '7DF') this.deaf = true;
    if (this.bmw && tx === '6F112' && /^22/.test(req)) {
      const own: Record<string, () => string> = { '4807': () => hex(w16(this.car.rpm * 2)), '4600': () => hex(w16(this.car.throttle * 128)), '4205': () => '324D', '58BA': () => '01F4', '4408': () => '03AC', '4300': () => 'BE', '5853': () => hex(w16(14200)), '4AB1': () => '0000' };
      const dids = req.slice(2).match(/.{4}/g) ?? [];
      if (this.deaf) return '';
      return dids.every((d) => own[d]) && (this.duo || dids.length < 2) && dids.length <= this.most ? '62' + dids.map((d) => d + own[d]()).join('') : '7F2231';
    }
    return (this.shy || this.bmw) && (tx === '0' || tx === '7E0') ? '' : this.car.answer(tx, req);
  }
  private polls: (Poll & { due: number })[] = [];
  private cfg = ''; private asks: string[] = []; private next = 0; private stat = 0; private n = 0;
  constructor(text = '0,0,010C0D11,0;0,0,01050F,2000') { this.load(text); }
  private load(text: string) { this.cfg = sum(text); this.polls = text.split(';').filter(Boolean).map((x) => { const [tx, rx, req, ms] = x.split(','); return { tx, rx, req, ms: Number(ms), due: 0 }; }); }
  /** What the app sent after "X". */
  command(c: string) {
    if (c[0] === 'P') { const i = c.indexOf(';'), text = c.slice(i + 1); if (i > 0 && sum(text) === c.slice(1, i)) this.load(text); }
    else if (c[0] === 'Q') this.asks.push(c.slice(1));
  }
  /** Lines up to time t (s); us(t) = the board clock. About 30 answers a second, like a car of 2007. */
  tick(t: number, v: number, a: number, us: (t: number) => number = (x) => Math.round(x * 1e6) % 4294967296): string[] {
    const out: string[] = [];
    this.car.step(t, v, a);
    if (t < this.next - 5 || t > this.next + 5) { this.next = t; this.stat = t; for (const p of this.polls) p.due = 0; }
    while (this.next <= t) {
      const at = this.next; this.next += 0.033;
      let tx = '', req = '';
      const q = this.asks.shift();
      if (q) [tx, , req] = q.split(',');
      else { const p = this.polls.filter((x) => x.due <= at).sort((x, y) => x.due - y.due)[0]; if (!p) continue; p.due = at + Math.max(0.001, p.ms / 1000); tx = p.tx; req = p.req; }
      this.n++;
      out.push(`O,${us(at)},${tx},${req},${this.reply(tx, req)}${this.long ? `,${200 + 5 * req.length}` : ''}`);
    }
    if (t - this.stat >= 1) { out.push(`# car fw=sim state=ok bus=500/11 rate=${Math.round(this.n / (t - this.stat))} cfg=${this.cfg} err=0${this.long ? ` long=${this.long}` : ''}`); this.stat = t; this.n = 0; }
    return out;
  }
}
