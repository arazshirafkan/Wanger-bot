// End-to-end tests of the creatures: the real handlers and tasks against the emulated SDK and the mock Bot API.
import assert from 'node:assert/strict';
import { callsOf, createHarness, lastScreen, toast } from './core/harness.mjs';
import { db, sql } from './core/sdk/db.mjs';
import { broken, queue } from './tasks-sdk.mjs';

const dir = new URL('..', import.meta.url);
const load = async (rel) => (await import(new URL(`tgcloud/${rel}`, dir).href)).default;
const chosenHandler = await load('handlers/chosen_inline_result.js');
const jobs = { tick: await load('tasks/tick.js'), speed: await load('tasks/speed.js') };
const h = await createHarness(dir);
h.handlers.chosen_inline_result = chosenHandler;
const { t } = await import('../tgcloud/lib/core/i18n.js');
const { DAY, HOUR, MIN, MAX_CHILDREN } = await import('../tgcloud/lib/rules.js');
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

/** The owner sends a first cell of this kind; returns its message id. */
async function cell(kind = 1) {
  const offer = answered(await owner.inline('cell')).results[kind - 1].id;
  const imid = newImid();
  const out = await choose(owner, offer, imid);
  assert.equal(out.result.outcome, 'born');
  return imid;
}
const childQueryOf = async (imid) => {
  const r = await row(imid);
  const { childQuery, secret } = await import('../tgcloud/lib/birth.js');
  return childQuery(await secret(), Number(r.id));
};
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

await scenario('before the owner starts the bot, inline queries offer nothing and write nothing', async () => {
  const out = await owner.inline('cell');
  assert.deepEqual(answered(out).results, []);
  assert.equal(await count('core_kv'), 0);
});

await owner.send('/start');

await scenario('inline: the owner is offered cells, others only a way into the bot; typing writes nothing; offers are stable', async () => {
  const before = [await count('core_kv'), await count('life_creatures'), await count('core_users'), await count('mother_hub')];
  const a = answered(await owner.inline('cell'));
  const b = answered(await owner.inline('cell'));
  assert.equal(a.results.length, 5);
  assert.deepEqual(a.results, b.results);
  assert.ok(a.results.every((r) => r.id.length <= 64 && r.reply_markup.inline_keyboard[0][0].callback_data === r.id));
  const u = h.user(11);
  for (const text of ['', 'cell', 'k1-00000000', "'; DROP TABLE life_creatures; --", 'سلام']) {
    const r = answered(await u.inline(text));
    assert.deepEqual(r.results, [], text);
    assert.ok(r.button.start_parameter);
  }
  assert.deepEqual([await count('core_kv'), await count('life_creatures'), await count('core_users'), await count('mother_hub')], before);
});

let first;
await scenario('birth through chosen_inline_result: one creature, its message is edited, its sender only in life_links', async () => {
  first = await cell(1);
  const r = await row(first);
  assert.equal(r.via, 'chosen');
  assert.equal(r.gen, 1);
  assert.ok(r.drawn.includes('<pre>'));
  assert.ok(!Object.keys(r).some((k) => /user|chat|sender/.test(k)));
  assert.equal(await count('life_probes'), 4);
  assert.equal(queue.length, 1, 'exactly one background run is queued');
});

await scenario('the same birth again (chosen twice, then a press with the old button) changes nothing', async () => {
  const offer = answered(await owner.inline('cell')).results[0].id;
  const imid = newImid();
  await choose(owner, offer, imid);
  assert.equal((await choose(owner, offer, imid)).result.outcome, 'already');
  await press(h.user(12), imid, offer);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE imid = ${imid}`)).c), 1);
});

await scenario('birth without chosen_inline_result: the first press completes it and counts as a touch', async () => {
  const offer = answered(await owner.inline('cell')).results[1].id;
  const imid = newImid();
  const out = await press(h.user(13), imid, offer);
  const r = await row(imid);
  assert.equal(r.via, 'button');
  assert.equal(r.touches, 1);
  assert.equal(edits(out, imid).length, 1);
  assert.deepEqual(await db.all(sql`SELECT role FROM life_links WHERE creature_id = ${r.id} AND user_id = ${OWNER}`), [], 'the sender is not known yet');
  assert.equal((await choose(owner, offer, imid)).result.outcome, 'already');
  assert.equal((await db.all(sql`SELECT role FROM life_links WHERE creature_id = ${r.id} AND user_id = ${OWNER} AND role = 's'`)).length, 1);
  // A forwarded copy of that unborn message: the same button on another message.
  const copy = newImid();
  const again = await press(h.user(13), copy, offer);
  assert.equal(toast(again.calls), fa('copy'));
  assert.equal(await row(copy), null);
});

await scenario('chosen_inline_result and the first press at the same moment make one creature', async () => {
  const offer = answered(await owner.inline('cell')).results[0].id;
  const imid = newImid();
  await Promise.all([choose(owner, offer, imid), press(h.user(14), imid, offer), press(h.user(15), imid, offer)]);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE imid = ${imid}`)).c), 1);
  assert.equal((await row(imid)).touches, 2);
});

