// End-to-end tests of the creatures: the real handlers and tasks against the emulated SDK and the mock Bot API.
import assert from 'node:assert/strict';
import { callsOf, createHarness, lastScreen, toast } from './core/harness.mjs';
import { db, sql } from './core/sdk/db.mjs';
import { broken, queue } from './tasks-sdk.mjs';

const dir = new URL('..', import.meta.url);
const load = async (rel) => (await import(new URL(`tgcloud/${rel}`, dir).href)).default;
const chosenHandler = await load('handlers/chosen_inline_result.js');
const jobs = { tick: await load('tasks/tick.js'), speed: await load('tasks/speed.js'), backup: await load('tasks/backup.js') };
const endpoints = { tree: await load('endpoints/tree.js'), kids: await load('endpoints/kids.js'), one: await load('endpoints/one.js') };
const h = await createHarness(dir);
h.handlers.chosen_inline_result = chosenHandler;
const { t } = await import('../tgcloud/lib/core/i18n.js');
const R = await import('../tgcloud/lib/rules.js');
const { DAY, HOUR, MIN } = R;
const { draw, pre, face } = await import('../tgcloud/lib/body.js');
const { traits, lookKey, sleep } = await import('../tgcloud/lib/genome.js');
const { planet, refOf } = await import('../tgcloud/lib/planet.js');
const { byImid, byId } = await import('../tgcloud/lib/creatures.js');
const { cellQuery } = await import('../tgcloud/lib/life.js');
const { exportPart } = await import('../tgcloud/lib/owner.js');
const OWNER = h.config.OWNERS[0];
const fa = (key, vars) => t('fa', key, vars);
const owner = h.user(OWNER, { firstName: 'Owner' });

const errors = [];
console.error = (...a) => errors.push(a.map((x) => (x && x.stack) || String(x)).join(' '));
console.warn = () => {};
const results = [];
async function scenario(name, fn, { expectErrors = false } = {}) {
  const before = errors.length;
  try {
    await fn();
    if (!expectErrors && errors.length > before) throw new Error(`console.error: ${errors.slice(before).join(' | ')}`);
    results.push({ name });
  } catch (err) {
    results.push({ name, err });
  }
}

let nextImid = 1;
const newImid = () => `IM${nextImid++}`;
const row = (imid) => db.get(sql`SELECT * FROM life_creatures WHERE imid = ${imid}`);
const count = async (table) => Number((await db.get(sql`SELECT count(*) AS c FROM ${sql.raw(table)}`)).c);
const answered = (out) => out.calls.find((c) => c.method === 'answerInlineQuery').params;
const edits = (out, imid) => callsOf(out.calls, 'editMessageText').filter((c) => c.params.inline_message_id === imid);
const lastEdit = (out, imid) => edits(out, imid).at(-1);
let pressId = 1;
const press = (u, imid, data = 't', extra = {}) => h.run('callback_query', { id: `p${pressId++}`, from: u.from, chat_instance: '77', data, inline_message_id: imid, ...extra });
const choose = (u, offer, imid) => h.run('chosen_inline_result', { result_id: offer, from: u.from, query: '', ...(imid ? { inline_message_id: imid } : {}) });

/** Lets time pass, running the queued tasks when they are due. */
async function live(seconds) {
  const end = h.nowSec() + seconds;
  const calls = [];
  for (let i = 0; i < 5000; i += 1) {
    queue.sort((a, b) => a.at - b.at);
    if (!queue.length || queue[0].at > end) break;
    const job = queue.shift();
    if (job.at > h.nowSec()) h.advance(job.at - h.nowSec());
    h.since();
    await jobs[job.name](job.input, { task: { name: job.name, run_at: job.at } });
    calls.push(...h.since());
  }
  h.advance(end - h.nowSec());
  return { calls };
}

const ref = async (imid) => refOf((await planet()).secret, (await row(imid)).id);
const touches = async (id) => Number((await db.get(sql`SELECT count(*) AS c FROM life_links WHERE creature_id = ${id} AND role = 't'`)).c);
const fossilEyes = (g) => draw(g, 'fossil')[2];

/** An owner's lab cell of this kind; returns its message id. */
async function labCell(kind = 1) {
  const imid = newImid();
  assert.equal((await choose(owner, answered(await owner.inline('cell')).results[kind - 1].id, imid)).result.outcome, 'born');
  return imid;
}
/** Someone's first cell, still an egg. */
let nextUser = 10000;
async function egg(u = h.user(nextUser++)) {
  const a = answered(await u.inline(cellQuery((await planet()).secret, u.id)));
  assert.equal(a.results.length, 1);
  const imid = newImid();
  assert.equal((await choose(u, a.results[0].id, imid)).result.outcome, 'born');
  return imid;
}
/** ... and opened by someone else. */
async function cell(u) {
  const imid = await egg(u);
  await press(h.user(nextUser++), imid);
  assert.ok((await row(imid)).hatched_at);
  return imid;
}
async function child(imid, u = h.user(nextUser++), { slot = 0, opener = h.user(nextUser++) } = {}) {
  const a = answered(await u.inline(await ref(imid)));
  assert.equal(a.results.length, 3);
  const kid = newImid();
  assert.equal((await choose(u, a.results[slot].id, kid)).result.outcome, 'born');
  if (opener) await press(opener, kid);
  return kid;
}

await scenario('before the owner starts the bot, inline queries offer nothing and write nothing', async () => {
  assert.deepEqual(answered(await owner.inline('cell')).results, []);
  assert.equal(await count('core_kv'), 0);
});

await owner.send('/start');

