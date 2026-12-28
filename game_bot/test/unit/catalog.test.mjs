// Every game is complete: its name, one-line description and rules in the four languages, an icon, its own
// letter for links, a cover and the picture for inline mode, and a place in the home screen's filters.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ART, COVER } from '../../app/art.js';
import { BEST_GAMES, CATEGORIES, GAMES, GAME_SEATS, INLINE_PAGE, PAYLOAD_LETTER, ROOM_GAMES } from '../../tgcloud/lib/config.js';
import { GAME_ICONS, LANGS, t } from '../../tgcloud/lib/i18n/index.js';

test('every game has its texts, pictures, letter and filters', () => {
  assert.equal(new Set(GAMES).size, GAMES.length);
  assert.deepEqual(GAMES.slice().sort(), ROOM_GAMES.concat(['codeword'], BEST_GAMES).sort());
  assert.equal(new Set(GAMES.map((g) => PAYLOAD_LETTER[g])).size, GAMES.length, 'a letter of its own');
  for (const g of GAMES) {
    for (const l of LANGS) {
      const keys = [`game_${g}`, `desc_${g}`].concat(ROOM_GAMES.includes(g) ? [`help_${g}`] : BEST_GAMES.slice(1).includes(g) ? [`how_${g}`, `over_${g}`] : []);
      for (const k of keys) assert.notEqual(t(l, k), k, `${l}: ${k}`);
    }
    assert.ok(GAME_ICONS[g] && COVER[g] && ART[g], g);
    assert.ok(fs.existsSync(new URL(`../../public/thumbs/${g}.png`, import.meta.url)), `${g}: npm run thumbs`);
    if (ROOM_GAMES.includes(g)) assert.ok(GAME_SEATS[g][0] >= 1 && GAME_SEATS[g][1] <= 10, g);
    assert.ok(Object.keys(CATEGORIES).some((c) => c !== 'new' && CATEGORIES[c].includes(g)), `${g} is in no filter`);
  }
  for (const c of Object.keys(CATEGORIES)) for (const g of CATEGORIES[c]) assert.ok(GAMES.includes(g), `${c}: ${g}`);
  for (const g of ['ttt', 'bg', 'codeword', 'chess']) assert.ok(GAMES.indexOf(g) < INLINE_PAGE, `${g} is on the first inline page`);
});

test('the pictures\' gradient ids don\'t meet: many covers are on one page', () => {
  const seen = {};
  for (const g of GAMES) for (const [, id] of COVER[g].matchAll(/ id="([^"]+)"/g)) { assert.ok(!seen[id], `${id}: ${seen[id]} and ${g}`); seen[id] = g; }
});
