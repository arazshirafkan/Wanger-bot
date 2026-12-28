// Runs test/games-ui.mjs for every newer game, a few processes at a time (each has its own database and clock).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ROOM_GAMES } = await import('../tgcloud/lib/config.js');
const OLD = 16; /* the first games have their own scenarios in test/ui.mjs */
const games = process.env.GAME ? process.env.GAME.split(',') : ROOM_GAMES.slice(OLD);
const lanes = Number(process.env.LANES || 4);
let failed = 0;
const run = (game) => new Promise((done) => {
  const p = spawn(process.execPath, ['--no-warnings', '--import', './server/sdk/register.mjs', 'test/games-ui.mjs'], { cwd: ROOT, env: { ...process.env, GAME: game } });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('close', (code) => {
    if (code) failed += 1;
    console.log(out.split('\n').filter((l) => l.trim() && (code || l.startsWith('✔'))).join('\n'));
    done();
  });
});
await Promise.all(Array.from({ length: lanes }, async () => {
  while (games.length) await run(games.shift());
}));
console.log(failed ? `${failed} games failed` : 'every game passed');
process.exit(failed ? 1 : 0);
