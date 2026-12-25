// End-to-end tests of the bot's own features: registering, ownership, review, search, reports, lists, alerts, the
// three copies, health, backup and privacy. The core's behaviour is in e2e.mjs, search quality in queries.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { allData, callsOf, createHarness, lastScreen, screens, toast } from './core/harness.mjs';
import { db, sql } from './core/sdk/db.mjs';
import { files } from './core/sdk/api.mjs';

const h = await createHarness(new URL('..', import.meta.url));
const { t } = await import('../tgcloud/lib/core/i18n.js');
const store = await import('../tgcloud/lib/core/store.js');
const E = await import('../tgcloud/lib/entries.js');
const engine = await import('../tgcloud/lib/engine.js');
const safety = await import('../tgcloud/lib/safety.js');
const N = await import('../tgcloud/lib/normalize.js');
const { sha256 } = await import('../tgcloud/lib/sha256.js');
const { langOf } = await import('../tgcloud/lib/lookup.js');
const { utf8, fromUtf8 } = await import('../tgcloud/lib/review.js');
const { date } = await import('../tgcloud/lib/ui.js');
const { default: channelPost } = await import('../tgcloud/handlers/channel_post.js');
const fa = (key, vars) => t('fa', key, vars);
const errors = [];
console.error = (...args) => errors.push(args.map((a) => (a && a.stack) || String(a)).join(' '));
console.warn = (...args) => { if (process.env.DEBUG) process.stdout.write(`${args.join(' ')}\n`); };

const results = [];
async function scenario(name, fn) {
  const before = errors.length;
  try {
    await fn();
    if (errors.length > before) throw new Error(`unexpected console.error: ${errors.slice(before).join(' | ')}`);
    results.push({ name });
  } catch (err) {
    results.push({ name, err });
  }
}
const OWNER = h.config.OWNERS[0];
const owner = h.user(OWNER, { firstName: 'Owner' });
const has = (text, part) => assert.ok(String(text).includes(part), `expected «${part}» in «${text}»`);
const hasNot = (text, part) => assert.ok(!String(text).includes(part), `unexpected «${part}» in «${text}»`);
const strip = (s) => String(s).replace(/\u200F/g, '');
const says = (text, key, vars) => has(strip(text), strip(fa(key, vars)));
const text = (out) => lastScreen(out.calls).text;
const byName = (u) => db.get(sql`SELECT * FROM entries WHERE ukey = ${u}`);
const chat = (u, title, extra = {}, opts = {}) => Object.assign(h.tg.addChat(u, { title, admin: false, ...opts }), { members: 500, description: '', ...extra });

/** Registers a public channel up to the preview. */
async function toPreview(u, username, { cat = 14, about = 'دستور غذاهای خانگی ساده', kw = 'آشپزی، غذا' } = {}) {
  await u.press('add');
  await u.send(`@${username}`);
  await u.press(`ac:${cat}`);
  await u.send(about);
  return u.send(kw);
}
let made = 0;
/** A live entry, straight into the directory. */
async function live(title, extra = {}) {
  made += 1;
  const e = await E.insertEntry({ chatId: -1005000000000 - made, username: `seed_${made}`, kind: 1, cat: 14, title, about: 'یک توضیح کوتاه برای این کانال', keywords: '', members: 5000, ...extra });
  return E.update(e.id, { status: 'live' });
}

// ---------- pure parts ----------

await scenario('normalising: ي/ی, ك/ک, ZWNJ, diacritics, tatweel, digits, plurals; the display name is untouched', async () => {
  assert.equal(N.normalize('كتاب‌هاي عـــلمي'), N.normalize('کتاب‌های علمی'));
  assert.equal(N.normalize('مُحَمَّد ۱۲٣'), 'محمد 123');
  assert.ok(N.words('کتاب‌ها').includes('کتاب') && N.words('کتابهای').includes('کتاب'));
  assert.deepEqual(N.words('هوش‌مصنوعی').sort(), ['مصنوعی', 'هوش', 'هوشمصنوعی'].sort());
  assert.ok(N.oneTypo('پایتون', 'پایتن') && N.oneTypo('پایتون', 'پایوتن') && !N.oneTypo('پایتون', 'پتن'));
  assert.equal(N.parseQuery('x '.repeat(5000)).length, 1);
  assert.ok(N.parseQuery('یک دو سه چهار پنج شش هفت هشت نه').length <= N.MAX_QUERY_WORDS);
  const e = await live('كانال كيك‌هاي مريم');
  assert.equal(e.title, 'كانال كيك‌هاي مريم');
  assert.equal((await engine.search('کیک مریم')).rows[0].id, e.id);
});

await scenario('safety: what refuses, what only warns, and what must not be caught', async () => {
  assert.equal(safety.searchVerdict('پورن کودک'), 'csam');
  assert.equal(safety.searchVerdict('خودکشی'), 'harm');
  assert.equal(safety.searchVerdict('how to kill myself'), 'harm');
  assert.equal(safety.searchVerdict('شرط‌بندی فوتبال'), 'banned');
  for (const ok of ['ترک اعتیاد', 'کتاب کودک', 'تربیت جنسی نوجوان', 'مواد غذایی', 'شیشه‌گری', 'تاریخ جنگ', 'پیشگیری از سرطان', 'nudge theory', 'سیاست']) assert.equal(safety.searchVerdict(ok), null, ok);
  const v = (title, extra = {}) => safety.entryVerdict({ title, about: '', keywords: '', username: 'abc_def', ...extra });
  assert.ok(v('سود تضمینی روزانه با ما').refuse);
  assert.deepEqual(v('کانال ترک اعتیاد'), { refuse: false, flags: [] });
  assert.ok(v('آموزش ترید').flags.includes('soft'));
  assert.ok(v('پشتیبانی', { username: 'te1egram_support' }).flags.includes('brand'));
  assert.ok(v('کیک کیک کیک کیک').flags.includes('stuffed'));
});

