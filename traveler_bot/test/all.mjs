// npm test: every suite in its own process, side by side (each has its own database and mock Telegram).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const NODE = ['--no-warnings', '--import', './test/core/sdk/register.mjs'];
const SUITES = {
  unit: ['--test', '--test-reporter=spec', 'test/unit.test.mjs', 'test/traveler.test.mjs'],
  'private chat and core': ['test/e2e.mjs'],
  visits: ['test/visit.mjs'],
  'story, Gemini, clock': ['test/story.mjs'],
  '1000 trips with failures': ['test/sim.mjs'],
};
const run = ([name, args]) => new Promise((done) => {
  const p = spawn(process.execPath, [...NODE, ...args], { cwd: fileURLToPath(new URL('..', import.meta.url)) });
  let out = '';
  p.stdout.on('data', (x) => { out += x; });
  p.stderr.on('data', (x) => { out += x; });
  p.on('close', (code) => {
    console.log(`\n== ${name}: ${code === 0 ? 'passed' : `FAILED (${code})`}\n${out.trim()}`);
    done(code === 0);
  });
});
const results = await Promise.all(Object.entries(SUITES).map(run));
process.exit(results.every(Boolean) ? 0 : 1);