await scenario('a new planet is closed: no first cells, a clear word about it, but the lab works; the owner opens it', async () => {
  const u = h.user(5);
  const s = lastScreen((await u.send('/start')).calls);
  assert.ok(s.text.includes(fa('closed')));
  assert.ok(!s.buttons.flat().includes(fa('btn_first')));
  const a = answered(await u.inline(cellQuery((await planet()).secret, 5)));
  assert.deepEqual(a.results, []);
  assert.ok(!Object.values(await db.get(sql`SELECT * FROM life_species WHERE id = 1`)).includes(undefined));
  await labCell(1);
  assert.equal(toast((await u.press('open:1')).calls), fa('not_owner'));
  assert.ok(lastScreen((await owner.send('/planet')).calls).text.includes(fa('pl_paused')));
  assert.ok(lastScreen((await owner.press('open:1')).calls).text.includes(fa('pl_open')));
  const open = lastScreen((await u.send('/start')).calls);
  assert.ok(open.buttons.flat().includes(fa('btn_first')));
  assert.ok(open.data.flat().length && !open.text.includes(fa('closed')));
});

await scenario('typing writes nothing; offers are stable; made-up queries get nothing', async () => {
  const tables = ['core_kv', 'life_creatures', 'core_users', 'life_days', 'life_people', 'mother_hub'];
  const before = [];
  for (const x of tables) before.push(await count(x));
  const q = cellQuery((await planet()).secret, 11);
  const u = h.user(11);
  const a = answered(await u.inline(q));
  assert.deepEqual(a.results, answered(await u.inline(q)).results);
  assert.ok(a.results.every((r) => r.id.length <= 64 && r.reply_markup.inline_keyboard[0][0].callback_data === r.id));
  for (const text of ['', 'cell', 'k1-00000000', q.replace(/.$/, 'x'), "'; DROP TABLE life_creatures; --", 'سلام']) {
    const r = answered(await u.inline(text));
    assert.deepEqual(r.results, [], text);
    assert.ok(r.button.start_parameter);
  }
  assert.deepEqual(answered(await h.user(12).inline(q)).results, [], "someone else's first-cell query");
  const after = [];
  for (const x of tables) after.push(await count(x));
  assert.deepEqual(after, before);
});

await scenario('a first cell: born as an egg, one per person, its sender only in life_links', async () => {
  const u = h.user(20);
  const imid = await egg(u);
  const r = await row(imid);
  assert.equal(r.gen, 1);
  assert.equal(r.hatched_at, null);
  assert.ok(!Object.keys(r).some((k) => /user|chat|sender/.test(k)));
  assert.equal(r.dies_at, r.born_at + 48 * HOUR);
  const a = answered(await u.inline(cellQuery((await planet()).secret, 20)));
  assert.deepEqual(a.results, []);
  assert.ok(a.button.text.includes(fa('inline_had').replace('\u200F', '')));
  assert.equal(queue.length, 1, 'exactly one background run is queued');
});

await scenario('an egg: the sender cannot open it, anyone else can, and opening is their touch', async () => {
  const u = h.user(21);
  const imid = await egg(u);
  let out = await press(u, imid);
  assert.equal(toast(out.calls), fa('own_egg'));
  assert.equal((await row(imid)).hatched_at, null);
  out = await press(h.user(22), imid);
  assert.equal(toast(out.calls), fa('hatched'));
  const r = await row(imid);
  const tr = traits(r.genome);
  assert.equal(r.dies_at, Math.min(r.hatched_at + tr.cap, r.hatched_at + tr.base + tr.touch));
  assert.ok(lastEdit(out, imid).params.text.includes(pre(draw(r.genome, 'baby', sleep(r.genome, h.nowSec()).asleep))));
  assert.equal(lastEdit(out, imid).params.reply_markup.inline_keyboard.length, 2);
  assert.equal(toast((await press(h.user(22), imid)).calls), fa('touched_again'));
  assert.notEqual(toast((await press(u, imid)).calls), fa('touched_again'), 'once it is open its sender may touch it too');
  assert.equal(await touches(r.id), 2);
});

await scenario('an egg nobody opens in 48 hours dies, counts for nothing, and its sender may try once more', async () => {
  const u = h.user(23);
  const imid = await egg(u);
  const out = await live(48 * HOUR + 60);
  assert.ok(lastEdit(out, imid).params.text.includes(fa('unborn')));
  assert.equal(toast((await press(h.user(24), imid)).calls), fa('unborn'));
  assert.equal((await row(imid)).hatched_at, null);
  await egg(u);
});