await scenario('helpers: sha256, UTF-8, dates, the language of a text', async () => {
  for (const s of ['', 'abc', 'x'.repeat(200)]) assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
  assert.equal(fromUtf8(utf8('سلام 😀 é')), 'سلام 😀 é');
  assert.equal(date('fa', Date.UTC(2026, 2, 21, 8) / 1000), '۱۴۰۵/۰۱/۰۱');
  assert.equal(date('fa', Date.UTC(2026, 11, 25, 8) / 1000), '۱۴۰۵/۱۰/۰۴');
  assert.equal(date('en', Date.UTC(2026, 11, 25, 8) / 1000), '2026-12-25');
  assert.equal(langOf('Learn English every day زبان'), 'en');
  assert.equal(langOf('آموزش Python'), 'fa');
});

// ---------- registering ----------

await scenario('a user suggests a channel: checks, category, description, keywords, preview, then the owner approves', async () => {
  chat('food_home', 'آشپزخانهٔ <من>', { description: 'توضیح خود کانال دربارهٔ غذا' });
  const u = h.user(2001);
  let out = await u.press('add');
  const kb = callsOf(out.calls, 'sendMessage')[0].params.reply_markup.keyboard.flat();
  assert.ok(kb.some((b) => b.request_chat) && kb.some((b) => b.request_users));
  out = await u.send('!!');
  says(text(out), 'add_invalid');
  out = await u.send('https://t.me/+secretlink');
  says(text(out), 'add_private_link');
  out = await u.send('@missing_one');
  says(text(out), 'add_not_found');
  out = await u.send('https://t.me/food_home');
  has(screens(out.calls)[0].text, '&lt;من&gt;');
  assert.equal(allData(lastScreen(out.calls)).filter((d) => d.startsWith('ac:')).length, 20);
  out = await u.press('ac:14');
  assert.ok(allData(lastScreen(out.calls)).includes('ah'), "the channel's own description is offered");
  out = await u.send('کوتاه');
  says(text(out), 'add_about_short');
  out = await u.send('دستور غذاهای خانگی https://spam.example @spam');
  says(text(out), 'add_kw');
  out = await u.send('آشپزی، اشپزی، غذا, شام، ناهار، صبحانه، دسر');
  const preview = lastScreen(out.calls);
  has(preview.text, 'آشپزی، غذا، شام، ناهار، صبحانه');
  hasNot(preview.text, 'spam');
  says(preview.text, 'last_post_unknown');
  assert.deepEqual(allData(preview), ['ao', 'ag', '~m']);
  out = await u.press('ag');
  says(text(out), 'add_done', { title: 'آشپزخانهٔ &lt;من&gt;' });
  assert.ok(screens(out.calls).some((s) => s.chat === OWNER), 'the owner is told');
  const e = await byName('food_home');
  assert.equal(e.status, 'pending');
  assert.equal(e.verified, 0);
  out = await u.send('آشپزخانه');
  says(text(out), 'empty'); // not before it's approved
  out = await owner.press('q:0');
  has(lastScreen(out.calls).text, 'آشپزخانهٔ');
  out = await owner.press(`qa:${e.id}`);
  const told = screens(out.calls).find((s) => s.chat === 2001);
  says(told.text, 'approved', { title: 'آشپزخانهٔ &lt;من&gt;' });
  out = await u.send('آشپزخانه');
  has(text(out), 'آشپزخانهٔ &lt;من&gt;');
  out = await owner.press(`qa:${e.id}`);
  assert.equal(strip(toast(out.calls)), strip(fa('already_done')));
});

await scenario('duplicates, people, refused topics and the daily limit', async () => {
  const u = h.user(2002);
  await u.press('add');
  let out = await u.send('@Food_Home');
  says(text(out), 'add_exists', { title: 'آشپزخانهٔ &lt;من&gt;' });
  h.tg.addChat('someone', { type: 'private' });
  await u.press('add');
  out = await u.send('@someone');
  says(text(out), 'add_not_public');
  chat('bet_now', 'شرط بندی فوتبال');
  out = await u.send('@bet_now');
  says(text(out), 'add_refused');
  for (let i = 0; i < 3; i += 1) {
    chat(`limit_${i}`, `کانال حد ${i}`);
    await toPreview(u, `limit_${i}`);
    out = await u.press('ag');
    says(text(out), 'add_done', { title: `کانال حد ${i}` });
  }
  out = await u.press('add');
  says(text(out), 'add_limit', { n: '۳' });
  h.advance(86400);
  out = await u.press('add');
  says(text(out), 'add_ask');
  // Two people send the same chat at the same time: the unique chat id keeps one row.
  const [a, b] = await Promise.all([1, 2].map(() => E.insertEntry({ chatId: -100999, username: 'same_time', kind: 1, cat: 1, title: 'هم‌زمان', about: '', keywords: '' })));
  assert.equal([a, b].filter(Boolean).length, 1);
});

