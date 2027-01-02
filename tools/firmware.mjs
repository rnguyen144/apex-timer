// Builds the boards' firmware and puts it into the app, so that the app can install it. publish.cmd runs it.
// Needs XIAO-C6-Apex and XIAO-C6-Apex-OBD beside this folder, and PlatformIO.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(app, 'assets/firmware');
const BOARDS = { gps: ['XIAO-C6-Apex', /APEX_FW\s+"(apex-[\d.]+)"/], obd: ['XIAO-C6-Apex-OBD', /OBD_FW\s+"(obd-[\d.]+)"/] };
const own = path.join(os.homedir(), '.platformio/penv', process.platform === 'win32' ? 'Scripts/pio.exe' : 'bin/pio'), pio = fs.existsSync(own) ? own : 'pio';
const build = (dir) => new Promise((done, fail) => {
  let said = ''; const p = spawn(pio, ['run', '-d', dir, '-e', 'xiao_c6'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  p.stdout.on('data', (d) => { said += d; }); p.stderr.on('data', (d) => { said += d; }); p.on('error', fail);
  p.on('close', (c) => (c ? fail(new Error(`${path.basename(dir)} does not build:\n${said.slice(-2500)}`)) : done()));
});
try {
  fs.mkdirSync(out, { recursive: true });
  const list = [];
  // one at a time: both builds write to the same file in PlatformIO's packages
  for (const [kind, [name, version]] of Object.entries(BOARDS)) {
    const dir = path.join(app, '..', name);
    if (!fs.existsSync(dir)) throw new Error(`${dir} is missing: clone https://github.com/rnguyen144/${name} beside this folder`);
    await build(dir);
    const bin = fs.readFileSync(path.join(dir, '.pio/build/xiao_c6/firmware.bin')), fw = version.exec(fs.readFileSync(path.join(dir, 'src/config.h'), 'utf8'))?.[1];
    if (!fw || !bin.includes(fw)) throw new Error(`${name}: the built file is not version ${fw}`);
    fs.writeFileSync(path.join(out, `${kind}.bin`), bin);
    list.push(`  ${kind}: { fw: '${fw}', size: ${bin.length}, md5: '${createHash('md5').update(bin).digest('hex')}' },`);
  }
  fs.writeFileSync(path.join(app, 'src/core/bundled.ts'), `// Written by tools/firmware.mjs: the firmware inside this app. Don't edit by hand.\nexport const BUNDLED = {\n${list.join('\n')}\n};\n`);
  console.log(list.join('\n'));
} catch (e) { console.error(String(e?.message ?? e)); process.exit(1); }
