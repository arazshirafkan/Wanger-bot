// The mother bot's hub (lib/repositories/mother.js, app.mother): its gate in private messages, buttons
// and inline mode, the batched reports, and posts in other channels. The fake Telegram keeps hub posts
// in tg.hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, advance, OWNER, SEED } from '../helpers/harness.mjs';
import { HUB_CHAT } from '../../tgcloud/lib/repositories/mother.js';

const U = 700100;
const MSG = 'Back at 18:00 <maybe> & soon';

/** The hub posts so far (from index `from`), as parsed "#wg1 {json}" documents. */
const hubDocs = (h, from = 0) => h.tg.hub.slice(from).map((c) => {
  assert.ok(String(c.params.text).startsWith('#wg1 '), c.params.text);
  return JSON.parse(c.params.text.slice(5));
});
let postId = 1;
/** A post the mother bot makes in the hub channel. */
const motherPost = (h, k, d, to = 'music') => h.channelPost({ id: HUB_CHAT, title: 'Bot hub' },
  { text: `#wg1 ${JSON.stringify({ b: 'mother', k, to, t: Math.floor(Date.now() / 1000), d })}` }, { messageId: postId++ });
/** A user who has joined the force-join channels (so /start reaches the menu). */
function joined(h, uid, lang = 'fa') {
  for (const id of SEED) h.tg.setMember(id, uid, 'member');
  if (lang !== 'fa') h.db().prepare('UPDATE users SET ui_language = ? WHERE telegram_id = ?').run(lang, uid);
}

test('hello on the first served update; activity, new users and sent tracks in two-minute batches', async () => {
  const h = setup();
  await h.send(OWNER, '/start');
  const first = hubDocs(h);
  assert.deepEqual([first[0].b, first[0].to, first[0].k], ['music', 'mother', 'hello']);
  assert.ok(first.some((d) => d.k === 'hb' && d.d.v === '1.1.0'), 'a heartbeat with the client version');

  advance(121);
  let from = h.tg.hub.length;
  await h.send(U, '/start'); // a brand-new user (the join prompt is still an answer)
  await h.send(U + 1, '/start');
  assert.deepEqual(hubDocs(h, from).map((d) => d.k), ['use'], 'the first one after two minutes posts the batch');
  from = h.tg.hub.length;
  advance(1);
  await h.send(U, '/help');
  assert.deepEqual(hubDocs(h, from), [], 'within two minutes nothing more is posted');
  advance(121);
  await h.send(OWNER, '/start');
  const use = hubDocs(h, from).find((d) => d.k === 'use').d.u;
  assert.ok(use.some(([id, n, fresh]) => id === U + 1 && n === 1 && fresh === 1), JSON.stringify(use));
  assert.ok(use.some(([id, n, fresh]) => id === U && n === 1 && fresh === 0), JSON.stringify(use));
});

test('maintenance stops messages, buttons and inline mode for users, never for staff; payments are still recorded', async () => {
  const h = setup();
  joined(h, U);
  await h.send(U, '/start');
  let from = h.tg.hub.length;
  await motherPost(h, 'cfg', { v: 2, mode: 'closed', msg: MSG });
  assert.deepEqual(hubDocs(h, from).map((d) => [d.k, d.d.v]), [['ack', 2]]);

  const mark = h.mark();
  assert.equal((await h.send(U, '/start')).result, 'mother_closed');
  assert.deepEqual(h.tg.calls.slice(mark).filter((c) => c.method === 'sendMessage').map((c) => c.params.text), ['🔧 Back at 18:00 &lt;maybe&gt; &amp; soon']);
  const a = h.mark();
  await h.press(U, 'u:menu', null);
  assert.deepEqual(h.tg.answers(a).map((x) => [x.text, x.show_alert]), [[`🔧 ${MSG}`, true]]);
  const inl = await h.inline(U, 'some song');
  assert.equal(inl.result.result, 'mother_closed');
  assert.deepEqual([inl.answer.results, inl.answer.button], [[], { text: `🔧 ${MSG}`, start_parameter: 'help' }]);
  assert.notEqual((await h.send(OWNER, '/start')).result, 'mother_closed', 'the owner passes');

  const paid = { successful_payment: { currency: 'XTR', total_amount: 50, invoice_payload: 'donate:50', telegram_payment_charge_id: 'CHM', provider_payment_charge_id: '' } };
  assert.equal((await h.send(U, null, paid)).result, 'donation', 'a ⭐ payment is recorded first');

  await motherPost(h, 'cfg', { v: 3, mode: 'off' }, 'media');
  assert.equal((await h.send(U, '/start')).result, 'mother_closed', 'a post for another bot changes nothing');

  await motherPost(h, 'cfg', { v: 4, mode: 'closed' }); // no words of the team's own: ours, in each language
  await h.send(U, '/start');
  assert.equal(h.lastText(U), '🔧 ربات برای تعمیر و به‌روزرسانی موقتاً در دسترس نیست. کمی بعد دوباره سر بزنید.');
  await h.send(U + 2, '/start');
  joined(h, U + 2, 'en');
  await h.send(U + 2, '/start');
  assert.equal(h.lastText(U + 2), '🔧 The bot is down for maintenance and updates for a while. Please come back a little later.');

  from = h.tg.hub.length;
  await motherPost(h, 'cfg', { v: 5, mode: 'off' });
  assert.deepEqual(hubDocs(h, from).map((d) => [d.k, d.d.v]), [['ack', 5]]);
  assert.equal((await h.send(U, '/start')).result, 'start');
});