await scenario('ownership: the code is bound to person and chat, must be in the description, works once, expires', async () => {
  const c = chat('own_chan', 'کانال مالک');
  const u = h.user(2003);
  await toPreview(u, 'own_chan');
  let out = await u.press('ao');
  const code = /WS-[A-Z2-9]{8}/.exec(text(out))[0];
  const check = allData(lastScreen(out.calls))[0];
  out = await u.press(check);
  says(toast(out.calls), 'claim_not_yet');
  c.description = 'سلام WS-ZZZZZZZZ';
  out = await u.press(check);
  says(toast(out.calls), 'claim_not_yet');
  c.description = `سلام ${code}`;
  const thief = h.user(2004);
  await thief.send('/start');
  out = await thief.press(check);
  says(toast(out.calls), 'claim_expired');
  out = await u.press(check);
  says(text(out), 'add_done', { title: 'کانال مالک' });
  const e = await byName('own_chan');
  assert.equal(e.verified, 1);
  assert.equal((await E.getPeople(e.id)).owner, 2003);
  out = await u.press(check);
  says(toast(out.calls), 'claim_expired');
  // Someone else claims it with their own code; an expired one doesn't work.
  await owner.press(`qa:${e.id}`);
  out = await thief.press(`cl:${e.id}`);
  const code2 = /WS-[A-Z2-9]{8}/.exec(text(out))[0];
  assert.notEqual(code, code2);
  c.description = code2;
  h.advance(31 * 60);
  out = await thief.press(`cv:${-c.id}`);
  says(toast(out.calls), 'claim_expired');
  assert.equal((await E.getPeople(e.id)).owner, 2003);
});

await scenario('a real owner takes over or removes an entry others sent; it returns only with proof', async () => {
  const c = chat('sent_by_other', 'فرستادهٔ دیگری');
  const u = h.user(2005);
  await toPreview(u, 'sent_by_other');
  await u.press('ag');
  const e = await byName('sent_by_other');
  await owner.press(`qa:${e.id}`);
  const boss = h.user(2006);
  await boss.send('/start');
  let out = await boss.press(`rm:${e.id}`);
  c.description = /WS-[A-Z2-9]{8}/.exec(text(out))[0];
  out = await boss.press(`cv:${-c.id}`);
  says(text(out), 'claim_removed', { title: 'فرستادهٔ دیگری' });
  assert.equal((await engine.search('فرستاده دیگری')).rows.length, 0);
  const again = h.user(2007);
  out = await toPreview(again, 'sent_by_other');
  assert.deepEqual(allData(lastScreen(out.calls)), ['ao', '~m'], 'only with proof');
  out = await again.press('ag');
  says(toast(out.calls), 'expired');
});

await scenario('a private group needs the bot inside, proof and its owner\'s own invite link', async () => {
  const g = Object.assign(h.tg.addChat('hidden_key', { title: 'گروه خصوصی گل', admin: false, type: 'supergroup' }), { username: undefined, description: '' });
  const u = h.user(2008);
  await u.press('add');
  let out = await u.send(undefined, { chat_shared: { request_id: 2, chat_id: -100123123 } });
  says(text(out), 'add_private_member');
  out = await u.send(undefined, { chat_shared: { request_id: 2, chat_id: g.id } });
  await u.press('ac:15');
  await u.send('گفت‌وگو دربارهٔ گل و گیاه');
  out = await u.press('as');
  assert.deepEqual(allData(lastScreen(out.calls)), ['ao', '~m']);
  out = await u.press('ao');
  g.description = /WS-[A-Z2-9]{8}/.exec(text(out))[0];
  out = await u.press(`cv:${-g.id}`);
  says(text(out), 'add_invite');
  out = await u.send('t.me/public_name');
  says(text(out), 'add_invite_bad');
  await u.send('https://t.me/+AbCdEf123456');
  const e = await db.get(sql`SELECT * FROM entries WHERE chat_id = ${g.id}`);
  assert.equal(e.invite, 'https://t.me/+AbCdEf123456');
  assert.equal(e.verified, 1);
});

await scenario('the verified owner edits, sees totals and removes; nobody else can', async () => {
  const e = await byName('own_chan');
  const u = h.user(2003);
  const other = h.user(2004);
  let out = await other.press(`me:${e.id}`);
  says(toast(out.calls), 'expired');
  for (const b of [`ea:${e.id}`, `eg:${e.id}:1`, `ed:${e.id}`, `ey:${e.id}`, `es:${e.id}`]) says(toast((await other.press(b)).calls), 'expired');
  await u.press(`ea:${e.id}`);
  out = await u.send('توضیح تازه و بهتر این کانال');
  says(text(out), 'edit_done');
  assert.equal((await byName('own_chan')).about, 'توضیح تازه و بهتر این کانال');
  await u.press(`ek:${e.id}`);
  out = await u.send('سیگنال، ترید');
  says(text(out), 'edit_review');
  assert.equal((await byName('own_chan')).status, 'pending');
  await owner.press(`qa:${e.id}`);
  out = await u.press(`es:${e.id}`);
  has(text(out), '📊');
  await u.press(`ed:${e.id}`);
  await u.press(`ey:${e.id}`);
  assert.equal((await byName('own_chan')).status, 'removed');
});

// ---------- the owner ----------

await scenario('the queue: reject with a reason or a sentence, change category, block; only the owner', async () => {
  const send = async (id, name) => {
    chat(name, `صف ${name}`);
    const u = h.user(id);
    await toPreview(u, name);
    await u.press('ag');
    return byName(name);
  };
  const [a, b, c] = [await send(2101, 'queue_a'), await send(2102, 'queue_b'), await send(2103, 'queue_c')];
  for (const btn of ['q:0', `qa:${a.id}`, 'bu', 'qy', 'by', 'bf', 'h:0', 'ad', 'at']) says(toast((await h.user(2101).press(btn)).calls), 'not_owner');
  await owner.press(`qr:${a.id}`);
  let out = await owner.press(`qx:${a.id}:1`);
  says(screens(out.calls).find((s) => s.chat === 2101).text, 'rj_scam');
  await owner.press(`qo:${b.id}`);
  out = await owner.send('لطفاً توضیح <بهتر> بنویسید');
  has(screens(out.calls).find((s) => s.chat === 2102).text, 'توضیح &lt;بهتر&gt; بنویسید');
  await owner.press(`qd:${c.id}:7`);
  await owner.press(`ql:${c.id}`);
  assert.deepEqual([(await byName('queue_c')).cat, (await byName('queue_c')).lang], [7, 'en']);
  await owner.press(`qb:${c.id}`);
  const u = h.user(2104);
  await u.press('add');
  out = await u.send('@queue_c');
  says(text(out), 'add_blocked');
});