await scenario('the same birth again (chosen twice, then the old button) changes nothing', async () => {
  const u = h.user(30);
  const offer = answered(await u.inline(cellQuery((await planet()).secret, 30))).results[0].id;
  const imid = newImid();
  await choose(u, offer, imid);
  assert.equal((await choose(u, offer, imid)).result.outcome, 'already');
  await press(h.user(31), imid, offer);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE imid = ${imid}`)).c), 1);
  assert.equal((await choose(u, offer, newImid())).result.outcome, 'unborn', 'an open offer list cannot make a second first cell');
  assert.equal(Number((await db.get(sql`SELECT n FROM life_days WHERE key LIKE '%:30'`)).n), 1);
});

await scenario('birth without chosen_inline_result: the first press completes it; by the sender it stays an egg', async () => {
  const u = h.user(32);
  let offer = answered(await u.inline(cellQuery((await planet()).secret, 32))).results[0].id;
  const imid = newImid();
  assert.equal(toast((await press(h.user(33), imid, offer)).calls), fa('hatched'));
  const r = await row(imid);
  assert.deepEqual(await db.all(sql`SELECT role FROM life_links WHERE creature_id = ${r.id} AND user_id = 32`), [], 'the sender is not known yet');
  const copy = newImid(); // a forwarded copy of that unborn message
  assert.equal(toast((await press(h.user(33), copy, offer)).calls), fa('copy'));
  assert.equal(await row(copy), null);
  assert.equal((await choose(u, offer, imid)).result.outcome, 'already');
  assert.equal((await db.all(sql`SELECT role FROM life_links WHERE creature_id = ${r.id} AND user_id = 32 AND role = 's'`)).length, 1);
  const v = h.user(34);
  offer = answered(await v.inline(cellQuery((await planet()).secret, 34))).results[0].id;
  const own = newImid();
  assert.equal(toast((await press(v, own, offer)).calls), fa('own_egg'));
  assert.equal((await row(own)).hatched_at, null);
});

await scenario('chosen_inline_result and presses at the same moment make one creature', async () => {
  const u = h.user(35);
  const offer = answered(await u.inline(cellQuery((await planet()).secret, 35))).results[0].id;
  const imid = newImid();
  await Promise.all([choose(u, offer, imid), press(h.user(36), imid, offer), press(h.user(37), imid, offer)]);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE imid = ${imid}`)).c), 1);
  assert.equal(await touches((await row(imid)).id), 2);
});

await scenario("tampered births are refused: a changed offer, someone else's offer, no message id, invented buttons", async () => {
  const u = h.user(38);
  const offer = answered(await u.inline(cellQuery((await planet()).secret, 38))).results[0].id;
  const n = await count('life_creatures');
  assert.equal((await choose(u, offer.replace(/.$/, (c) => (c === '0' ? '1' : '0')), newImid())).result.outcome, 'not_ours');
  assert.equal((await choose(h.user(39), offer, newImid())).result.outcome, 'not_ours');
  assert.equal((await choose(u, offer, null)).result.outcome, 'no_message_id');
  for (const data of ['t', 'b:0:1:1:0000000000:0000000000', 'zzz', '~a']) assert.equal(toast((await press(h.user(39), newImid(), data)).calls), fa('copy'), data);
  assert.equal(await count('life_creatures'), n);
});

await scenario('three different children; the child sent is exactly the one shown', async () => {
  const imid = await cell();
  const u = h.user(40);
  const a = answered(await u.inline(await ref(imid)));
  assert.equal(new Set(a.results.map((r) => r.id)).size, 3);
  assert.deepEqual(a.results, answered(await u.inline(await ref(imid))).results);
  const kid = newImid();
  await choose(u, a.results[1].id, kid);
  const r = await row(kid);
  assert.equal(face(r.genome), a.results[1].title);
  assert.equal(r.gen, 2);
  assert.equal(Number(r.parent_id), Number((await row(imid)).id));
  const other = answered(await h.user(41).inline(await ref(imid)));
  assert.notDeepEqual(other.results.map((x) => x.id), a.results.map((x) => x.id), 'another sender, other children');
});

await scenario('limits: three children per person and parent, the brood of the parent, twenty births a day', async () => {
  const imid = await cell();
  await db.run(sql`UPDATE life_creatures SET genome = '00000000000i0', base_at = ${h.nowSec() + 9 * DAY}, cap_at = ${h.nowSec() + 9 * DAY}, dies_at = ${h.nowSec() + 9 * DAY} WHERE imid = ${imid}`);
  await db.run(sql`UPDATE life_creatures SET genome = '0000000000zi0' WHERE imid = ${imid}`); // eight children
  assert.equal((await byImid(imid)).brood, 8);
  const u = h.user(42);
  const first = answered(await u.inline(await ref(imid)));
  for (let i = 0; i < 3; i += 1) await child(imid, u);
  const none = answered(await u.inline(await ref(imid)));
  assert.deepEqual(none.results, []);
  assert.equal(none.button.text, fa('inline_limit').replace('\u200F', ''));
  for (const r of first.results) assert.equal((await choose(u, r.id, newImid())).result.outcome, 'unborn', 'an old list sent again');
  for (let i = 0; i < 5; i += 1) await child(imid);
  assert.equal((await byImid(imid)).kids, 8);
  assert.deepEqual(answered(await h.user(43).inline(await ref(imid))).results, []);
  await live(5);
  const shown = callsOf(h.tg.state.calls, 'editMessageText').filter((c) => c.params.inline_message_id === imid).at(-1);
  assert.equal(shown.params.reply_markup.inline_keyboard.length, 1, 'the child button is gone');
  const v = h.user(44);
  const parent = await cell();
  const list = answered(await v.inline(await ref(parent)));
  await db.run(sql`INSERT INTO life_days (key, n) VALUES (${`${Math.floor(h.nowSec() / DAY)}:44`}, 20)`);
  assert.deepEqual(answered(await v.inline(await ref(parent))).results, []);
  assert.equal((await choose(v, list.results[0].id, newImid())).result.outcome, 'unborn');
});

await scenario('eight people at once cannot take more children than the parent may have', async () => {
  const imid = await cell();
  const { brood } = await byImid(imid);
  const lists = [];
  for (let i = 0; i < 10; i += 1) {
    const u = h.user(nextUser++);
    lists.push([u, answered(await u.inline(await ref(imid))).results[0].id]);
  }
  const out = await Promise.all(lists.map(([u, id]) => choose(u, id, newImid())));
  assert.equal(out.filter((o) => o.result.outcome === 'born').length, brood);
});

