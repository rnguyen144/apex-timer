// Raises the version number the app shows under Setup. publish.cmd runs it.
import fs from 'node:fs';
const f = new URL('../src/version.ts', import.meta.url), n = Number(/VERSION = (\d+)/.exec(fs.readFileSync(f, 'utf8'))[1]) + 1;
const at = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');
fs.writeFileSync(f, `// Written by tools/bump.mjs at every publish: don't edit by hand.\nexport const VERSION = ${n}, BUILT = '${at}';\n`);
console.log(`Version ${n}, ${at}`);
