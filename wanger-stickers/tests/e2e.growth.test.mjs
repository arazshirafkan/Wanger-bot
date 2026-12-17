// Phase 7 acceptance: funnel + "first sticker before joining", the quick start and starter pack,
// text → sticker, inline mode, downloads, challenges, group packs, occasion data and the AI flow —
// through the real handlers and endpoints on the SDK emulation and the strict fake Bot API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, OWNER, PUB_CHANNEL } from './helpers/harness.mjs';
import { sha, b64, webp } from './helpers/media.mjs';
import { setFetch } from './sdk/fetch.mjs';
import commit from '../tgcloud/endpoints/upload_commit.js';
import boot from '../tgcloud/endpoints/studio_boot.js';
import aiGenerate from '../tgcloud/endpoints/ai_generate.js';
import inlineHandler from '../tgcloud/handlers/inline_query.js';
import messageHandler from '../tgcloud/handlers/message.js';
import myChatMember from '../tgcloud/handlers/my_chat_member.js';
import { readZip } from '../tgcloud/lib/core/zip.js';
import { b64url } from '../tgcloud/lib/bot/growth_ui.js';

const U = 790001;
const V = 790002;
const W = 790003;
const GROUP = -1005555555555;
const ctx = (id) => ({ initData: { user: { id, first_name: `User${id}`, language_code: 'fa' } } });
const inline = (bytes, kind, format, extra) => ({ inline: b64(bytes), kind, format, size: bytes.length, sha256: sha(bytes), ...extra });
const put = (h, k, v) => h.db.prepare('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, 0, 0) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
const metric = (h, k) => (h.one('SELECT sum(value) AS v FROM stats_daily WHERE metric = ?', k) || {}).v || 0;
const refusedWith = async (p, code) => {
  try {
    await p;
  } catch (e) {
    assert.equal(e.parameters && e.parameters.code, code, `${e.parameters && e.parameters.code}: ${e.description}`);
    return e;
  }
  assert.fail(`expected ${code}`);
};

/** A sticker pack of `n` stickers owned by `id`, made through the Studio path. */
async function makePack(h, id, title, n = 2) {
  let r = await commit(inline(webp(512, 512, 3000 + id % 97), 'telegram_static', 'webp', { action: 'new', title, emojis: '😂🔥' }), ctx(id));
  for (let i = 1; i < n; i++) r = await commit(inline(webp(512, 512, 3100 + i), 'telegram_static', 'webp', { action: 'add', packId: r.packId, emojis: '🐱', quiet: true }), ctx(id));
  return r.packId;
}

test('funnel counters, the quick start, and "first sticker before joining"', async () => {
  const h = setup();
  // a brand-new user who has not joined the channels
  await h.send(U, '/start');
  await h.tap(U, 'l:set:fa');
  assert.match(h.lastText(U), /عضو/); // the gate (flag off)
  assert.equal(metric(h, 'funnel.new'), 1);
  assert.equal(metric(h, 'funnel.lang'), 1);
  assert.ok(metric(h, 'gate.blocked') >= 1);

  // the owner turns on "first sticker before joining" from the funnel screen
  await h.ready(OWNER);
  await h.send(OWNER, '/admin');
  await h.tap(OWNER, 'a:st');
  await h.tap(OWNER, 'a:fun');
  assert.match(h.lastText(OWNER), /کاربر تازه: <b>2<\/b> \(100%\)/); // the user and the owner
  await h.tap(OWNER, 'a:ffree');
  assert.equal(JSON.parse(h.one("SELECT value FROM settings WHERE key = 'gate.first_free'").value), true);

  // now the new user sees the quick start instead of the gate
  await h.send(U, '/start');
  assert.match(h.lastText(U), /اولین استیکرت در ۳۰ ثانیه/);
  const urls = h.lastButtons(U).map((b) => b.web_app && b.web_app.url).filter(Boolean);
  assert.ok(urls.some((u) => u.endsWith('?mode=sticker')));
  assert.ok(urls.some((u) => u.endsWith('?mode=text')));
  // the Studio opens without the join request, and the first sticker goes through
  const b = await boot({}, ctx(U));
  assert.equal(b.user.id, U);
  assert.equal(metric(h, 'funnel.studio'), 1);
  await commit(inline(webp(512, 512), 'telegram_static', 'webp', { action: 'send', emojis: '😀' }), ctx(U));
  assert.ok(h.one('SELECT first_made_at FROM users WHERE tg_id = ?', U).first_made_at > 0);
  assert.equal(metric(h, 'funnel.first_made'), 1);
  // … right after it, the join request (once), and from then on the gate is back
  assert.match(h.texts(U).at(-1), /اولین استیکرت ساخته شد/);
  await refusedWith(boot({}, ctx(U)), 'JOIN_REQUIRED');
  await h.send(U, '/menu');
  assert.match(h.lastText(U), /عضو/);
  // a member who has made something gets the normal menu
  h.join(U);
  await h.send(U, '/menu');
  assert.doesNotMatch(h.lastText(U), /۳۰ ثانیه/);
});

test('starter pack: the owner sets it with a sticker; new users get the button', async () => {
  const h = setup();
  const set = h.tg.addForeignSet('wanger_starter_by_wanger_motionbot', 'Starter', 3);
  await h.ready(OWNER);
  await h.send(OWNER, '/admin');
  await h.tap(OWNER, 'a:set');
  await h.tap(OWNER, 'a:starter');
  await h.send(OWNER, 'nope_not_a_pack');
  assert.match(h.lastText(OWNER), /پیدا نشد/);
  await h.tap(OWNER, 'a:starter');
  await h.sendSticker(OWNER, { ...set.stickers[0] });
  assert.equal(JSON.parse(h.one("SELECT value FROM settings WHERE key = 'start.pack'").value), 'wanger_starter_by_wanger_motionbot');
  await h.ready(U);
  assert.ok(h.lastButtons(U).some((x) => x.url === 'https://t.me/addstickers/wanger_starter_by_wanger_motionbot'));
});

test('a plain sentence offers a text sticker with the sentence in the Studio link', async () => {
  const h = setup();
  await h.ready(U);
  await h.send(U, 'سلام رفیق! ✌️');
  assert.match(h.lastText(U), /از «سلام رفیق! ✌️» استیکر بسازم/);
  const url = h.lastButtons(U).find((x) => x.web_app).web_app.url;
  assert.ok(url.includes('?mode=text&t='));
  const t = new URL(url).searchParams.get('t');
  assert.equal(Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'), 'سلام رفیق! ✌️');
  assert.equal(t, b64url('سلام رفیق! ✌️'));
  assert.equal(metric(h, 'text.offer'), 1);
  // a long text is not offered
  await h.send(U, 'x'.repeat(200));
  assert.doesNotMatch(h.lastText(U), /استیکر بسازم/);
});

test('inline mode: own stickers first, then gallery ones; the menu button appears after the first query', async () => {
  const h = setup();
  await h.ready(U);
  await h.ready(V);
  const mine = await makePack(h, U, 'Mine', 2);
  const theirs = await makePack(h, V, 'Theirs', 2);
  h.db.prepare('UPDATE packs SET gallery_at = 1 WHERE id = ?').run(theirs);
  assert.ok(!h.lastButtons(U).some((x) => x.switch_inline_query !== undefined));
  const ask = async (from, query) => {
    const iq = { id: `iq${Math.random()}`, from: { id: from, first_name: 'x', is_bot: false }, query, offset: '' };
    await inlineHandler(iq, { update: { update_id: Math.floor(Math.random() * 1e9), inline_query: iq } });
    return h.tg.callsOf('answerInlineQuery').at(-1).params;
  };
  let a = await ask(U, '');
  assert.equal(a.is_personal, true);
  assert.equal(a.results.length, 4); // 2 own + 2 from the gallery
  const ownIds = h.db.prepare('SELECT i.file_id FROM pack_items i WHERE i.pack_id = ?').all(mine).map((r) => r.file_id);
  assert.deepEqual(a.results.slice(0, 2).map((r) => r.sticker_file_id).sort(), ownIds.sort());
  a = await ask(U, '🐱');
  assert.equal(a.results.length, 2); // one of mine, one of theirs
  a = await ask(U, 'nothing-here');
  assert.equal(a.results.length, 0);
  assert.match(a.button.text, /بساز/);
  // a stranger who never started the bot still gets gallery stickers
  a = await ask(W, '');
  assert.equal(a.results.length, 2);
  assert.equal(JSON.parse(h.one("SELECT value FROM settings WHERE key = 'boot.inline_seen'").value), 1);
  await h.send(U, '/menu');
  assert.ok(h.lastButtons(U).some((x) => x.switch_inline_query === ''));
  assert.ok(metric(h, 'inline.query') >= 4);
});

test('downloads: a sent sticker as a file, a pack as a ZIP', async () => {
  const h = setup();
  await h.ready(U);
  const id = await makePack(h, U, 'Zip me', 3);
  await h.sendSticker(U, h.tg.sticker({ emoji: '🙂' }));
  await h.tap(U, 'st:file');
  const doc = h.tg.callsOf('sendDocument', U).at(-1).params;
  assert.equal(doc.document.name, 'sticker.webp');
  assert.equal(doc.disable_content_type_detection, true);
  await h.press(U, `pk:zip:${id}`);
  const z = readZip(h.tg.callsOf('sendDocument', U).at(-1).params.document.bytes);
  assert.ifError(z.error);
  assert.deepEqual(z.entries.map((e) => e.name), ['001.webp', '002.webp', '003.webp', 'emojis.txt']);
  assert.match(Buffer.from(z.entries[3].data).toString(), /001.webp\t😂/);
  // somebody else's pack
  await h.ready(V);
  assert.equal((await h.press(V, `pk:zip:${id}`)).result, 'refused:pk.err.gone');
});

test('challenge: the owner opens it, users enter gallery packs, likes rank them, winners get Pro', async () => {
  const h = setup();
  h.tg.addChannel({ id: PUB_CHANNEL, title: 'Wanger', username: 'wanger_pub' });
  put(h, 'publish.chat', { chat_id: PUB_CHANNEL, username: 'wanger_pub', title: 'Wanger' });
  await h.ready(OWNER);
  await h.send(OWNER, '/admin');
  await h.tap(OWNER, 'a:set');
  await h.tap(OWNER, 'a:chl');
  await h.tap(OWNER, 'a:chlnew');
  await h.send(OWNER, 'پک نوروزی\n۷');
  const c = h.one("SELECT * FROM challenges WHERE status = 'open'");
  assert.equal(c.title, 'پک نوروزی');
  assert.equal(c.ends_at - c.created_at, 7 * 86400);
  await h.tap(OWNER, `a:chlpost:${c.id}`);
  assert.match(h.texts(PUB_CHANNEL).at(-1), /چالش استیکر: پک نوروزی/);

  await h.ready(U);
  await h.ready(V);
  assert.ok(h.lastButtons(V).some((x) => x.callback_data === 'ch:view'));
  const pu = await makePack(h, U, 'Nowruz U', 2);
  const pv = await makePack(h, V, 'Nowruz V', 2);
  // not in the gallery yet → can't enter
  await h.press(U, 'ch:pick');
  assert.match(h.lastText(U), /هنوز پکی در گالری نداری/);
  h.db.prepare('UPDATE packs SET gallery_at = 1 WHERE id IN (?, ?)').run(pu, pv);
  await h.press(U, `ch:join:${pu}`);
  await h.press(V, `ch:join:${pv}`);
  assert.equal((await h.press(V, `ch:join:${pu}`)).result, 'refused:ch.err.not_gallery'); // not V's pack
  await h.ready(W);
  h.db.prepare('UPDATE packs SET likes = 5 WHERE id = ?').run(pv);
  h.db.prepare('UPDATE packs SET likes = 2 WHERE id = ?').run(pu);
  await h.press(W, 'ch:view');
  assert.match(h.lastText(W), /1\. .*Nowruz V.*5[\s\S]*2\. .*Nowruz U/);
  // the owner ends it: both winners get 7 days of Pro and a message
  await h.tap(OWNER, 'a:chl');
  await h.tap(OWNER, `a:chlend:${c.id}`);
  assert.equal(h.one('SELECT status FROM challenges WHERE id = ?', c.id).status, 'closed');
  for (const id of [U, V]) assert.equal(h.one('SELECT plan FROM users WHERE tg_id = ?', id).plan, 'pro');
  assert.match(h.texts(V).at(-1), /نفر ۱ شدی/);
  await h.tap(OWNER, `a:chlres:${c.id}`);
  assert.match(h.texts(PUB_CHANNEL).at(-1), /🥇[\s\S]*Nowruz V/);
  assert.equal(JSON.parse(h.one("SELECT value FROM settings WHERE key = 'challenge.open_id'").value), 0);
  // closed → no more entries; non-owners can't run challenges
  assert.equal((await h.press(U, `ch:join:${pu}`)).result, 'refused:ch.err.closed');
  const before = h.tg.calls.length;
  await h.press(U, 'a:chlnew');
  assert.deepEqual(h.tg.calls.slice(before).map((x) => x.method), ['answerCallbackQuery']);
});

test('group pack: created by an admin, stickers added by members, photos through the Studio', async () => {
  const h = setup();
  const g = h.tg.addChannel({ id: GROUP, title: 'Friends', type: 'supergroup' });
  let mid = 1;
  const groupMsg = async (from, text, reply = null) => {
    const message = { message_id: mid++, date: 0, chat: { id: GROUP, type: 'supergroup', title: 'Friends' }, from: { id: from, first_name: `User${from}`, is_bot: false }, text, ...(reply ? { reply_to_message: reply } : {}) };
    return messageHandler(message, { update: { update_id: Math.floor(Math.random() * 1e9), message } });
  };
  // the bot is added → one hello
  const upd = { chat: { id: GROUP, type: 'supergroup', title: 'Friends' }, from: { id: U, is_bot: false }, old_chat_member: { status: 'left' }, new_chat_member: { status: 'member', user: { id: 1 } } };
  await myChatMember(upd, { update: { update_id: 77, my_chat_member: upd } });
  assert.match(h.texts(GROUP).at(-1), /grouppack/);

  await h.ready(U);
  h.tg.setMember(GROUP, U, 'administrator');
  h.tg.setMember(GROUP, V, 'member');
  const s1 = h.tg.sticker({ emoji: '🎉' });
  // a member who never started the bot is sent to it
  await groupMsg(V, '/add', { message_id: 900, sticker: s1 });
  assert.match(h.texts(GROUP).at(-1), /اول ربات را/);
  // only admins create the pack, and only on a sticker
  await h.ready(V);
  await groupMsg(V, '/grouppack', { message_id: 901, sticker: s1 });
  assert.match(h.texts(GROUP).at(-1), /فقط ادمین/);
  await groupMsg(U, '/grouppack پک بچه‌ها');
  assert.match(h.texts(GROUP).at(-1), /ریپلای/);
  await groupMsg(U, '/grouppack پک بچه‌ها', { message_id: 902, sticker: s1 });
  const gp = h.one('SELECT * FROM group_packs WHERE chat_id = ?', GROUP);
  assert.ok(gp);
  const pack = h.one('SELECT * FROM packs WHERE id = ?', gp.pack_id);
  assert.equal(pack.title, 'پک بچه‌ها');
  assert.equal(pack.tg_id, U);
  // a member adds a sticker (into the creator's set)
  await groupMsg(V, '/add', { message_id: 903, sticker: h.tg.sticker({ emoji: '🐱' }) });
  assert.match(h.texts(GROUP).at(-1), /اضافه شد/);
  assert.equal(h.tg.sets.get(pack.tg_name.toLowerCase()).stickers.length, 2);
  // another bot's command is not ours
  assert.equal((await groupMsg(V, '/add@OtherBot', { message_id: 904, sticker: s1 })).result, 'ignored');
  // a photo: a Studio job and a private deep link, aimed at the group pack
  const photo = h.tg.photo(new Uint8Array(5000).fill(7));
  await groupMsg(V, '/add', { message_id: 905, photo });
  const link = h.lastButtons(GROUP).find((x) => x.url && x.url.includes('start=gj_')).url;
  const payload = new URL(link).searchParams.get('start');
  await h.send(V, `/start ${payload}`);
  const studio = h.lastButtons(V).find((x) => x.web_app).web_app.url;
  assert.ok(studio.includes(`gpack=${pack.id}`));
  // the Studio's sticker lands in the group pack, and the group hears about it
  const r = await commit(inline(webp(512, 512, 2222), 'telegram_static', 'webp', { action: 'gadd', packId: pack.id, emojis: '😀' }), ctx(V));
  assert.equal(r.action, 'gadd');
  assert.equal(r.count, 3);
  assert.match(h.texts(GROUP).at(-1), /User790002 یک استیکر/);
  assert.equal(h.one('SELECT added FROM group_packs WHERE chat_id = ?', GROUP).added, 3);
  // someone outside the group can't use it
  await h.ready(W);
  await refusedWith(commit(inline(webp(512, 512, 2223), 'telegram_static', 'webp', { action: 'gadd', packId: pack.id, emojis: '😀' }), ctx(W)), 'grp.err.not_member');
  // /pack shows it
  await groupMsg(W, '/pack');
  assert.match(h.texts(GROUP).at(-1), /پک گروه: <b>پک بچه‌ها<\/b>/);
  assert.ok(g);
});

test('AI stickers: hidden without keys; with them, Persian is translated and the quota counts', async () => {
  const h = setup({ settings: { 'flags.ai': true } });
  await h.ready(U);
  assert.equal((await boot({}, ctx(U))).flags.ai, false);
  await refusedWith(aiGenerate({ prompt: 'گربه' }, ctx(U)), 'ai.err.unavailable');
  h.db.prepare("INSERT INTO secrets (key, value, updated_at) VALUES ('CF_ACCOUNT_ID', 'acc', 0), ('CF_AI_TOKEN', 'tok', 0)").run();
  const seen = [];
  setFetch(async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    const result = url.endsWith('m2m100-1.2b') ? { translated_text: 'a cat with sunglasses' } : { image: Buffer.from('JPEGDATA').toString('base64') };
    return { ok: true, status: 200, json: async () => ({ success: true, result }) };
  });
  try {
    assert.equal((await boot({}, ctx(U))).flags.ai, true);
    const out = await aiGenerate({ prompt: 'گربه با عینک آفتابی' }, ctx(U));
    assert.equal(Buffer.from(out.image, 'base64').toString(), 'JPEGDATA');
    assert.equal(seen.length, 2);
    assert.ok(seen[0].url.endsWith('/accounts/acc/ai/run/@cf/meta/m2m100-1.2b'));
    assert.equal(seen[0].body.source_lang, 'fa');
    assert.match(seen[1].body.prompt, /sticker[\s\S]*a cat with sunglasses$/);
    assert.equal(seen[1].auth, 'Bearer tok');
    assert.equal(h.one("SELECT count FROM usage_daily WHERE tg_id = ? AND feature = 'ai_gen'", U).count, 1);
    // English goes straight to the image model; the daily quota stops the 6th
    for (let i = 0; i < 4; i++) await aiGenerate({ prompt: 'a happy panda' }, ctx(U));
    assert.ok(!seen.slice(2).some((x) => x.url.endsWith('m2m100-1.2b')));
    await refusedWith(aiGenerate({ prompt: 'one more' }, ctx(U)), 'err.quota');
    // a provider error is a friendly refusal
    setFetch(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    h.db.prepare("DELETE FROM usage_daily WHERE feature = 'ai_gen'").run();
    await refusedWith(aiGenerate({ prompt: 'x' }, ctx(U)), 'ai.err.busy');
  } finally {
    setFetch(null);
  }
});