await scenario('touch: once per person, by the gene, half in its sleep, never past the cap', async () => {
  const imid = await cell();
  let r = await row(imid);
  const tr = traits(r.genome);
  const nap = sleep(r.genome, h.nowSec());
  h.advance(nap.asleep ? nap.until - h.nowSec() : 0);
  let out = await press(h.user(50), imid);
  let after = await row(imid);
  assert.equal(after.dies_at, Math.min(r.cap_at, r.dies_at + tr.touch));
  assert.equal(edits(out, imid).length, 1);
  out = await press(h.user(50), imid);
  assert.equal(toast(out.calls), fa('touched_again'));
  assert.equal(edits(out, imid).length, 0, 'nothing changed, so no edit');
  h.advance(sleep(r.genome, h.nowSec()).until - h.nowSec());
  if (after.dies_at > h.nowSec()) {
    r = after;
    await press(h.user(51), imid);
    after = await row(imid);
    assert.equal(after.dies_at, Math.min(r.cap_at, r.dies_at + tr.touch / 2));
  }
  for (let id = 52; id < 90; id += 1) out = await press(h.user(id), imid);
  assert.equal(toast(out.calls), fa('touched_full'));
  assert.equal((await row(imid)).dies_at, r.cap_at);
  assert.ok(!(await db.get(sql`SELECT id FROM core_users WHERE id = 50`)), 'people who only touch are not added to the bot\'s users');
});

await scenario('simultaneous touches: every person counts once and the message ends up right', async () => {
  const imid = await cell();
  const a = await row(imid);
  await Promise.all([91, 92, 93, 91, 92, 93, 94].map((id) => press(h.user(id), imid)));
  assert.equal(await touches(a.id), 5);
  const gain = (await db.get(sql`SELECT SUM(gain) AS s FROM life_links WHERE creature_id = ${a.id}`)).s;
  assert.equal((await row(imid)).dies_at, Math.min(a.cap_at, a.base_at + gain));
  await live(5);
  const { render } = await import('../tgcloud/lib/body.js');
  const p = await planet();
  const cr = await byImid(imid);
  const shown = callsOf(h.tg.state.calls, 'editMessageText').filter((c) => c.params.inline_message_id === imid).at(-1).params.text;
  assert.equal(shown, render(cr, h.nowSec(), { query: p.ref(cr.id), me: p.me, thrifty: false }).text);
});

await scenario('two people opening one egg at the same moment: it hatches once, both count', async () => {
  const imid = await egg();
  const outs = await Promise.all([press(h.user(95), imid), press(h.user(96), imid)]);
  assert.equal(outs.length, 2);
  assert.ok((await row(imid)).hatched_at);
  assert.equal(await touches((await row(imid)).id), 2);
});

await scenario('death: at its second, by the clock alone; the dead accept no touch and no child', async () => {
  const imid = await cell();
  const r = await row(imid);
  const u = h.user(100);
  const offer = answered(await u.inline(await ref(imid))).results[0].id;
  const waiting = await child(imid, h.user(101), { opener: null }); // an egg that outlives its parent
  h.advance(r.dies_at - h.nowSec()); // exactly the moment of death; no task has run yet
  const out = await press(u, imid);
  assert.equal(toast(out.calls), fa('dead'));
  assert.ok(lastEdit(out, imid).params.text.includes(pre(draw(r.genome, 'fossil'))));
  assert.equal(await touches(r.id), 1);
  assert.deepEqual(answered(await u.inline(await ref(imid))).results, []);
  const a = newImid();
  assert.equal((await choose(u, offer, a)).result.outcome, 'unborn');
  const b = newImid();
  assert.equal(toast((await press(u, b, offer)).calls), fa('unborn'));
  assert.equal(await row(a), null);
  assert.equal(await row(b), null);
  if ((await row(waiting)).dies_at > h.nowSec()) assert.equal(toast((await press(h.user(102), waiting)).calls), fa('hatched'), 'the egg may still hatch');
});

await scenario("a fossil's button opens its pedigree in the bot, and there is nothing else to press", async () => {
  const imid = await cell();
  const out = await live(15 * DAY);
  const kb = lastEdit(out, imid).params.reply_markup.inline_keyboard.flat();
  assert.equal(kb.length, 1);
  const pressed = await press(h.user(103), imid, kb[0].callback_data);
  const url = callsOf(pressed.calls, 'answerCallbackQuery')[0].params.url;
  assert.match(url, /^https:\/\/t\.me\/core_test_bot\?start=k[0-9a-z]+-[0-9a-f]{8}$/);
  const s = lastScreen((await h.user(103).send(`/start ${url.split('start=')[1]}`)).calls);
  assert.ok(s.text.includes(fa('ped_title')));
  assert.ok(s.text.includes(fossilEyes((await row(imid)).genome).replace(/</g, '&lt;').replace(/>/g, '&gt;')));
  assert.equal(callsOf((await press(h.user(103), imid, 'f:k1-00000000')).calls, 'answerCallbackQuery')[0].params.url, undefined);
});

await scenario('the bot wakes up by itself: hatched to dead without any update, with few edits', async () => {
  const imid = await cell();
  const r = await row(imid);
  const out = await live(r.dies_at - h.nowSec() + 60);
  assert.ok(lastEdit(out, imid).params.text.includes(pre(draw(r.genome, 'fossil'))));
  assert.ok(edits(out, imid).length <= 16 + (4 * (r.dies_at - r.hatched_at)) / DAY, `${edits(out, imid).length} edits`);
  assert.ok(queue.length <= 1, 'one chain of background runs');
});

