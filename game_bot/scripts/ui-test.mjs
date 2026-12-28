// Runs test/ui.mjs in four parts side by side, each in its own process with its own browser and database.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PARTS = Number(process.env.PARTS || 4);
const codes = await Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise((done) => {
  const p = spawn(process.execPath, ['--no-warnings', '--import', './server/sdk/register.mjs', 'test/ui.mjs'], { cwd: ROOT, env: { ...process.env, SHARD: `${i + 1}/${PARTS}` } });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('close', (code) => { console.log(out.trimEnd()); done(code); });
})));
console.log(codes.some(Boolean) ? 'some parts failed' : 'every part passed');
process.exit(codes.some(Boolean) ? 1 : 0);