test('a ban stops that user (never the owner) until it is lifted; slow mode holds back quick repeats, never inline typing', async () => {
  const h = setup();
  joined(h, U);
  await h.send(U, '/start');
  const ban = '⛔ دسترسی شما به این ربات محدود شده است.';
  await motherPost(h, 'ban', { u: [U, OWNER], until: 0 });
  assert.equal((await h.send(U, '/start')).result, 'mother_ban');
  assert.equal(h.lastText(U), ban);
  assert.equal((await h.inline(U, 'x')).answer.button.text, ban);
  assert.notEqual((await h.send(OWNER, '/start')).result, 'mother_ban');
  await motherPost(h, 'unban', { u: [U, OWNER] });
  assert.equal((await h.send(U, '/start')).result, 'start');

  await motherPost(h, 'cfg', { v: 6, mode: 'slow', slow: 30 });
  advance(31);
  assert.equal((await h.send(U, '/start')).result, 'start');
  assert.equal((await h.send(U, '/start')).result, 'mother_slow');
  assert.equal(h.lastText(U), '⏳ ربات الان شلوغ است؛ لطفاً ۳۰ ثانیه دیگر دوباره امتحان کنید.');
  const typing = await h.inline(U, 'some song');
  assert.ok(!String(typing.result.result).startsWith('mother_'), 'inline queries are never slowed down (one per keystroke)');
  const before = h.q('SELECT key, value FROM mother_hub ORDER BY key');
  await h.inline(U, 'some son');
  assert.deepEqual(h.q('SELECT key, value FROM mother_hub ORDER BY key'), before, 'and nothing is written for them');
  await h.send(OWNER, '/start');
  assert.notEqual((await h.send(OWNER, '/start')).result, 'mother_slow', 'staff are never slowed down');
});

test('errors and users who blocked the bot are reported in the next batch', async () => {
  const h = setup();
  joined(h, U);
  await h.send(U, '/start');
  h.db().prepare('ALTER TABLE user_flows RENAME TO user_flows_hidden').run();
  await h.send(U, '/cancel'); // the boundary catches it (error_log, owner alert) and reports it
  h.db().prepare('ALTER TABLE user_flows_hidden RENAME TO user_flows').run();
  await h.myChatMember({ id: U + 5, type: 'private' }, U + 5, 'kicked');

  advance(121);
  const from = h.tg.hub.length;
  await h.send(OWNER, '/start');
  const docs = hubDocs(h, from);
  const err = docs.find((d) => d.k === 'err');
  assert.ok(err && err.d.e.some(([sig, text, n]) => /^message: /.test(sig) && /no such table: user_flows/.test(text) && n === 1), JSON.stringify(docs));
  assert.deepEqual(docs.find((d) => d.k === 'blk').d.u, [U + 5]);
});

test('posts from other channels, from other bots or without the prefix change nothing', async () => {
  const h = setup();
  await h.send(OWNER, '/start');
  const before = h.q('SELECT key, value FROM mother_hub ORDER BY key');
  const from = h.tg.hub.length;
  await h.channelPost({ id: -1001234567890, title: 'Other' }, { text: '#wg1 {"b":"mother","k":"cfg","to":"music","d":{"mode":"closed"}}' });
  await h.channelPost({ id: HUB_CHAT, title: 'Bot hub' }, { text: 'hello everyone' });
  await h.channelPost({ id: HUB_CHAT, title: 'Bot hub' }, { text: '#wg1 {"b":"media","k":"cfg","to":"music","d":{"mode":"closed"}}' });
  await h.channelPost({ id: HUB_CHAT, title: 'Bot hub' }, { text: '#wg1 not json' });
  assert.deepEqual(h.q('SELECT key, value FROM mother_hub ORDER BY key'), before);
  assert.deepEqual(hubDocs(h, from), []);
});