await scenario('a deleted message is not edited again', async () => {
  const imid = await cell();
  h.tg.failNext('editMessageText', { error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' });
  await press(h.user(110), imid);
  assert.equal((await row(imid)).gone, 1);
  const out = await live(DAY);
  assert.equal(edits(out, imid).length, 0);
});

await scenario('429: nothing is edited until Telegram allows it, touches still count, then the message catches up', async () => {
  await live(20 * DAY);
  const imid = await cell();
  h.tg.failNext('editMessageText', { error_code: 429, description: 'Too Many Requests: retry after 40', parameters: { retry_after: 40 } });
  await press(h.user(111), imid);
  assert.equal(edits(await press(h.user(112), imid), imid).length, 0);
  assert.equal(await touches((await row(imid)).id), 3);
  assert.equal(edits(await live(30), imid).length, 0);
  assert.equal(edits(await live(30), imid).length, 1);
});

await scenario('"message is not modified" is fine; another refusal is tried three times and then left', async () => {
  const imid = await cell();
  h.tg.failNext('editMessageText', { error_code: 400, description: 'Bad Request: message is not modified: same content' });
  await press(h.user(113), imid);
  assert.equal((await row(imid)).fails, 0);
  for (let i = 1; i <= 3; i += 1) {
    h.tg.failNext('editMessageText', { error_code: 403, description: 'Forbidden: something else' });
    await db.run(sql`UPDATE life_creatures SET next_at = ${h.nowSec() + DAY} WHERE next_at IS NOT NULL`);
    await db.run(sql`UPDATE life_creatures SET drawn = NULL, next_at = ${h.nowSec()} WHERE imid = ${imid}`);
    await jobs.tick({ at: (await db.get(sql`SELECT value FROM core_kv WHERE key = 'life:tick'`)).value });
  }
  const r = await row(imid);
  assert.equal(r.fails, 3);
  assert.equal(r.next_at, null);
});

await scenario('days without updates and a lost background run: the next update repairs the chain', async () => {
  const imid = await cell();
  queue.length = 0; // the platform lost the run
  h.advance(15 * DAY);
  assert.equal(toast((await press(h.user(114), imid)).calls), fa('dead'));
  assert.equal(queue.length, 1);
  await live(MIN);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE gone = 0 AND next_at <= ${h.nowSec() - MIN}`)).c), 0);
});

await scenario('the mother bot: banned people and maintenance; forced join never stops a touch', async () => {
  const imid = await cell();
  const u = h.user(115);
  const base = await touches((await row(imid)).id);
  await h.hub.post('ban', { u: [115], until: 0 });
  assert.equal(toast((await press(u, imid)).calls), fa('gate_ban'));
  assert.deepEqual(answered(await u.inline(await ref(imid))).results, []);
  await assert.rejects(endpoints.tree({}, { initData: { user: { id: 115 } } }));
  await h.hub.post('unban', { u: [115] });
  await h.hub.post('cfg', { v: 1, mode: 'closed', join: [] });
  assert.equal(toast((await press(u, imid)).calls), fa('gate_closed'));
  assert.equal(await touches((await row(imid)).id), base);
  const chan = h.tg.addChat('must_join', { title: 'Must' });
  await h.hub.post('cfg', { v: 2, join: [{ id: chan.id, u: 'must_join', t: 'Must', inv: null }] });
  await press(u, imid);
  assert.equal(await touches((await row(imid)).id), base + 1);
  await child(imid);
  assert.ok(!lastScreen((await u.send('/start')).calls).text.includes('Wanger Life'), 'the private chat asks to join');
  await assert.rejects(endpoints.tree({}, { initData: { user: { id: 115 } } }), /join/);
  await h.hub.post('cfg', { v: 3, join: [] });
});

await scenario('a paused planet: no births by any road, the living go on', async () => {
  const imid = await cell();
  const u = h.user(116);
  const offer = answered(await u.inline(await ref(imid))).results[0].id;
  await owner.press('open:0');
  assert.deepEqual(answered(await u.inline(await ref(imid))).results, []);
  assert.equal((await choose(u, offer, newImid())).result.outcome, 'unborn');
  assert.equal(toast((await press(u, newImid(), offer)).calls), fa('closed'));
  const before = await touches((await row(imid)).id);
  await press(u, imid);
  assert.equal(await touches((await row(imid)).id), before + 1);
  await owner.press('open:1');
});

// ---------- history ----------

await scenario('descendants count for every ancestor, only once they hatch', async () => {
  const a = await cell();
  const b = await child(a);
  const c = await child(b);
  await child(c, undefined, { opener: null });
  assert.deepEqual([(await row(a)).kin, (await row(b)).kin, (await row(c)).kin], [2, 1, 0]);
  assert.deepEqual([(await row(a)).deepest, (await row(b)).deepest, (await row(c)).deepest], [3, 3, 3]);
  const s = lastScreen((await h.user(120).press(`p:${await ref(c)}`)).calls);
  assert.equal((s.text.match(/<code>/g) || []).length, 3, 'the path from the first cell');
  assert.ok(!/1000\d/.test(s.text), 'no person on it');
});

await scenario('my creatures: what I sent, and nothing else', async () => {
  const u = h.user(121);
  const a = await cell(u);
  await child(a);
  const s = lastScreen((await u.press('mine')).calls);
  assert.equal((s.text.match(/<code>/g) || []).length, 1);
  assert.ok(s.text.includes(fa('mine_line', { gen: '۱', kin: '۱', deep: '۱' }).replace('\u200F', '')));
  assert.ok(lastScreen((await h.user(122).press('mine')).calls).text.includes(fa('mine_none').replace('\u200F', '')));
});

let speciesId;
const finder = h.user(130);
await scenario('a species arises by itself: 20 hatched members far from the prototype, opened by 10 people; once', async () => {
  await finder.send('/start');
  await finder.press('news:1');
  const a = await cell(finder);
  const far = 'zziizzizz0z0z';
  await db.run(sql`UPDATE life_creatures SET genome = ${far}, base_at = ${h.nowSec() + 9 * DAY}, cap_at = ${h.nowSec() + 9 * DAY}, dies_at = ${h.nowSec() + 9 * DAY} WHERE imid = ${a}`);
  let parent = a;
  const first = await child(a, finder);
  const root = await row(first);
  assert.equal(Number(root.branch_id), Number(root.id), 'the first stray begins a branch');
  parent = first;
  for (let i = 2; i <= 19; i += 1) {
    await db.run(sql`UPDATE life_creatures SET genome = ${far} WHERE imid = ${parent}`);
    parent = await child(parent, undefined, { opener: h.user(200 + (i % 9)) });
  }
  assert.equal(await count('life_species'), 1);
  await db.run(sql`UPDATE life_creatures SET genome = ${far} WHERE imid = ${parent}`);
  const last = await child(parent, undefined, { opener: h.user(209) });
  const s = await db.get(sql`SELECT * FROM life_species WHERE root_id = ${root.id}`);
  assert.ok(s, 'the species is there');
  speciesId = Number(s.id);
  assert.equal(Number(s.finder_id), 130);
  assert.equal(Number((await row(last)).species_id), speciesId);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE species_id = ${speciesId}`)).c), 20);
  assert.equal(await count('life_branch_people'), 0);
  const told = callsOf(h.tg.state.calls, 'sendMessage').filter((c) => Number(c.params.chat_id) === 130).at(-1);
  assert.ok(told.params.text.includes(s.latin));
  assert.equal(Number((await row(a)).species_id), 1);
});

