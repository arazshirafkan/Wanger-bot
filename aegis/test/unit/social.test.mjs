// Phase 8 rules, without Telegram: levels and automatic badges, what counts as a «thanks», a
// channel's health score, raffle draws, and the words that work as commands (only as the whole
// message, so ordinary chat is never taken for a command).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { stubFetch } from '../sdk/fetch.mjs';
import { AUTO_CODES, earned, healthScore, isThanks, levelOf, pointsFor } from '../../tgcloud/lib/core/levels.js';
import { contests as contestsEngine } from '../../tgcloud/lib/engines/social.js';
import { parseCommand as socCommand, qa as qaUi } from '../../tgcloud/lib/ui/social.js';

const { draw } = contestsEngine;
const qaCommand = qaUi.parseCommand;
const DAY = 86400;

test('levels: 10, 30, 60, 100 … points; level 0 below 10', () => {
  assert.deepEqual([1, 2, 3, 4, 10].map(pointsFor), [10, 30, 60, 100, 550]);
  assert.equal(levelOf(0), 0);
  assert.equal(levelOf(9), 0);
  assert.equal(levelOf(10), 1);
  assert.equal(levelOf(29), 1);
  assert.equal(levelOf(30), 2);
  assert.equal(levelOf(550), 10);
  assert.equal(levelOf('100'), 4, 'database values may be strings');
  assert.equal(levelOf(1e12), 100, 'capped');
});

test('automatic badges come from the member\'s numbers', () => {
  const now = 1767225600;
  assert.deepEqual(earned({ messages: 0, thanks_got: 0, streak: 0, points: 0, first_at: 0 }, now), []);
  assert.deepEqual(earned({ messages: 1, thanks_got: 0, streak: 1, points: 1, first_at: now }, now), ['first']);
  const all = earned({ messages: 10000, thanks_got: 100, streak: 30, points: 550, first_at: now - 366 * DAY }, now);
  assert.deepEqual(all, AUTO_CODES);
  assert.ok(!earned({ messages: 5, thanks_got: 0, streak: 0, points: 0, first_at: now - 364 * DAY }, now).includes('veteran'));
});

test('a «thanks» is a short message that only thanks, in any of our languages', () => {
  for (const s of ['thanks', 'Thank you!', 'ممنون', 'مرسی!!', 'سپاس', 'спасибо', '谢谢', 'merci beaucoup', '+1', '👍', '🙏🙏', '❤️', 'thanks 👍']) assert.ok(isThanks(s), s);
  for (const s of ['', 'thanks for nothing, you broke it', 'no thanks', 'ok', 'merci de ne pas spammer', 'a'.repeat(40)]) assert.ok(!isThanks(s), s);
  for (const s of ['شكرًا!', 'Rahmat', 'Muchas gracias!', 'Дякую', 'Terima kasih', 'Danke schön', 'Valeu', 'Teşekkürler 🙏', 'Sağ ol']) assert.ok(isThanks(s), s);
  for (const s of ['danke, aber nein', 'gracias por nada, lo rompiste', 'teşekkürler ama hayır']) assert.ok(!isThanks(s), s);
});

test('health score: four parts that add up, and grades', () => {
  const best = healthScore({ members: 1000, net7: 30, posts14: 14, reactions14: 300, comments14: 50, postDays14: 14, rightsOk: true, outside: false, crisis: false, protected: true });
  assert.equal(best.score, 100);
  assert.equal(best.grade, 'A');
  assert.deepEqual(best.parts.map((p) => p.key), ['growth', 'engagement', 'activity', 'safety']);
  assert.equal(best.parts.reduce((n, p) => n + p.max, 0), 100);
  assert.equal(best.perPost, 25);
  const quiet = healthScore({ members: 1000, net7: 0, posts14: 0, reactions14: 0, comments14: 0, postDays14: 0, rightsOk: true, outside: false, crisis: false, protected: false });
  assert.deepEqual(quiet.parts.map((p) => p.got), [15, 0, 0, 20]);
  assert.equal(quiet.grade, 'E');
  const bad = healthScore({ members: 1000, net7: -50, posts14: 7, reactions14: 70, comments14: 0, postDays14: 5, rightsOk: false, outside: true, crisis: true, protected: false });
  assert.equal(bad.parts[0].got, 0, 'shrinking by 5% a week');
  assert.equal(bad.parts[1].got, 15, '10 per post per 1000 is half');
  assert.equal(bad.parts[2].got, 10);
  assert.equal(bad.parts[3].got, 0);
  assert.equal(bad.grade, 'E');
  assert.equal(healthScore({ members: 0, posts14: 3, postDays14: 3 }).perPost, 0, 'no subscribers: no division by zero');
});

test('raffle draw: distinct winners, never more than the entries', () => {
  const seq = [0.99, 0, 0.5];
  let i = 0;
  assert.deepEqual(draw([1, 2, 3, 4], 3, () => seq[i++]), [4, 1, 3]);
  assert.deepEqual(draw([7], 3), [7]);
  assert.deepEqual(draw([], 2), []);
  const w = draw([1, 2, 3, 4, 5, 6], 6);
  assert.equal(new Set(w).size, 6);
});