await scenario('bulk: many usernames in one message, duplicates and refusals shown, nothing saved before the button', async () => {
  chat('bulk_one', 'باغچهٔ یک', { description: 'نگهداری گل و گیاه در خانه' });
  chat('bulk_two', 'باغچهٔ دو');
  chat('bulk_bad', 'کازینو آنلاین');
  await owner.press('bu');
  await owner.press('bc:15');
  let out = await owner.send('@bulk_one t.me/bulk_two\n@BULK_ONE @food_home @bulk_bad @nobody_here !!');
  const s = lastScreen(out.calls);
  assert.equal(s.text.split('@').length - 1, 5);
  for (const k of ['bulk_dup', 'bulk_refused', 'bulk_missing']) says(s.text, k);
  assert.equal(await byName('bulk_one'), null);
  out = await owner.press('by');
  assert.equal((await byName('bulk_one')).status, 'live');
  assert.equal((await byName('bulk_two')).cat, 15);
  out = await owner.press('by');
  says(toast(out.calls), 'expired');
  out = await owner.send('@bulk_two');
  says(text(out), 'bulk_dup');
  out = await owner.press('rd');
  has(text(out), '/۱۰');
  out = await owner.press('qg');
  if (allData(lastScreen(out.calls)).includes('qy')) await owner.press('qy');
  assert.equal(await store.kvGet('ready'), null);
  says(text(await h.user(2001).send('/start')), 'beta');
});

// ---------- searching ----------

await scenario('results: 5 a page, filters, next and previous keep the words, the card explains itself', async () => {
  for (let i = 0; i < 12; i += 1) await live(`سفرنامهٔ شماره ${i}`, { cat: 17, members: i < 3 ? 300 : 30000, kind: i === 0 ? 2 : 1 });
  const u = h.user(2201);
  let out = await u.send('سفرنامه');
  let s = lastScreen(out.calls);
  assert.ok(strip(s.text).startsWith('🔎 «سفرنامه»'));
  assert.equal(s.data[0].length, 5);
  for (const k of ['last_post_unknown']) hasNot(s.text, k);
  out = await u.press('s:1:0:0:0:0');
  s = lastScreen(out.calls);
  assert.equal(s.buttons[0][0], '۶');
  out = await u.press('s:2:0:0:0:0');
  assert.equal(lastScreen(out.calls).data[0].length, 2);
  out = await u.press('f:0:0:0:0');
  const small = allData(lastScreen(out.calls))[3];
  assert.equal(small, 'f:0:0:1:0');
  await u.press(small);
  out = await u.press('s:0:0:0:1:0');
  assert.equal(lastScreen(out.calls).data[0].length, 3);
  out = await u.press('s:0:2:0:1:0');
  assert.equal(lastScreen(out.calls).data[0].length, 1);
  out = await u.press('s:0:3:0:0:0');
  says(text(out), 'empty_filtered');
  out = await u.press('s:0:0:0:0:0', { text: 'an old message' });
  says(toast(out.calls), 'expired');
  out = await u.send('سفرنامه');
  const open = allData(lastScreen(out.calls))[0];
  out = await u.press(open);
  const why = allData(lastScreen(out.calls)).find((d) => d.startsWith('w:'));
  says(text(out), 'not_verified');
  says(text(await u.press(why)), 'why_name');
});

await scenario('typos, near results, nothing found, very long and strange queries', async () => {
  const u = h.user(2202);
  let out = await u.send('سفرنمه');
  says(text(out), 'corrected', { q: 'سفرنامه' });
  out = await u.send('سفرنامه قطبیزنگ');
  says(text(out), 'only_close');
  out = await u.send('زعفرانقلی');
  says(text(out), 'empty');
  out = await u.send('آیلتس رایگان');
  assert.ok(allData(lastScreen(out.calls)).includes('c:2'), 'a related category');
  out = await u.send('🙂🙂');
  says(text(out), 'no_words');
  out = await u.send('کلمه '.repeat(800));
  assert.ok(text(out).length < 600);
  for (const q of ["'; DROP TABLE entries;--", '%_%', '«»', '<b>x</b>', '\u200c\u200c']) await u.send(q);
  assert.ok(await byName('food_home'));
});

await scenario('forbidden searches: no results, no hints, no totals; inline too', async () => {
  const u = h.user(2203);
  const before = JSON.stringify(await db.all(sql`SELECT * FROM search_seen`));
  for (const [q, key] of [['خودکشی', 'harm'], ['پورن کودک', 'csam'], ['خرید مواد مخدر', 'banned']]) {
    const out = await u.send(q);
    says(text(out), key);
    assert.deepEqual(allData(lastScreen(out.calls)), ['~m']);
    const a = callsOf((await u.inline(q)).calls, 'answerInlineQuery')[0].params;
    assert.equal(a.results.length, 0);
    assert.equal(!!a.button, key === 'harm');
  }
  assert.equal(JSON.stringify(await db.all(sql`SELECT * FROM search_seen`)), before);
  says(text(await u.send('/start harm')), 'harm');
  const out = await u.press('al', { text: '🔎 «پورن کودک»' });
  says(toast(out.calls), 'expired');
});

