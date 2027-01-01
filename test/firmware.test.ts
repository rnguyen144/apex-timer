import test from 'node:test'; import assert from 'node:assert/strict';
import { compare, sameVersion, updateUrl, versionOf } from '../src/core/firmware.ts';
import { newStatus, parseStatus } from '../src/core/stream.ts';
import { CarData, parseCar } from '../src/core/cardata.ts';

test('firmware: which version is newer', () => {
  assert.equal(compare('gps', 'apex-1.5.0', 'apex-1.6.0'), 'update');
  assert.equal(compare('gps', 'apex-1.10.0', 'apex-1.9.3'), 'newer');
  assert.equal(compare('obd', 'obd-1.3.0-sim', 'obd-1.3.0'), 'same');
  assert.equal(compare('obd', 'obd-1.2.0', 'obd-1.3.0'), 'usb');          // can't take it over Wi-Fi yet
  for (const x of ['', 'mapache', 'sim', 'gps-imu', 'obd-1.3.0']) assert.equal(compare('gps', x, 'apex-1.6.0'), 'unknown');
  assert.equal(versionOf('obd', 'apex-1.6.0'), null);
  assert.ok(sameVersion('gps', 'apex-1.6.0-fake', 'apex-1.6.0') && !sameVersion('gps', '', ''));
});
test('firmware: where a board takes it', () => {
  assert.equal(updateUrl('gps', 'ws://192.168.77.1:81/', ''), 'http://192.168.77.1/update');
  assert.equal(updateUrl('gps', 'ws://localhost:8123/', ''), 'http://localhost:8123/update');
  assert.equal(updateUrl('obd', 'ws://192.168.77.1:81/', '192.168.77.11'), 'http://192.168.77.11/update');
  assert.equal(updateUrl('obd', 'ws://192.168.77.1:81/', '') + updateUrl('obd', '', '0') + updateUrl('gps', 'nonsense', ''), '');
});
test('boards say who they are', () => {
  const st = newStatus(); parseStatus('# cfg fw=apex-1.6.0 gps_hz=10 gnss=gps_galileo gps=ok i2c_khz=400 searching=1 imu=none id=CE40', st);
  assert.deepEqual([st.id, st.fw, st.imu], ['CE40', 'apex-1.6.0', 'none']);
  const c = new CarData(); parseCar('# car fw=obd-1.3.0 state=wait bus=0/11 rate=0 items=2 cfg=1 err=0 ecu=0 long=24 id=8A10 ip=192.168.77.11', c.status);
  assert.deepEqual([c.status.id, c.status.ip], ['8A10', '192.168.77.11']);
  parseCar('# car fw=obd-1.1.0 state=ok bus=500/11 rate=9 cfg=1 err=0', c.status);
  assert.deepEqual([c.status.id, c.status.ip], ['', '']);
});