await scenario('tampered births are refused: a changed offer, someone else\'s offer, no message id', async () => {
  const offer = answered(await owner.inline('cell')).results[0].id;
  const n = await count('life_creatures');
  assert.equal((await choose(owner, offer.replace(/.$/, (c) => (c === '0' ? '1' : '0')), newImid())).result.outcome, 'not_ours');
  assert.equal((await choose(h.user(16), offer, newImid())).result.outcome, 'not_ours');
  assert.equal((await choose(owner, offer, null)).result.outcome, 'no_message_id');
  for (const data of ['t', 'f', 'b:0:1:1:0000000000:0000000000', 'zzz', '~a']) {
    const out = await press(h.user(16), newImid(), data);
    assert.equal(toast(out.calls), fa('copy'), data);
  }
  assert.equal(await count('life_creatures'), n);
});

await scenario('touch: once per person, adds life, never past the cap', async () => {
  const imid = await cell(1);
  const a = await row(imid);
  let out = await press(h.user(20), imid);
  assert.ok(toast(out.calls).includes('۱۲'));
  assert.equal(edits(out, imid).length, 1);
  assert.equal((await row(imid)).dies_at, a.dies_at + 12 * HOUR);
  out = await press(h.user(20), imid);
  assert.equal(toast(out.calls), fa('touched_again'));
  assert.equal(edits(out, imid).length, 0, 'nothing changed, so no edit');
  assert.equal((await row(imid)).touches, 1);
  for (let id = 21; id < 40; id += 1) out = await press(h.user(id), imid);
  assert.equal(toast(out.calls), fa('touched_full'));
  assert.equal((await row(imid)).dies_at, a.cap_at);
  assert.equal(await count('core_users'), 1, 'people who only touch are not added to the bot\'s users');
});

await scenario('simultaneous touches: every person counts once and the message ends up right', async () => {
  const imid = await cell(1);
  const a = await row(imid);
  const presses = [];
  for (const id of [41, 42, 43, 41, 42, 43, 44]) presses.push(press(h.user(id), imid));
  await Promise.all(presses);
  assert.equal((await row(imid)).touches, 4);
  assert.equal((await row(imid)).dies_at, a.base_at + 4 * 12 * HOUR);
  await live(5);
  const shown = callsOf(h.tg.state.calls, 'editMessageText').filter((c) => c.params.inline_message_id === imid).at(-1).params.text;
  assert.equal(shown, (await row(imid)).drawn);
});

await scenario('children: offered while the parent lives, at most three, one generation later', async () => {
  const imid = await cell(1);
  const q = await childQueryOf(imid);
  const u = h.user(50);
  for (let i = 1; i <= MAX_CHILDREN; i += 1) {
    const a = answered(await u.inline(q));
    assert.equal(a.results.length, 1);
    const child = newImid();
    assert.equal((await choose(u, a.results[0].id, child)).result.outcome, 'born');
    assert.equal((await row(child)).gen, 2);
    if (i === MAX_CHILDREN) {
      const extra = newImid(); // an offer list left open: the same offer sent once more
      const out = await choose(u, a.results[0].id, extra);
      assert.equal(out.result.outcome, 'unborn');
      assert.ok(lastEdit(out, extra).params.text.includes(fa('unborn')));
      assert.equal(lastEdit(out, extra).params.reply_markup.inline_keyboard.flat().length, 1);
      assert.equal(toast((await press(u, extra, 'x')).calls), fa('unborn'));
    }
  }
  const a = answered(await u.inline(q));
  assert.deepEqual(a.results, []);
  assert.ok(a.button.text);
});

