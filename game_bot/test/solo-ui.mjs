// The solo games on their screens, in headless Chromium: moves made by tapping, going on with an unfinished
// game after a reload, and the end: the score the server gets by playing the moves again is the one that was
// shown. Screenshots go to test/output/games/. Run: npm run test:games (with the others), or GAME=hop for one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { choose, playSolo } from './solo-bots.mjs';
import { browser, clock, E, errors, open, OUT, outcome, pageErrors, scenario, server, users, wait } from './ui-kit.mjs';
import { PAYLOAD_LETTER } from '../tgcloud/lib/config.js';
import { B, H, replay, SOLO } from '../tgcloud/lib/games/solitaire.js';

const DIR = path.join(OUT, 'games');
fs.mkdirSync(DIR, { recursive: true });
const games = process.env.GAME ? process.env.GAME.split(',') : Object.keys(SOLO);
const saved = (p, game) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), `solo:${game}`);
const digits = (s) => s.replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/\D/g, '');
const score = async (p) => digits(await p.locator('.fu-head .fu-stat b').first().textContent());

/* Makes the move `m` by hand. */
const by = {
  tiles: (p, m) => (m < 0 ? p.locator('.acts .btn').nth(m === -1 ? 0 : 1).click() : p.click(`.pile [data-i="${m}"]`, { position: { x: 5, y: 5 } })),
  burst: (p, m) => p.click(`.blocks [data-i="${m}"]`),
  dungeon: (p, m) => p.click(`.dungeon [data-i="${m}"]`),
  async bubble(p, m) {
    const b = await p.locator('.bubbles').boundingBox();
    const u = b.width / 20;
    const a = (m * Math.PI) / 360;
    const at = [b.x + B.X / 1000 * u + Math.cos(a) * 7 * u, b.y + B.Y / 1000 * u - Math.sin(a) * 7 * u];
    await p.mouse.move(at[0] + 9, at[1]);
    await p.mouse.down();
    await p.mouse.move(...at, { steps: 3 });
    if (by.shown++ === 1) await p.screenshot({ path: path.join(DIR, 'bubble-1b-aim.png') });
    await p.mouse.up();
  },
  shown: 0,
};

async function one(game, i) {
  const user = i % 2 ? users.ali : users.sam;
  const p = await open(user, { start: PAYLOAD_LETTER[game], scheme: i % 2 ? 'dark' : 'light' });
  const shot = (name) => p.screenshot({ path: path.join(DIR, `${game}-${name}.png`) });
  await p.waitForSelector(`.solo-${game}`);
  await wait(700);
  await shot('1-start');
  if (game === 'hop') {
    const b = await p.locator('.hop').boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height * 0.7);
    await p.mouse.down();
    for (let k = 0; k < 24; k += 1) { await p.mouse.move(b.x + b.width * (0.5 + 0.25 * Math.sin(k / 3)), b.y + b.height * 0.7); await wait(70); }
    await shot('1b-play');
    await p.mouse.up();
  } else {
    for (let k = 0; k < 10; k += 1) {
      const { seed, moves } = await saved(p, game);
      const g = SOLO[game].start(seed);
      for (const m of moves) SOLO[game].play(g, m);
      if (g.over) break;
      const m = choose[game](g, Math.random);
      SOLO[game].play(g, m);
      await by[game](p, m);
      if (k === 4) { await wait(120); await shot('1c-move'); }
      for (let j = 0; j < 30 && (await saved(p, game)).moves.length === moves.length; j += 1) await wait(50);
      const now = (await saved(p, game)).moves;
      assert.equal(now.length, moves.length + 1, `${game}: the tap was a move (${m})`);
      if (game !== 'bubble') assert.equal(now[now.length - 1], m);
      await wait(game === 'bubble' ? 1300 : 420);
    }
    const { seed, moves } = await saved(p, game);
    assert.equal(await score(p), String(replay(game, seed, moves).score), 'the score on the screen');
  }
  await shot('2-tapped');
  /* the first try to send the score meets no connection */
  let cut = 0;
  await p.route('**/api/fusion', (route) => (/submit/.test(route.request().postData() || '') && !cut++ ? route.abort() : route.fallback()));
  /* a long game that was left: it goes on after a reload */
  const run = await saved(p, game);
  const { g, moves } = playSolo(game, run.seed, Math.random, game === 'hop' ? 2400 : 90);
  await p.evaluate(([k, s]) => localStorage.setItem(k, s), [`solo:${game}`, JSON.stringify({ ...run, moves })]);
  clock.offset += 3600;
  await p.reload();
  if (!g.over) {
    await p.waitForSelector(`.solo-${game}`);
    await wait(600);
    if (game !== 'hop') assert.equal(await score(p), String(g.score), 'the game goes on where it was');
    await shot('3-later');
    const all = playSolo(game, run.seed, Math.random, game === 'hop' ? 20000 : 1500);
    if (game === 'hop') {
      /* steered from wall to wall it soon falls */
      const b = await p.locator('.hop').boundingBox();
      await p.mouse.click(b.x + b.width / 2, b.y + b.height * 0.6);
      await wait(800);
      await shot('3b-high');
      for (let k = 0; k < 70 && !(await p.locator('.fu-final').count()); k += 1) { await p.mouse.move(b.x + b.width * (k % 2 ? 0.02 : 0.98), b.y + b.height * 0.6); await wait(450); }
    } else {
      await p.evaluate(([k, s]) => localStorage.setItem(k, s), [`solo:${game}`, JSON.stringify({ ...run, moves: all.moves })]);
      await p.reload();
    }
  }
  await p.waitForSelector('.fu-final', { timeout: 40000 });
  await p.waitForFunction(() => document.querySelectorAll('.sheet .btn').length === 2, null, { timeout: 6000 });
  assert.ok((await saved(p, game)).moves.length, 'the moves are still there');
  await p.locator('.sheet .btn').first().click();
  await p.waitForSelector('.sheet .btn.primary:only-child:not([disabled])', { timeout: 6000 });
  const end = digits(await p.locator('.fu-final b').textContent());
  const stat = (await E.profile({}, { initData: { user, auth_date: 1700000000 } })).games[game];
  assert.equal(stat.played, 1);
  assert.equal(end, String(stat.score), 'the server got the same score');
  await wait(400);
  await shot('4-end');
  await p.locator('.sheet .btn, .overlay .btn').first().click();
  await p.waitForSelector(`.solo-${game}`);
  assert.equal((await saved(p, game)).moves.length, 0, 'a new game');
  /* the browser's own note about the connection cut above, once */
  assert.equal(cut, 2);
  const note = pageErrors.findIndex((e) => /net::ERR_FAILED/.test(e));
  assert.ok(note >= 0);
  pageErrors.splice(note, 1);
  await p.context().close();
}

for (const [i, g] of games.entries()) await scenario(g, () => one(g, i + (process.env.GAME ? g.length : 0)));
if (errors.length) console.log('server errors:', errors.slice(0, 5));
if (pageErrors.length) console.log('page errors:', pageErrors.slice(0, 8));
await browser.close();
server.close();
console.log(`\n${outcome.filter(Boolean).length}/${outcome.length} games passed`);
process.exit(outcome.every(Boolean) && !pageErrors.length && !errors.length ? 0 : 1);
