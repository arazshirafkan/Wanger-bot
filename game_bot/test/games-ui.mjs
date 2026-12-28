// Every newer game on its real board: a person against bots, in headless Chromium. The person's first moves
// are made by tapping (PLAY, per game); the rest are made for them by the game's own bot through the real
// `move` endpoint while the page shows them. Checks: the board renders in every phase, nothing sticks out of
// the screen, no page error, the result with everyone's points, and the rules sheet. Screenshots go to
// test/output/games/. Run: npm run test:games (builds first; several games at a time, scripts/games-test.mjs), or
// GAME=hearts,gin for some of them. One process plays one game at a time: they share a clock.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRoomFor, PLAY } from './games-play.mjs';
import { browser, clock, E, errors, onTop, open, OUT, outcome, pageErrors, scenario, server, users, wait } from './ui-kit.mjs';
import { PAYLOAD_LETTER } from '../tgcloud/lib/config.js';
import { loadRoom, MODS, seatOf } from '../tgcloud/lib/rooms.js';

const DIR = path.join(OUT, 'games');
fs.mkdirSync(DIR, { recursive: true });
const OLD = ['ttt', 'bg', 'hokm', 'ludo', 'chess', 'reversi', 'dots', 'rps', 'haft', 'checkers', 'domino', 'sea', 'four', 'mancala', 'yacht', 'mines'];
const only = process.env.GAME ? process.env.GAME.split(',') : null;
const games = Object.keys(MODS).filter((g) => (only ? only.includes(g) : !OLD.includes(g)));
const MOVES = Number(process.env.MOVES || 14);

/* Nothing may stick out of the screen sideways. */
const overflow = (p) => p.evaluate(() => {
  const w = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth <= w + 1) return '';
  const out = [...document.querySelectorAll('.room *')].filter((e) => e.getBoundingClientRect().right > w + 1 || e.getBoundingClientRect().left < -1);
  return `page ${document.documentElement.scrollWidth} > ${w}: ${out.slice(0, 3).map((e) => `${e.tagName}.${e.className}`).join(', ')}`;
});

async function one(game, i) {
  const user = i % 2 ? users.ali : users.sam;
  const id = createRoomFor(game);
  const p = await open(user, { start: `${PAYLOAD_LETTER[game]}_${id}`, scheme: i % 2 ? 'dark' : 'light' });
  const shot = (name, full) => p.screenshot({ path: path.join(DIR, `${game}-${name}.png`), fullPage: !!full });
  const api = (name, input) => E[name](input, { initData: { user, auth_date: 1700000000 } });
  await p.waitForSelector('.lobby', { timeout: 6000 });
  await p.click('.help-btn');
  await p.waitForSelector('.help-text');
  assert.ok((await p.locator('.help-text').textContent()).length > 60, 'the rules are explained');
  await p.click('.sheet .btn.primary');
  clock.offset += 90; /* the wait before bots may fill the seats */
  await api('roomAction', { room: id, action: 'bots' });
  await p.waitForSelector(`.room-${game}`, { timeout: 8000 });
  await wait(1200);
  await shot('1-start');
  const mod = MODS[game];
  const seat = seatOf(await loadRoom(id), user.id);
  const due = (r) => r.status === 'playing' && (mod.waiting ? mod.waiting(r.state) : [mod.turn(r.state)]).includes(seat);
  const tapped = [];
  let shots = 0;
  /* by hand: the test's own taps, until every step of PLAY[game] has been made */
  if (PLAY[game]) {
    await PLAY[game]({ p, room: () => loadRoom(id), seat, due, mod, shot, tapped, api, id, later: (sec) => { clock.offset += sec; } });
    assert.ok(tapped.length, 'moves were made by tapping');
    await shot('2-tapped');
  }
  for (let k = 0; k < MOVES; k += 1) {
    const r = await loadRoom(id);
    if (r.status !== 'playing') break;
    if (due(r)) {
      await api('move', { room: id, ver: r.ver, action: mod.auto(r.state, seat, Math.random) }).catch((e) => { if (e?.description !== 'STALE') throw e; });
    } else await api('getState', { room: id, since: -1 });
    await wait(260);
    if (k % 6 === 3 && shots < 2) { shots += 1; await shot(`3-mid${shots}`); }
    assert.equal(await overflow(p), '');
  }
  /* the rest without watching, up to the result */
  for (let k = 0; k < 6000; k += 1) {
    const r = await loadRoom(id);
    if (r.status !== 'playing') break;
    if (due(r)) await api('move', { room: id, ver: r.ver, action: mod.auto(r.state, seat, Math.random) }).catch((e) => { if (e?.description !== 'STALE') throw e; });
    else { if (mod.expire) clock.offset += 1; await api('getState', { room: id, since: -1 }); }
  }
  assert.equal((await loadRoom(id)).status, 'finished');
  await p.waitForSelector('.result-emoji', { timeout: 9000 });
  await wait(700);
  await onTop(p, '.overlay .sheet');
  await shot('4-end');
  assert.equal(await overflow(p), '');
  await p.context().close();
}

for (const [i, g] of games.entries()) await scenario(g, () => one(g, i + (process.env.GAME ? g.length : 0)));
if (errors.length) console.log('server errors:', errors.slice(0, 5));
/* a 400 is the server refusing a move that came a moment too late: the board then shows the new state */
const bad = pageErrors.filter((e) => !/status of 400/.test(e));
if (bad.length) console.log('page errors:', bad.slice(0, 8));
await browser.close();
server.close();
console.log(`\n${outcome.filter(Boolean).length}/${outcome.length} games passed`);
process.exit(outcome.every(Boolean) && !bad.length && !errors.length ? 0 : 1);