test('checkable raffle draw: drand rounds by time, the fingerprint, the same winners for the same inputs, every entry once', () => {
  const { commitOf, fairDraw, newSeed, roundAt, roundBefore, roundTime } = contestsEngine;
  /* quicknet: round 1 at genesis, one every 3 s (round 34580802 was the latest at 1796545772, seen live on Dec 6) */
  assert.equal(roundAt(1692803367), 1);
  assert.equal(roundTime(34580802), 1796545770);
  assert.equal(roundAt(1796545770), 34580802);
  assert.equal(roundAt(1796545771), 34580803, 'the first round out at or after the time');
  assert.equal(roundBefore(1796545772), 34580801, 'a round surely out');
  const seed = newSeed();
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.notEqual(newSeed(), seed);
  assert.equal(commitOf(seed), createHash('sha256').update(seed).digest('hex'));
  const ids = [30, 10, 20, 10, 40];
  const one = fairDraw(ids, 2, 'ab'.repeat(32), 'cd'.repeat(32));
  assert.deepEqual(one.sorted, [10, 20, 30, 40]);
  assert.equal(one.total, 4);
  assert.equal(one.list, createHash('sha256').update('10,20,30,40').digest('hex'));
  assert.deepEqual(fairDraw([40, 30, 20, 10], 2, 'ab'.repeat(32), 'cd'.repeat(32)).picks, one.picks, 'the order of joining doesn\'t matter');
  assert.deepEqual(one.picks.map((x) => x.of), [4, 3]);
  for (const x of one.picks) {
    assert.equal(x.h, createHash('sha256').update(`${'ab'.repeat(32)}:${'cd'.repeat(32)}:${one.list}:${x.i}`).digest('hex'));
    assert.equal(x.k, parseInt(x.h.slice(0, 12), 16) % x.of);
  }
  assert.notDeepEqual(fairDraw(ids, 4, 'ab'.repeat(32), 'ef'.repeat(32)).picks.map((x) => x.id), fairDraw(ids, 4, 'ab'.repeat(32), 'cd'.repeat(32)).picks.map((x) => x.id));
  assert.deepEqual(fairDraw(ids, 9, 'ab'.repeat(32), null).picks.map((x) => x.id).sort(), [10, 20, 30, 40], 'everyone once, at most');
  assert.ok(fairDraw(ids, 1, 'ab'.repeat(32), null).picks[0].h === createHash('sha256').update(`${'ab'.repeat(32)}:-:${one.list}:0`).digest('hex'), '«-» without drand');
  assert.deepEqual(fairDraw([], 3, 'ab'.repeat(32), null).picks, []);
});

test('drand\'s number is taken only when it is the SHA-256 of the round\'s signature (real values of round 34580802)', async () => {
  const { beacon } = contestsEngine;
  const real = { round: 34580802, randomness: '22990ed289a370cbdab0f712c7e1bc6f39b8c9e203f8438ef9c121ac472896df',
    signature: 'aee198f8afe9dba57545f609e46ba5bdbe38ccfe9254b726faada9655c72810fc2c9a93092a49d66255853a312ba5616' };
  const asked = [];
  let body = real;
  stubFetch(async (url) => {
    asked.push(String(url));
    return { ok: true, status: 200, json: async () => body };
  });
  try {
    assert.equal(await beacon(34580802), real.randomness);
    assert.equal(asked[0], 'https://drand.cloudflare.com/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/34580802');
    body = { ...real, randomness: `${'0'.repeat(63)}1` };
    assert.equal(await beacon(34580802), null, 'a number that doesn\'t match the signature');
    body = real;
    assert.equal(await beacon(34580803), null, 'another round than asked');
  } finally {
    stubFetch(null);
  }
});

test('points commands: slash forms, and words only as the whole message (give/take with a number)', () => {
  assert.deepEqual(socCommand('/me'), { cmd: 'me', args: [], mention: null });
  assert.deepEqual(socCommand('/top@AegisBot'), { cmd: 'top', args: [], mention: 'aegisbot' });
  assert.deepEqual(socCommand('/give 10'), { cmd: 'give', args: ['10'], mention: null });
  assert.equal(socCommand('/warn'), null);
  assert.equal(socCommand('my points').cmd, 'me');
  assert.equal(socCommand('امتیاز من').cmd, 'me');
  assert.equal(socCommand('برترین‌ها').cmd, 'top');
  assert.equal(socCommand('LEADERBOARD').cmd, 'top');
  assert.deepEqual(socCommand('امتیاز بده ۱۰'), { cmd: 'give', args: ['10'], mention: null });
  assert.deepEqual(socCommand('take points 5'), { cmd: 'take', args: ['5'], mention: null });
  assert.equal(socCommand('my points are low today'), null, 'a sentence that starts like a command is chat');
  assert.equal(socCommand('leaderboard 5'), null, 'only give/take take a number');
  assert.equal(socCommand('give points to everyone'), null);
  assert.equal(socCommand('top'), null, 'common words alone are not commands');
});

test('question commands: /ask /anon and their words, only as the whole message', () => {
  assert.deepEqual(qaCommand('/ask'), { cmd: 'ask', mention: null });
  assert.deepEqual(qaCommand('/anon@AegisBot'), { cmd: 'anon', mention: 'aegisbot' });
  assert.equal(qaCommand('سوال ناشناس').cmd, 'anon');
  assert.equal(qaCommand('پرسش از مدیران').cmd, 'ask');
  assert.equal(qaCommand('ask the admins').cmd, 'ask');
  assert.equal(qaCommand('ask'), null);
  assert.equal(qaCommand('ask the admins why the group is quiet'), null);
});