await scenario('naming: only its finder, once, through the sieve, with consent for their own name, after the owner agrees', async () => {
  let s = lastScreen((await h.user(131).press(`s:${speciesId}`)).calls);
  assert.ok(!s.buttons.flat().includes(fa('btn_name')));
  assert.equal(toast((await h.user(131).press(`nm:${speciesId}`)).calls), fa('expired'));
  s = lastScreen((await finder.press(`s:${speciesId}`)).calls);
  assert.ok(s.buttons.flat().includes(fa('btn_name')));
  await finder.press(`nm:${speciesId}`);
  assert.equal(lastScreen((await finder.send('<b>x</b>')).calls).text, fa('name_bad'));
  s = lastScreen((await finder.send('چشم‌قشنگ')).calls);
  assert.ok(s.text.includes('چشم‌قشنگ'));
  const out = await finder.press('nw:1');
  assert.ok(callsOf(out.calls, 'sendMessage').some((c) => Number(c.params.chat_id) === OWNER && c.params.text.includes('چشم‌قشنگ')));
  assert.ok(!lastScreen((await h.user(131).press(`s:${speciesId}`)).calls).text.includes('چشم‌قشنگ'), 'not public yet');
  assert.equal(toast((await finder.press('nw:1')).calls), fa('expired'));
  assert.equal(toast((await finder.press(`nok:${speciesId}`)).calls), fa('not_owner'));
  assert.ok(lastScreen((await owner.press('names')).calls).buttons.flat().includes('چشم‌قشنگ'));
  await owner.press(`nok:${speciesId}`);
  s = lastScreen((await h.user(131).press(`s:${speciesId}`)).calls);
  assert.ok(s.text.includes('چشم‌قشنگ') && s.text.includes('User130'));
  assert.equal(toast((await finder.press(`nm:${speciesId}`)).calls), fa('expired'), 'named once');
  await owner.press(`nno:${speciesId}`); // the owner removes a bad name
  assert.ok(!lastScreen((await h.user(131).press(`s:${speciesId}`)).calls).text.includes('چشم‌قشنگ'));
});

await scenario('museum pages, strange mutations, and pages with made-up numbers', async () => {
  const u = h.user(131);
  await db.run(sql`UPDATE life_creatures SET leap = 340 WHERE id = (SELECT MAX(id) FROM life_creatures WHERE hatched_at IS NOT NULL)`);
  assert.ok(lastScreen((await u.press('mus')).calls).text.includes('۲'));
  assert.equal(lastScreen((await u.press('sl:0')).calls).buttons.length, 3);
  assert.ok(lastScreen((await u.press('sx:0')).calls).text.includes(fa('mus_none')));
  assert.ok(lastScreen((await u.press('odd')).calls).text.includes('<code>'));
  for (const d of ['mine:-5', 'mine:x', 'sl:999999', 's:0', 's:zz', 'p:zz', 'p', 'nm:', 'nw:1', 'sx:-1']) await u.press(d);
});

await scenario('extinction is recorded with its date, its last member and its lifetime; its finder hears at most one piece of news a week', async () => {
  const before = callsOf(h.tg.state.calls, 'sendMessage').filter((c) => Number(c.params.chat_id) === 130).length;
  await db.run(sql`UPDATE life_people SET news_at = 0 WHERE user_id = 130`); // the last news was long ago
  await live(16 * DAY);
  const s = await db.get(sql`SELECT * FROM life_species WHERE id = ${speciesId}`);
  const last = await db.get(sql`SELECT id, dies_at FROM life_creatures WHERE species_id = ${speciesId} ORDER BY dies_at DESC LIMIT 1`);
  assert.equal(s.extinct_at, last.dies_at);
  assert.equal(s.last_id, last.id);
  assert.equal((await db.get(sql`SELECT extinct_at FROM life_species WHERE id = 1`)).extinct_at, null);
  assert.equal(callsOf(h.tg.state.calls, 'sendMessage').filter((c) => Number(c.params.chat_id) === 130).length, before + 1);
  assert.ok(lastScreen((await h.user(131).press(`s:${speciesId}`)).calls).buttons.flat().includes(fa('btn_last')));
  const { tell } = await import('../tgcloud/lib/species.js');
  await db.run(sql`UPDATE life_people SET news_at = ${h.nowSec() - 8 * DAY} WHERE user_id = 130`);
  assert.equal(await tell({ trace: [] }, 130, h.nowSec(), 'news_kin', { n: 1000 }), true);
  assert.equal(await tell({ trace: [] }, 130, h.nowSec(), 'news_kin', { n: 1000 }), false, 'one a week');
  assert.equal(await tell({ trace: [] }, 131, h.nowSec(), 'news_kin', { n: 1000 }), false, 'off by default');
});

