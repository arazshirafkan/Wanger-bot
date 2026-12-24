// Gifts to the creator, without Telegram: the owner's birthday as typed (either calendar), a note's checks,
// the seasons' gifts by date, and the helpers that cycle the owner's settings.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gifts } from '../../tgcloud/lib/engines/system.js';

const at = (y, m, d, h = 12) => Math.floor(Date.UTC(y, m - 1, d, h) / 1000);

test('the birthday: a full date in either calendar, or month/day in the owner\'s own one; impossible dates refused', () => {
  assert.equal(gifts.parseBirthday('1375/06/15', 'en'), 'j:06-15');
  assert.equal(gifts.parseBirthday('۱۳۷۵/۰۶/۱۵', 'fa'), 'j:06-15');
  assert.equal(gifts.parseBirthday('1996-09-05', 'fa'), 'g:09-05');
  assert.equal(gifts.parseBirthday('1996.9.5', 'en'), 'g:09-05');
  assert.equal(gifts.parseBirthday('06/15', 'fa'), 'j:06-15');
  assert.equal(gifts.parseBirthday('06/15', 'en'), 'g:06-15');
  assert.equal(gifts.parseBirthday('02/29', 'en'), 'g:02-29');
  for (const bad of ['', 'tomorrow', '13/01', '1375/07/31', '1996-02-30', '1996-13-01', '6']) assert.equal(gifts.parseBirthday(bad, 'en'), null, bad);
});

test('a note: trimmed, no links or @usernames, not too long, never empty', () => {
  assert.deepEqual(gifts.cleanNote('  thank you  '), { note: 'thank you' });
  assert.deepEqual(gifts.cleanNote('a\n\n\n\nb'), { note: 'a\n\nb' });
  assert.deepEqual(gifts.cleanNote('x\u202Ey'), { note: 'xy' }, 'direction overrides go');
  assert.deepEqual(gifts.cleanNote('   '), { error: 'empty' });
  for (const l of ['see https://a.example', 'www.a.example', 't.me/abc', 'hi @someone', 'tg://resolve']) assert.deepEqual(gifts.cleanNote(l), { error: 'link' }, l);
  assert.deepEqual(gifts.cleanNote('mail me at a@b'), { note: 'mail me at a@b' }, 'a short @ is not a username');
  assert.deepEqual(gifts.cleanNote('🌹'.repeat(300)), { note: '🌹'.repeat(300) }, 'counted in characters, not bytes');
  assert.deepEqual(gifts.cleanNote('🌹'.repeat(301)), { error: 'long' });
  assert.deepEqual(gifts.cleanNote('x'.repeat(91), gifts.WORDS_MAX), { error: 'long' });
  assert.equal(gifts.cleanName('Kimia'), 'Kimia');
  assert.equal(gifts.cleanName('t.me/kimia'), null);
  assert.equal(gifts.cleanName('x'.repeat(33)), null);
});

test('the seasons\' gifts: Yalda, the new year, Nowruz on their days; the birthday within a day either side, in the owner\'s calendar', () => {
  const codes = (cfg, now, tz = 0) => gifts.occasions(cfg, now, tz).map((o) => o.code);
  const cfg = { bday: '' };
  assert.deepEqual(codes(cfg, at(2026, 12, 21)), ['yalda']);
  assert.deepEqual(codes(cfg, at(2026, 12, 31)), ['newyear']);
  assert.deepEqual(codes(cfg, at(2027, 1, 2)), ['newyear']);
  assert.deepEqual(codes(cfg, at(2027, 3, 20)), ['nowruz']);
  assert.deepEqual(codes(cfg, at(2027, 4, 4)), []);
  assert.deepEqual(codes(cfg, at(2026, 10, 30)), []);
  /* 15 Shahrivar 1405 = 6 September 2026 */
  assert.deepEqual(codes({ bday: 'j:06-15' }, at(2026, 9, 6)), ['bday']);
  assert.deepEqual(codes({ bday: 'j:06-15' }, at(2026, 9, 7)), ['bday']);
  assert.deepEqual(codes({ bday: 'j:06-15' }, at(2026, 9, 9)), []);
  assert.deepEqual(codes({ bday: 'g:12-20' }, at(2026, 12, 20)), ['yalda', 'bday']);
  /* the giver's own day: late on 17 December UTC is already 18 December in Tehran */
  assert.deepEqual(codes(cfg, at(2026, 12, 17, 22), 210), ['yalda']);
  assert.deepEqual(codes(cfg, at(2026, 12, 17, 22), 0), []);
  for (const o of gifts.OCCASIONS) for (const [code] of o.items) assert.ok(gifts.known(code), code);
});

test('the owner\'s settings cycle; an unknown gift has a fallback emoji; the total counts the upgrade only when paid', () => {
  assert.deepEqual([1, 3, 5, 10].map(gifts.nextLimit), [3, 5, 10, 1]);
  assert.deepEqual(['a', 'n', '0'].map(gifts.nextNotify), ['n', '0', 'a']);
  assert.equal(gifts.emojiOf('rose'), '🌹');
  assert.equal(gifts.emojiOf('nope'), '💝');
  assert.equal(gifts.known('nope'), false);
  assert.equal(gifts.total({ stars: 15, up: 0, up_stars: 25 }), 15);
  assert.equal(gifts.total({ stars: 15, up: 1, up_stars: 25 }), 40);
  assert.deepEqual(gifts.PREMIUM, { 3: 1000, 6: 1500, 12: 2500 });
});