await scenario('inline: pages, no writes, and only the sent result is counted', async () => {
  for (let i = 0; i < 25; i += 1) await live(`نجوم بخش ${i}`, { cat: 5 });
  const dump = async () => JSON.stringify([await db.all(sql`SELECT * FROM entry_days`), await db.all(sql`SELECT * FROM core_users`), await db.all(sql`SELECT * FROM search_seen`), await db.all(sql`SELECT * FROM core_kv`)]);
  const before = await dump();
  const stranger = h.user(9999);
  let a = callsOf((await stranger.inline('نجوم')).calls, 'answerInlineQuery')[0].params;
  assert.equal(a.results.length, 20);
  assert.equal(a.next_offset, '20');
  assert.ok(a.results.every((r) => !r.input_message_content.message_text.includes('📢 تبلیغ')));
  a = callsOf((await stranger.inline('نجوم', '20')).calls, 'answerInlineQuery')[0].params;
  assert.equal(a.results.length, 5);
  assert.equal(await dump(), before, 'inline writes nothing');
  a = callsOf((await stranger.inline('')).calls, 'answerInlineQuery')[0].params;
  assert.ok(a.button);
  const { default: chosen } = await import('../tgcloud/handlers/chosen_inline_result.js');
  const id = (await engine.search('نجوم')).rows[0].id;
  await chosen({ result_id: `e${id}`, from: stranger.from, query: 'نجوم' });
  assert.equal((await E.totals(id)).chosen, 1);
});

await scenario('totals of searches: 5 people, hashed, no names or numbers, gone after the period', async () => {
  for (let i = 0; i < 5; i += 1) await h.user(2300 + i).send('نجوم');
  await h.user(2300).send('نجوم');
  assert.deepEqual(await E.popular(), ['نجوم']);
  assert.ok((await db.all(sql`SELECT who FROM search_seen`)).every((x) => /^[0-9a-f]{24}$/.test(x.who)));
  for (const q of ['نجوم 09121234567', '@نجوم', 'علی رضایی نجوم']) for (let i = 0; i < 6; i += 1) await h.user(2300 + i).send(q);
  assert.deepEqual(await E.popular(), ['نجوم']);
  assert.ok(!JSON.stringify(await db.all(sql`SELECT q FROM search_seen`)).includes('رضا'));
  h.advance(8 * 86400);
  assert.deepEqual(await E.popular(), []);
  await h.user(2300).send('/start');
  await h.runTasks(3);
  assert.equal((await db.all(sql`SELECT * FROM search_seen`)).length, 0);
});

await scenario('20 searches a minute', async () => {
  const u = h.user(2400);
  let out;
  for (let i = 0; i < 21; i += 1) out = await u.send('نجوم');
  says(text(out), 'too_fast');
  h.advance(61);
  has(text(await u.send('نجوم')), 'نجوم بخش');
});

// ---------- reports and votes ----------

await scenario('reports: the same person counts once, three people hide it, simultaneous presses too', async () => {
  const e = await live('کانال گزارشی', { cat: 1 });
  const [a, b, c, d] = [2501, 2502, 2503, 2504].map((id) => h.user(id));
  for (const x of [a, b, c, d]) await x.send('/start');
  await a.press(`rr:${e.id}:0`);
  says(toast((await a.press(`rr:${e.id}:0`)).calls), 'reported_already');
  assert.equal((await E.getEntry(e.id)).status, 'live');
  await Promise.all([b, c, d].map((x) => x.press(`rr:${e.id}:0`).catch(() => null)));
  const now = await E.getEntry(e.id);
  assert.equal(now.status, 'hidden');
  assert.equal((await engine.search('گزارشی')).rows.length, 0);
  assert.equal((await db.all(sql`SELECT * FROM posts WHERE entry_id = ${e.id}`)).length, 0);
  let out = await owner.press('h:0');
  says(text(out), 'hw_reports');
  await owner.press(`hr:${e.id}`);
  assert.equal((await E.getEntry(e.id)).status, 'live');
  assert.equal((await engine.search('گزارشی')).rows.length, 1);
});

await scenario('a dangerous report hides at once, until that person was wrong three times', async () => {
  const u = h.user(2600);
  await u.send('/start');
  for (let i = 0; i < 4; i += 1) {
    const e = await live(`خطر ${i}`, { cat: 1 });
    await u.press(`rr:${e.id}:4`);
    assert.equal((await E.getEntry(e.id)).status, i < 3 ? 'hidden' : 'live', `report ${i + 1}`);
    if (i < 3) await owner.press(`hr:${e.id}`);
  }
  const e5 = await live('خطر ۵', { cat: 1 });
  await u.press(`rr:${e5.id}:4`);
  const e6 = await live('خطر ۶', { cat: 1 });
  says(toast((await u.press(`rr:${e6.id}:0`)).calls), 'report_limit');
  const bad = await live('خطر واقعی', { cat: 1 });
  const v = h.user(2601);
  await v.send('/start');
  await v.press(`rr:${bad.id}:4`);
  await owner.press(`qb:${bad.id}`);
  assert.equal((await E.getEntry(bad.id)).status, 'blocked');
  says(toast((await v.press(`e:${bad.id}`)).calls), 'gone');
});

await scenario('votes count once per person and can be changed', async () => {
  const e = await live('کانال رأی');
  const u = h.user(2700);
  await u.send('/start');
  await u.press(`v:${e.id}:1:0`);
  await u.press(`v:${e.id}:1:0`);
  assert.deepEqual([(await E.getEntry(e.id)).good, (await E.getEntry(e.id)).bad], [1, 0]);
  await u.press(`v:${e.id}:0:0`);
  assert.deepEqual([(await E.getEntry(e.id)).good, (await E.getEntry(e.id)).bad], [0, 1]);
});