await scenario('erasing myself: every tie is gone, creatures live on unchanged, no second first cell', async () => {
  const u = h.user(140);
  await u.send('/start');
  const imid = await cell(u);
  const other = await cell();
  await press(u, other);
  const life = (await row(other)).dies_at;
  const s = lastScreen((await u.press('erase')).calls);
  assert.equal(s.text, fa('erase_ask'));
  assert.ok(lastScreen((await u.press('erase:1')).calls).text.includes(fa('erase_done')));
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_links WHERE user_id = 140`)).c), 0);
  assert.equal((await row(imid)).bkey, '');
  assert.ok((await row(imid)).hatched_at);
  await press(h.user(141), other);
  assert.ok((await row(other)).dies_at >= life, 'its touch still counts');
  assert.deepEqual(answered(await u.inline(cellQuery((await planet()).secret, 140))).results, []);
  assert.ok(lastScreen((await u.press('erase:1')).calls).text.includes(fa('erase_wait')));
});

await scenario('a forbidden look is never offered again; the living keep it; it can be allowed again', async () => {
  const imid = await cell();
  const r = ref(imid);
  await owner.press(`ban:${await r}`);
  assert.equal((await planet()).banned.length, 0, 'asks first');
  await owner.press(`ban:${await r}:1`);
  const { banned } = await planet();
  assert.deepEqual(banned, [lookKey((await row(imid)).genome)]);
  const { offspring, tagOf } = await import('../tgcloud/lib/birth.js');
  const p = await planet();
  const cr = await byImid(imid);
  for (let i = 0; i < 60; i += 1) {
    const u = h.user(nextUser++);
    const a = answered(await u.inline(await r));
    const kids = offspring(p, cr, tagOf(p.secret, u.id, cr.id), 1);
    assert.deepEqual(a.results.map((x) => x.title), kids.map((k) => face(k.genome)));
    assert.ok(kids.every((k) => lookKey(k.genome) !== banned[0]));
  }
  assert.equal(toast((await h.user(150).press(`ban:${await r}:1`)).calls), fa('not_owner'));
  assert.ok(lastScreen((await owner.press('bans')).calls).text.includes('<pre>'));
  await owner.press(`bans:${banned[0]}`);
  assert.equal((await planet()).banned.length, 0);
});

// ---------- running ----------

await scenario('packing: the long dead lose what only a message needs; the pedigree through them stays whole', async () => {
  const a = await cell();
  const b = await child(a);
  const c = await child(b);
  const [ida, idb, idc] = [(await row(a)).id, (await row(b)).id, (await row(c)).id];
  const lost = await egg();
  const lostId = (await row(lost)).id;
  const button = `f:${await ref(a)}`;
  await live(50 * DAY);
  for (const id of [ida, idb, idc]) assert.equal((await byId(id)).packed, true);
  assert.equal(await byId(lostId), null, 'an egg nobody opened leaves no trace');
  assert.equal(await row(a), null, 'the message id is forgotten');
  assert.equal(await touches(ida), 0);
  assert.ok(callsOf((await press(h.user(160), a, button)).calls, 'answerCallbackQuery')[0].params.url, 'its button still works');
  const s = lastScreen((await h.user(160).send(`/start ${refOf((await planet()).secret, idc)}`)).calls);
  assert.equal((s.text.match(/<code>/g) || []).length, 3);
  assert.equal(await count('life_days') <= 2, true);
});

await scenario('backup: the owner gets the species and the creatures as files, without people or message ids', async () => {
  const files = [];
  await cell();
  assert.equal(toast((await owner.press('export')).calls), fa('export_started'));
  assert.equal(toast((await h.user(161).press('export')).calls), fa('not_owner'));
  const job = queue.findIndex((x) => x.name === 'backup');
  let input = queue.splice(job, 1)[0].input;
  for (let i = 0; i < 5 && input; i += 1) {
    await exportPart(input, async (p) => files.push(p));
    const k = queue.findIndex((x) => x.name === 'backup');
    input = k < 0 ? null : queue.splice(k, 1)[0].input;
  }
  assert.equal(files.length, 2);
  assert.ok(files.every((f) => Number(f.chat_id) === OWNER));
  await assert.rejects(exportPart({ kind: 'species' }, async () => { throw new Error('no'); }), /backup part/);
  await exportPart({ kind: 'species', part: 1 }, async () => { throw Object.assign(new Error('x'), { code: 429, description: 'Too Many', parameters: { retry_after: 9 } }); });
  const again = queue.findIndex((x) => x.name === 'backup');
  assert.equal(queue.splice(again, 1)[0].at, h.nowSec() + 9);
});

await scenario('the Mini App: a connected tree, my own marked for me only, children and cards on demand', async () => {
  const u = h.user(170);
  const a = await cell(u);
  const b = await child(a);
  await cell(h.user(171));
  const ctx = (id) => ({ initData: { user: { id, language_code: 'en' } } });
  const d = await endpoints.tree({}, ctx(170));
  const ids = new Set(d.nodes.map((x) => x[0]));
  assert.ok(d.nodes.every((x) => x[1] === 0 || ids.has(x[1])));
  assert.deepEqual(d.nodes.filter((x) => x[8]).map((x) => x[0]), [(await row(a)).id]);
  assert.ok(!(await endpoints.tree({}, ctx(172))).nodes.some((x) => x[8]));
  assert.deepEqual((await endpoints.kids({ id: (await row(a)).id }, ctx(172))).nodes.map((x) => x[0]), [(await row(b)).id]);
  const card = await endpoints.one({ id: (await row(b)).id }, ctx(172));
  assert.ok(card.body && card.species && card.lines[0].includes('2'));
  for (const bad of [{}, { id: 'x' }, { id: -1 }, { id: 1e18 }]) {
    assert.deepEqual((await endpoints.kids(bad, ctx(172))).nodes, []);
    await assert.rejects(endpoints.one(bad, ctx(172)));
  }
  await assert.rejects(endpoints.tree({}, {}));
  assert.ok(!JSON.stringify(d).includes('IM'), 'no message ids');
});

await scenario('a crowded planet saves edits: only stage changes are drawn', async () => {
  await db.run(sql`INSERT OR REPLACE INTO core_kv (key, value) VALUES ('life:living', '9999999'), ('life:census_at', '99999999999')`);
  const imid = await cell();
  const r = await row(imid);
  const out = await live(r.dies_at - h.nowSec() + 60);
  assert.ok(edits(out, imid).length <= 4, `${edits(out, imid).length}`);
  await db.run(sql`DELETE FROM core_kv WHERE key IN ('life:living', 'life:census_at')`);
});

// ---------- the lab ----------

await scenario('the lab: quick death, timed edits on fossils too, outside the tree and the statistics', async () => {
  const quick = await labCell(4);
  const out = await live(6 * MIN);
  assert.ok(lastEdit(out, quick).params.text.includes(pre(draw((await row(quick)).genome, 'fossil'))));
  const imid = await labCell(2);
  const kid = await child(imid, undefined, { opener: null });
  assert.equal((await row(kid)).lab, 9);
  const { id } = await row(imid);
  const later = await live(8 * DAY);
  const probes = await db.all(sql`SELECT * FROM life_probes WHERE creature_id = ${id} ORDER BY step`);
  assert.deepEqual(probes.map((p) => p.ok), [1, 1, 1, 1]);
  assert.ok(lastEdit(later, imid).params.text.includes('1h · 24h · 49h · 7d'));
  assert.ok(lastScreen((await owner.send('/lab')).calls).text.includes('7d ✅'));
  assert.ok(!(await endpoints.tree({}, { initData: { user: { id: 1 } } })).nodes.some((x) => x[0] === id));
});

await scenario('the lab: speed test, bodies, feedback switch; nobody else gets in', async () => {
  const imid = await labCell(1);
  assert.equal(toast((await owner.press('speed')).calls), fa('speed_started'));
  assert.ok(edits(await live(5), imid).length >= 25);
  assert.equal((await db.get(sql`SELECT * FROM life_speed ORDER BY id DESC LIMIT 1`)).sent, 25);
  assert.equal(callsOf((await owner.press('shapes')).calls, 'sendMessage').length, 6);
  assert.ok(toast((await owner.press('setup:1')).calls).includes('BotFather')); // the mock doesn't know setMySettings
  for (const data of ['lab', 'speed', 'shapes', 'setup:0', 'planet', 'names', 'bans']) assert.equal(toast((await h.user(97).press(data)).calls), fa('not_owner'));
  assert.ok(!lastScreen((await h.user(97).send('/lab')).calls).text.includes('🔬 <b>'));
});

await scenario('if tasks do not work at all, updates still do the work, and the lab says so', async () => {
  queue.length = 0;
  broken.on = true;
  await db.run(sql`DELETE FROM core_kv WHERE key IN ('life:tick', 'life:tick_ran')`);
  const imid = await labCell(4);
  h.advance(6 * MIN);
  for (let i = 0; i < 8; i += 1) await press(h.user(91), 'none', 't');
  const shown = callsOf(h.tg.state.calls, 'editMessageText').filter((c) => c.params.inline_message_id === imid).at(-1).params.text;
  assert.ok(shown.includes(pre(draw((await row(imid)).genome, 'fossil'))));
  assert.ok(lastScreen((await owner.send('/lab')).calls).text.includes('TASK_NOT_FOUND'));
  broken.on = false;
});

await scenario('an error under a creature: a short toast, a report, and no private message', async () => {
  const imid = await cell();
  await db.run(sql`ALTER TABLE life_links RENAME TO life_links_away`);
  const out = await press(h.user(98), imid);
  await db.run(sql`ALTER TABLE life_links_away RENAME TO life_links`);
  assert.equal(toast(out.calls), fa('error'));
  assert.equal(callsOf(out.calls, 'sendMessage').length, 0);
}, { expectErrors: true });

await scenario('every message was well-formed HTML', async () => {
  assert.deepEqual(h.tg.state.calls.filter((c) => !c.result.ok && /parse entities/.test(c.result.description || '')).map((c) => c.params.text), []);
});

await h.close();
let failed = 0;
for (const r of results) {
  if (r.err) failed += 1;
  console.log(`${r.err ? '✗' : '✓'} ${r.name}${r.err ? `\n    ${String(r.err.stack || r.err).split('\n').slice(0, 7).join('\n    ')}` : ''}`);
}
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
if (failed) process.exit(1);
