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

test('more seasons by the Persian calendar: Mehregan, Sadeh (the Little Chelleh), Sepandarmazgan, Teacher\'s Day', () => {
  const codes = (now, tz = 0) => gifts.occasions({ bday: '' }, now, tz).map((o) => o.code);
  /* 16 Mehr 1405 = 8 October 2026 · 10 Bahman 1405 = 30 January 2027 · 29 Bahman 1405 = 18 February 2027 · 12 Ordibehesht 1406 = 2 May 2027 */
  assert.deepEqual(codes(at(2026, 10, 8)), ['mehregan']);
  assert.deepEqual(codes(at(2026, 10, 12)), []);
  assert.deepEqual(codes(at(2027, 1, 30)), ['sadeh']);
  assert.deepEqual(codes(at(2027, 2, 18)), ['sepand']);
  assert.deepEqual(codes(at(2027, 2, 21)), []);
  assert.deepEqual(codes(at(2027, 5, 2)), ['teacher']);
  assert.deepEqual(codes(at(2027, 5, 5)), []);
  for (const o of gifts.OCCASIONS) for (const [code] of o.items) assert.ok(gifts.known(code), code);
});

test('the gift of the week: the same from Monday to Sunday (UTC), the next one a week later, all twelve in turn', () => {
  const mon = at(2026, 12, 21, 0);
  const [a] = gifts.weekly(mon);
  assert.equal(gifts.weekly(mon + 6 * 86400 + 86399)[0], a, 'Sunday night is the same week');
  assert.equal(gifts.weekly(mon - 1)[0] === a, false, 'Sunday before is the week before');
  const seen = new Set();
  for (let w = 0; w < gifts.WEEKLY.length; w += 1) seen.add(gifts.weekly(mon + w * 7 * 86400)[0]);
  assert.equal(seen.size, gifts.WEEKLY.length);
  for (const [code] of gifts.WEEKLY) assert.ok(gifts.known(code), code);
});

test('levels by gifts given; a streak counts while the last gift was today or yesterday (the giver\'s own day)', () => {
  assert.deepEqual([0, 1, 4, 5, 14, 15, 39, 40, 99, 100, 500].map((n) => gifts.levelOf(n).i), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  assert.deepEqual(gifts.levelOf(0).next, { i: 1, at: 1, emoji: '🌱' });
  assert.equal(gifts.levelOf(100).next, null);
  assert.equal(gifts.levelOf(7).emoji, '🌿');
  const now = at(2026, 12, 24, 10);
  const day = Math.floor(now / 86400);
  assert.equal(gifts.streakNow({ streak: 4, day }, now), 4);
  assert.equal(gifts.streakNow({ streak: 4, day: day - 1 }, now), 4);
  assert.equal(gifts.streakNow({ streak: 4, day: day - 2 }, now), 0);
  assert.equal(gifts.streakNow(null, now), 0);
  /* 22:00 UTC is already tomorrow in Tehran (+210 minutes) */
  assert.equal(gifts.streakNow({ streak: 2, day }, at(2026, 12, 24, 22), 210), 2);
  assert.equal(gifts.streakNow({ streak: 2, day: day - 1 }, at(2026, 12, 24, 22), 210), 0);
});

test('the owner\'s own gift as typed: an emoji, a name, a meaning after a dash; links and very long ones refused', () => {
  assert.deepEqual(gifts.parseCustom('🪔 Lamp — a light on the way'), { e: '🪔', n: 'Lamp', m: 'a light on the way' });
  assert.deepEqual(gifts.parseCustom('🪔چراغ: نوری برای راه'), { e: '🪔', n: 'چراغ', m: 'نوری برای راه' });
  assert.deepEqual(gifts.parseCustom('❤️‍🔥 Passion\nwarm heart'), { e: '❤️‍🔥', n: 'Passion', m: 'warm heart' });
  assert.deepEqual(gifts.parseCustom('👍🏽 Nice'), { e: '👍🏽', n: 'Nice', m: '' });
  assert.deepEqual(gifts.parseCustom('Lamp — light'), { error: 'format' });
  assert.deepEqual(gifts.parseCustom('🪔'), { error: 'format' });
  assert.deepEqual(gifts.parseCustom('🪔 Lamp — see t.me/x'), { error: 'link' });
  assert.deepEqual(gifts.parseCustom(`🪔 ${'x'.repeat(25)}`), { error: 'long' });
  assert.deepEqual(gifts.parseCustom(`🪔 Lamp — ${'x'.repeat(101)}`), { error: 'long' });
});

test('a month for the jar: its key and its bounds in the owner\'s own clock, and the month before across a new year', () => {
  const now = at(2027, 1, 1, 1);
  const m0 = gifts.monthOf(now, 0, 0);
  assert.equal(m0.key, '2027-01');
  assert.equal(m0.start, at(2027, 1, 1, 0));
  assert.equal(m0.end, at(2027, 2, 1, 0));
  const m1 = gifts.monthOf(now, 0, 1);
  assert.deepEqual([m1.key, m1.y, m1.m, m1.start, m1.end], ['2026-12', 2026, 12, at(2026, 12, 1, 0), at(2027, 1, 1, 0)]);
  /* 21:00 UTC on 31 December is already January in Tehran */
  const t = gifts.monthOf(at(2026, 12, 31, 21), 210, 0);
  assert.equal(t.key, '2027-01');
  assert.equal(t.start, at(2027, 1, 1, 0) - 210 * 60);
});

test('a month for the jar in the Persian calendar: Dey 1405 from 22 December to 21 January (Tehran time), the month before is Azar', () => {
  const now = at(2026, 12, 24, 10);
  const tehran = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 1000) - 210 * 60;
  const dey = gifts.monthOf(now, 210, 0, 'j');
  assert.deepEqual([dey.key, dey.y, dey.m, dey.cal], ['j1405-10', 1405, 10, 'j']);
  assert.equal(dey.start, tehran(2026, 12, 22));
  assert.equal(dey.end, tehran(2027, 1, 21));
  const azar = gifts.monthOf(now, 210, 1, 'j');
  assert.deepEqual([azar.key, azar.start, azar.end], ['j1405-09', tehran(2026, 11, 22), tehran(2026, 12, 22)]);
  /* across the Persian new year: Esfand 1404 has 29 days, Farvardin 1405 begins on 21 March 2026 */
  const esf = gifts.monthOf(at(2026, 3, 25, 12), 210, 1, 'j');
  assert.deepEqual([esf.key, esf.start, esf.end], ['j1404-12', tehran(2026, 2, 20), tehran(2026, 3, 21)]);
  /* the first moment of a month belongs to it; the last second before it to the month before */
  assert.equal(gifts.monthOf(dey.start, 210, 0, 'j').key, 'j1405-10');
  assert.equal(gifts.monthOf(dey.start - 1, 210, 0, 'j').key, 'j1405-09');
  assert.equal(gifts.monthOf(now, 0, 0).cal, 'g');
});