await scenario('ranking: members count little; stuffing, brands and reports cost', async () => {
  const base = { kind: 1, checkedAt: E.nowSec(), good: 0, bad: 0, reports: 0, flags: '', about: 'یک توضیح کوتاه برای کانال', verified: 0 };
  const r = (x) => E.rank({ ...base, members: 1000, ...x });
  assert.ok(r({ members: 1000000 }) >= r({}) - 9, 'a million members move it a little');
  assert.ok(r({ verified: 1 }) < r({ members: 1000000 }), 'proof beats members');
  assert.ok(r({ flags: 'brand' }) > r({}) && r({ flags: 'stuffed' }) > r({}) && r({ reports: 2 }) > r({}));
  assert.equal(r({ username: 'Wange_Musicbot' }), r({ username: 'other_music' }), "the family's bots get nothing extra");
});

// ---------- discovery ----------

await scenario('a good channel and gems never show society, flagged or big ones', async () => {
  const soc = await live('بحث سیاسی', { cat: 20, members: 100 });
  const flagged = await live('آموزش ترید', { members: 100, flags: 'soft' });
  const u = h.user(2801);
  await u.send('/start');
  for (let i = 0; i < 25; i += 1) {
    for (const b of ['g', 'gm']) {
      const d = allData(lastScreen((await u.press(b)).calls)).filter((x) => x.startsWith('e:'));
      assert.ok(d.length >= 1);
      assert.ok(!d.includes(`e:${soc.id}`) && !d.includes(`e:${flagged.id}`));
      if (b === 'gm') for (const x of d) assert.ok((await E.getEntry(Number(x.slice(2)))).members < 1000);
    }
  }
  says(text(await u.press('fam')), 'family');
  for (let i = 0; i < 20; i += 1) hasNot(text(await u.press(`c:${i + 1}`)), 'Wange_Musicbot');
});

await scenario('my list, lists with a link, and their limits', async () => {
  const e = await live('کانال ذخیره');
  const u = h.user(2802);
  await u.send('/start');
  await u.press(`sv:${e.id}:0`);
  has(text(await u.press('l')), 'کانال ذخیره');
  await u.press(`ln:${e.id}`);
  says(text(await u.send('سیگنال رایگان')), 'list_bad');
  let out = await u.send('برای <دوستم>');
  const code = /start=(l_[0-9a-f]{12})/.exec(text(out))[1];
  has(text(out), 'برای &lt;دوستم&gt;');
  const other = h.user(2803);
  out = await other.send(`/start ${code}`);
  has(text(out), 'کانال ذخیره');
  hasNot(text(out), 'User2802');
  const id = Number((await db.get(sql`SELECT id FROM lists WHERE user_id = 2802`)).id);
  for (const b of [`lv:${id}`, `le:${id}:${e.id}`, `ld:${id}:y`, `li:${id}:${e.id}`]) says(toast((await other.press(b)).calls), 'expired');
  await u.press(`le:${id}:${e.id}`);
  says(text(await other.send(`/start ${code}`)), 'list_empty');
  await u.press(`ld:${id}:y`);
  says(text(await other.send(`/start ${code}`)), 'list_gone');
  has(text(await other.send(`/start e_${e.id}`)), 'کانال ذخیره');
});

await scenario('"tell me when it\'s found": one message, then never again', async () => {
  const u = h.user(2804);
  let out = await u.send('زنبورداری');
  assert.ok(allData(lastScreen(out.calls)).includes('al'));
  out = await u.press('al');
  says(toast(out.calls), 'alert_on');
  for (const name of ['bee_one', 'bee_two']) chat(name, `زنبورداری ${name}`);
  await owner.press('bc:15');
  await owner.send('@bee_one');
  out = await owner.press('by');
  assert.equal(screens(out.calls).filter((s) => s.chat === 2804).length, 1);
  await owner.send('@bee_two');
  out = await owner.press('by');
  assert.equal(screens(out.calls).filter((s) => s.chat === 2804).length, 0);
});

await scenario('ads: off by default, labelled, only in the private chat', async () => {
  const u = h.user(2805);
  hasNot(text(await u.send('نجوم')), 'تبلیغ');
  await owner.press('an');
  says(text(await owner.send('فقط عنوان')), 'ads_ask');
  await owner.send('تلسکوپ خوب\nفروش تلسکوپ\nhttps://t.me/ad_channel\n۷\n۰');
  hasNot(text(await u.send('نجوم')), 'تلسکوپ خوب');
  const before = (await engine.search('نجوم')).rows.map((x) => x.id);
  await owner.press('at');
  const out = await u.send('نجوم');
  says(text(out), 'ad_label');
  has(text(out), 'تلسکوپ خوب');
  assert.deepEqual((await engine.search('نجوم')).rows.map((x) => x.id), before);
  h.advance(8 * 86400);
  hasNot(text(await u.send('نجوم')), 'تلسکوپ خوب');
  await owner.press('at');
});

// ---------- health ----------

/** Only this entry is due for a check. */
const due = async (id) => {
  await db.run(sql`UPDATE entries SET checked_at = ${E.nowSec()}`);
  await db.run(sql`UPDATE entries SET checked_at = ${E.nowSec() - 20 * 86400} WHERE id = ${id}`);
};
const health = await import('../tgcloud/lib/health.js');
const bg = { userId: 0, chatId: 0, trace: [] };