await scenario('death: at its second, by the clock alone; the dead accept no touch and no child', async () => {
  const imid = await cell(4);
  const r = await row(imid);
  const u = h.user(60);
  const q = await childQueryOf(imid);
  const offer = answered(await u.inline(q)).results[0].id;
  h.advance(r.dies_at - h.nowSec()); // exactly the moment of death; no task has run yet
  assert.ok(!r.drawn.includes('x x'));
  const out = await press(u, imid);
  assert.equal(toast(out.calls), fa('dead'));
  assert.ok(lastEdit(out, imid).params.text.includes('x x'), 'the press turns the message into a fossil');
  assert.equal((await row(imid)).touches, 0);
  assert.deepEqual(answered(await u.inline(q)).results, []);
  const a = newImid();
  assert.equal((await choose(u, offer, a)).result.outcome, 'unborn');
  const b = newImid();
  assert.equal(toast((await press(u, b, offer)).calls), fa('unborn'));
  assert.equal(await row(a), null);
  assert.equal(await row(b), null);
  const later = await press(h.user(61), imid, 'f');
  assert.equal(edits(later, imid).length, 0, 'a drawn fossil is not edited again');
});

await scenario('a touch one second before death counts', async () => {
  const imid = await cell(4);
  const r = await row(imid);
  h.advance(r.dies_at - 1 - h.nowSec());
  await press(h.user(62), imid);
  assert.equal((await row(imid)).dies_at, r.dies_at + MIN);
});

await scenario('the bot wakes up by itself: ageing and death are drawn without any update', async () => {
  const imid = await cell(4);
  const out = await live(6 * MIN);
  assert.ok(lastEdit(out, imid).params.text.includes('x x'));
  assert.ok(edits(out, imid).length <= 5);
});

await scenario('timed edits: every probe runs by itself, on fossils too, and /lab reports them', async () => {
  const imid = await cell(2);
  const id = (await row(imid)).id;
  await live(8 * DAY);
  const probes = await db.all(sql`SELECT * FROM life_probes WHERE creature_id = ${id} ORDER BY step`);
  assert.deepEqual(probes.map((p) => p.ok), [1, 1, 1, 1]);
  assert.ok((await row(imid)).drawn.includes('1h · 24h · 49h · 7d'));
  const s = lastScreen((await owner.send('/lab')).calls);
  assert.ok(s.text.includes('7d ✅'));
  assert.ok(queue.length <= 1, 'still one chain of background runs');
});