await scenario('a username that went to another chat hides its entry; a renamed chat is updated', async () => {
  const c = chat('will_move', 'نام قدیم');
  const e = await live('نام قدیم', { username: 'will_move', chatId: c.id });
  Object.assign(c, { title: 'نام جدید', members: 25000 });
  await due(e.id);
  assert.equal(await health.recheck(bg), 1);
  let now = await E.getEntry(e.id);
  assert.deepEqual([now.title, now.members, now.size, now.status], ['نام جدید', 25000, 3, 'live']);
  assert.equal((await engine.search('نام جدید')).rows[0].id, e.id);
  c.id = -1007777777777;
  await due(e.id);
  await health.recheck(bg);
  now = await E.getEntry(e.id);
  assert.deepEqual([now.status, now.note], ['hidden', 'taken']);
  says(text(await owner.press(`h:${e.id - 1}`)), 'hw_taken');
});

await scenario('dead after two failed checks; a 429 changes nothing and pauses; a bad new name hides', async () => {
  const e = await live('می‌میرد', { username: 'not_there_1' });
  await due(e.id);
  h.tg.failNext('getChat', { error_code: 429, description: 'Too Many Requests: retry after 100', parameters: { retry_after: 100 } });
  assert.equal(await health.recheck(bg), 0);
  assert.equal((await E.getEntry(e.id)).fails, 0);
  assert.equal(await health.recheck(bg), 0, 'paused');
  h.advance(101);
  await health.recheck(bg);
  assert.deepEqual([(await E.getEntry(e.id)).status, (await E.getEntry(e.id)).fails], ['live', 1]);
  assert.equal(await health.recheck(bg), 0, 'not again on the same day');
  h.advance(86500);
  await health.recheck(bg);
  assert.equal((await E.getEntry(e.id)).status, 'dead');
  const c = chat('turned_bad', 'شرط بندی و کازینو');
  const b = await live('آرام', { username: 'turned_bad', chatId: c.id });
  await due(b.id);
  await health.recheck(bg);
  assert.deepEqual([(await E.getEntry(b.id)).status, (await E.getEntry(b.id)).note], ['hidden', 'words']);
});

await scenario('the background chain: started by an update, one chain only, restarts when broken; weekly backup', async () => {
  h.queue.length = 0;
  h.advance(4 * 3600);
  await h.user(2001).send('/start');
  await h.user(2001).send('/start');
  assert.equal(h.queue.filter((q) => q.name === 'health').length, 1);
  await h.runTasks(1);
  assert.equal(h.queue.filter((q) => q.name === 'health').length, 1, 'it queued the next round');
  h.queue.push({ ...h.queue[0] });
  h.advance(901);
  await h.runTasks(2);
  assert.equal(h.queue.filter((q) => q.name === 'health').length, 1, 'the second chain ended');
  assert.ok(h.tg.state.calls.some((x) => x.method === 'sendDocument' && Number(x.params.chat_id) === OWNER));
});

await scenario('backup and restore: a file in the owner\'s chat, with the owners of entries', async () => {
  const out = await owner.press('bf');
  const doc = callsOf(out.calls, 'sendDocument')[0].params.document;
  assert.equal(doc.name, 'wanger-search-1.json');
  const all = JSON.parse(doc.text).entries;
  assert.ok(all.length > 50 && all.some((x) => x.owner === 2003));
  const before = await E.countStatus('live');
  await db.run(sql`DELETE FROM entries`);
  for (const t2 of ['posts', 'terms', 'typos', 'people']) await db.run(sql`DELETE FROM ${sql.raw(t2)}`);
  files.set('bf1', utf8(doc.text));
  const file = { document: { file_id: 'bf1', file_name: doc.name } };
  says(text(await h.user(2001).send(undefined, file)), 'text_only');
  const back = await owner.send(undefined, file);
  says(text(back), 'restore_done', { n: `${all.length}`.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]) });
  assert.equal(await E.countStatus('live'), before);
  assert.ok((await engine.search('نجوم')).rows.length >= 25);
  files.set('bf1', utf8('{"x":1}'));
  says(text(await owner.send(undefined, file)), 'restore_bad');
});

// ---------- the three copies ----------