await scenario('a deleted message is not edited again', async () => {
  const imid = await cell(5);
  h.tg.failNext('editMessageText', { error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' });
  await press(h.user(70), imid);
  assert.equal((await row(imid)).gone, 1);
  const out = await live(8 * DAY);
  assert.equal(edits(out, imid).length, 0);
  assert.equal(edits(await press(h.user(71), imid), imid).length, 1, 'a press proves the message is still there');
});

await scenario('a deleted message found by a probe: the rest are skipped', async () => {
  const imid = await cell(5);
  const { id } = await row(imid);
  await live(HOUR - 60);
  const due = await db.get(sql`SELECT due_at FROM life_probes WHERE creature_id = ${id} AND step = 0`);
  await db.run(sql`UPDATE life_creatures SET next_at = NULL`);
  h.advance(due.due_at - h.nowSec());
  h.tg.failNext('editMessageText', { error_code: 400, description: 'Bad Request: message to edit not found' });
  await owner.send('/lab');
  const probes = await db.all(sql`SELECT ok, err FROM life_probes WHERE creature_id = ${id} ORDER BY step`);
  assert.deepEqual(probes.map((p) => p.ok), [0, 0, 0, 0]);
  assert.equal(probes[3].err, 'skipped');
});

await scenario('429: nothing is edited until Telegram allows it, touches still count, then the message catches up', async () => {
  await live(DAY);
  const imid = await cell(1);
  h.tg.failNext('editMessageText', { error_code: 429, description: 'Too Many Requests: retry after 40', parameters: { retry_after: 40 } });
  await press(h.user(80), imid);
  const out = await press(h.user(81), imid);
  assert.equal(edits(out, imid).length, 0);
  assert.ok(toast(out.calls).includes('۱۲'));
  assert.equal((await row(imid)).touches, 2);
  const quiet = await live(30);
  assert.equal(edits(quiet, imid).length, 0);
  const later = await live(30);
  assert.equal(edits(later, imid).length, 1);
});

await scenario('"message is not modified" is fine; another refusal is tried three times and then left', async () => {
  const imid = await cell(1);
  h.tg.failNext('editMessageText', { error_code: 400, description: 'Bad Request: message is not modified: same content' });
  await press(h.user(82), imid);
  assert.equal((await row(imid)).fails, 0);
  await db.run(sql`DELETE FROM life_probes WHERE creature_id = ${(await row(imid)).id}`);
  for (let i = 1; i <= 3; i += 1) {
    h.tg.failNext('editMessageText', { error_code: 403, description: 'Forbidden: something else' });
    await db.run(sql`UPDATE life_creatures SET drawn = NULL, next_at = ${h.nowSec()} WHERE imid = ${imid}`);
    await jobs.tick({ at: (await db.get(sql`SELECT value FROM core_kv WHERE key = 'life:tick'`)).value });
  }
  const r = await row(imid);
  assert.equal(r.fails, 3);
  assert.equal(r.next_at, null);
});

await scenario('days without updates and a lost background run: the next update repairs the chain', async () => {
  const imid = await cell(1);
  queue.length = 0; // the platform lost the run
  h.advance(5 * DAY);
  const out = await press(h.user(90), imid);
  assert.equal(toast(out.calls), fa('dead'));
  assert.equal(queue.length, 1);
  await live(MIN);
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE gone = 0 AND next_at <= ${h.nowSec() - MIN}`)).c), 0);
});

await scenario('if tasks do not work at all, updates still do the work, and the lab says so', async () => {
  queue.length = 0;
  broken.on = true;
  await db.run(sql`DELETE FROM core_kv WHERE key IN ('life:tick', 'life:tick_ran')`);
  const imid = await cell(4);
  h.advance(6 * MIN);
  let drawn = '';
  for (let i = 0; i < 5; i += 1) await press(h.user(91), 'none', 't');
  drawn = (await row(imid)).drawn;
  assert.ok(drawn.includes('x x'));
  assert.ok(lastScreen((await owner.send('/lab')).calls).text.includes('TASK_NOT_FOUND'));
  broken.on = false;
});

await scenario('the mother bot: banned people cannot touch or be offered children; maintenance stops everyone but the owner', async () => {
  const imid = await cell(1);
  const u = h.user(95);
  await h.hub.post('ban', { u: [95], until: 0 });
  assert.equal(toast((await press(u, imid)).calls), fa('gate_ban'));
  assert.deepEqual(answered(await u.inline(await childQueryOf(imid))).results, []);
  await h.hub.post('unban', { u: [95] });
  await h.hub.post('cfg', { v: 1, mode: 'closed', join: [] });
  assert.equal(toast((await press(u, imid)).calls), fa('gate_closed'));
  assert.equal((await row(imid)).touches, 0);
  await cell(1);
  await h.hub.post('cfg', { v: 2, join: [] });
});

await scenario('forced join never stops a touch', async () => {
  const chan = h.tg.addChat('must_join', { title: 'Must' });
  await h.hub.post('cfg', { v: 3, join: [{ id: chan.id, u: 'must_join', t: 'Must', inv: null }] });
  const imid = await cell(1);
  await press(h.user(96), imid);
  assert.equal((await row(imid)).touches, 1);
  await h.hub.post('cfg', { v: 4, join: [] });
});

await scenario('the lab: speed test stops at a 429, bodies, feedback switch; nobody else gets in', async () => {
  const imid = await cell(1);
  let out = await owner.press('speed');
  assert.equal(toast(out.calls), fa('speed_started'));
  out = await live(5);
  assert.ok(edits(out, imid).length >= 25);
  assert.equal((await db.get(sql`SELECT * FROM life_speed ORDER BY id DESC LIMIT 1`)).sent, 25);
  assert.ok(!(await row(imid)).drawn.includes('⚡'));
  out = await owner.press('shapes');
  assert.equal(callsOf(out.calls, 'sendMessage').length, 4);
  out = await owner.press('setup:1'); // the mock doesn't know setMySettings: the owner is told to use BotFather
  assert.ok(toast(out.calls).includes('BotFather'));
  for (const data of ['lab', 'speed', 'shapes', 'setup:0']) assert.equal(toast((await h.user(97).press(data)).calls), fa('not_owner'));
  assert.ok(!lastScreen((await h.user(97).send('/lab')).calls).text.includes('🔬 <b>'));
});

await scenario('an error under a creature: a short toast, a report, and no private message', async () => {
  const imid = await cell(1);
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