await scenario('sync: only public facts travel, in order; a copy that missed one asks, and ends up the same', async () => {
  const ch = h.tg.addChat('sync_key', { title: 'sync', admin: true });
  delete ch.username;
  says(text(await owner.send('/sync 12')), 'sync_bad');
  h.tg.state.calls.length = 0;
  says(screens((await owner.send(`/sync ${ch.id}`)).calls)[0].text, 'sync_ok');
  const log = [];
  let at = 0;
  const collect = () => {
    for (; at < h.tg.state.calls.length; at += 1) {
      const c = h.tg.state.calls[at];
      if (['sendMessage', 'editMessageText'].includes(c.method) && Number(c.params.chat_id) === ch.id && c.result.ok) log.push(c.params.text);
    }
  };
  for (let i = 0; i < 12; i += 1) {
    h.advance(31);
    await owner.send('/start');
    await h.runTasks(3);
  }
  collect();
  const sets = () => log.filter((x) => x.includes('"k":"set"'));
  assert.ok(sets().length >= 3 && log.every((x) => x.length <= 4096));
  assert.ok(!log.some((x) => /200[0-9]\b.*submitter|"owner"|"submitter"/.test(x)));
  assert.ok(ch.pinned_message.text.includes('"k":"head"'));
  const image = async () => JSON.stringify((await db.all(sql`SELECT id, chat_id, username, title, about, cat, members, verified, r, rev FROM entries WHERE status = 'live' ORDER BY id`)));
  const want = await image();
  const last = Number((await db.get(sql`SELECT max(rev) AS m FROM entries`)).m);
  assert.equal(JSON.parse(ch.pinned_message.text.slice(5)).t, last);

  // This database becomes copy 2: empty, and it hears the channel. The second message gets lost.
  const saved = {};
  for (const x of ['entries', 'people', 'posts', 'terms', 'typos', 'reports']) {
    saved[x] = await db.all(sql`SELECT * FROM ${sql.raw(x)}`);
    await db.run(sql`DELETE FROM ${sql.raw(x)}`);
  }
  await store.kvSet('role', 'copy');
  await store.kvSet('sync_have', '0');
  h.advance(61);
  const hear = (msg) => channelPost({ message_id: 1, chat: { id: ch.id, type: 'channel' }, date: 0, text: msg });
  const all = sets();
  await hear(all[0]);
  await hear(all[2]);
  collect();
  const need = JSON.parse(log[log.length - 1].slice(5));
  assert.deepEqual([need.k, need.t], ['need', JSON.parse(all[0].slice(5)).t]);
  assert.equal(Number(await store.kvGet('sync_have')), need.t, 'the hole is not skipped');
  for (const m of all.slice(1)) await hear(m);
  await hear(all[1]); // the same one again changes nothing
  assert.equal(await image(), want);
  assert.ok((await engine.search('نجوم')).rows.length >= 25);
  // A lost last message: the copy sees the pinned number within an hour.
  await store.kvSet('sync_have', String(last - 1));
  h.advance(3700);
  await h.user(2001).send('/start');
  collect();
  assert.equal(JSON.parse(log[log.length - 1].slice(5)).k, 'need');

  // On a copy: no registering; a report hides here and flags the main copy without saying who.
  says(text(await h.user(2001).press('add')), 'main_only');
  says(text(await owner.press('q:0')), 'main_only');
  const victim = (await engine.search('نجوم')).rows[0].id;
  const rev = (await E.getEntry(victim)).rev;
  const v = h.user(2901);
  await v.send('/start');
  await v.press(`rr:${victim}:4`);
  collect();
  const flag = log.find((x) => x.includes('"flag"'));
  assert.deepEqual(JSON.parse(flag.slice(5)), { k: 'flag', i: victim, w: 'danger' });
  assert.equal((await E.getEntry(victim)).status, 'hidden');
  assert.equal((await E.getEntry(victim)).rev, rev);

  // Back to the main copy: "need" sends the rest again, "flag" hides there too.
  for (const x of Object.keys(saved)) {
    await db.run(sql`DELETE FROM ${sql.raw(x)}`);
    for (const row of saved[x]) {
      const keys = Object.keys(row);
      await db.run(sql`INSERT INTO ${sql.raw(x)} (${sql.raw(keys.join(','))}) VALUES (${keys.map((k) => sql`${row[k]}`).reduce((a, b) => sql`${a}, ${b}`)})`);
    }
  }
  await store.kvSet('role', 'main');
  const before = sets().length;
  h.advance(61);
  await hear(`#ws1 ${JSON.stringify({ k: 'need', t: last - 2 })}`);
  await hear(flag);
  collect();
  assert.ok(sets().length > before);
  assert.deepEqual([(await E.getEntry(victim)).status, (await E.getEntry(victim)).note], ['hidden', 'copy_danger']);
  assert.ok(sets().some((x) => x.includes(`"i":${victim}`) && x.includes('"x":1')));
  const elsewhere = await channelPost({ message_id: 1, chat: { id: -100555, type: 'channel' }, date: 0, text: flag });
  assert.ok(elsewhere.ignored);
});

// ---------- privacy ----------

await scenario('/delete_me erases everything about a person, even before forced join; public entries stay without ✅', async () => {
  const c = chat('mine_del', 'کانال حذف‌شدنی');
  const u = h.user(3001);
  await toPreview(u, 'mine_del');
  c.description = /WS-[A-Z2-9]{8}/.exec(text(await u.press('ao')))[0];
  await u.press(`cv:${-c.id}`);
  const e = await byName('mine_del');
  await owner.press(`qa:${e.id}`);
  assert.equal((await E.getEntry(e.id)).verified, 1);
  const other = (await engine.search('سفرنامه')).rows[0].id;
  for (const b of [`sv:${other}:0`, `v:${other}:1:0`, `rr:${other}:0`]) await u.press(b);
  await u.send('زیرزمینی');
  await u.press('al');
  await u.send('نجوم');
  h.tg.addChat('must_join');
  await owner.press('~ca');
  await owner.send('@must_join');
  says(text(await u.send('/privacy')), 'privacy');
  await u.send('/delete_me');
  says(text(await u.press('delete_me:yes')), 'deleted');
  const tables = (await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)).map((x) => x.name);
  for (const name of tables) assert.ok(!JSON.stringify(await db.all(sql`SELECT * FROM ${sql.raw(name)}`)).match(/(?<![0-9A-Za-z])3001(?![0-9A-Za-z])/), name);
  const now = await E.getEntry(e.id);
  assert.deepEqual([now.status, now.verified], ['live', 0]);
  assert.equal((await E.getEntry(other)).good, 0);
});

await scenario('every message was well-formed HTML and every callback fits', async () => {
  const bad = h.tg.state.calls.filter((c) => !c.result.ok && /parse entities|not mocked|too long|is empty/.test(c.result.description || ''));
  assert.deepEqual(bad.map((c) => [c.result.description, c.params.text]), []);
});

await h.close();
let failed = 0;
for (const r of results) {
  if (r.err) failed += 1;
  console.log(`${r.err ? '✗' : '✓'} ${r.name}${r.err ? `\n    ${String(r.err.stack || r.err).split('\n').slice(0, 8).join('\n    ')}` : ''}`);
}
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
if (failed) process.exit(1);
