// The daily war end to end: moves, the night cut off anywhere, two nights at once, late days, the mail (phase 2).
import assert from 'node:assert/strict';
import { callsOf, createWorld, db, lastScreen, runner, screens, sql, toast } from './world.mjs';

const w = await createWorld();
const { scenario, finish } = runner();
const { t } = await import('../tgcloud/lib/core/i18n.js');
const { bot } = await import('../tgcloud/lib/bot.js');
const tickEndpoint = (await import('../tgcloud/endpoints/tick.js')).default;
const { resolveWorld, sendMail, tick } = await import('../tgcloud/lib/clock.js');
const { loadWorld, packState } = await import('../tgcloud/lib/worlds.js');
const { choices, setMove } = await import('../tgcloud/lib/moves.js');
const { dayOf, endOf } = await import('../tgcloud/lib/rules.js');
const { kvSet, kvGet } = await import('../tgcloud/lib/core/store.js');
const fa = (k, v) => t('fa', k, v);
const n = async (q) => Number((await db.get(q)).c);
const row = () => db.get(sql`SELECT * FROM r_worlds WHERE id = 1`);
const outbox = (kind) => db.all(sql`SELECT * FROM r_outbox WHERE kind = ${kind} ORDER BY id`);
const toEnd = (left = 0) => w.advance(endOf(dayOf(w.nowSec())) - w.nowSec() - left);
const slotOf = async (G) => (await G.country()).slot;
const owner = w.config.OWNERS[0];
const G = await w.many(12);

await scenario('the opening message goes out once, with the board', async () => {
  await tick();
  const sent = callsOf(w.tg.state.calls, 'sendMessage').filter((c) => /دنیای تازه باز شد/.test(c.params.text));
  assert.equal(sent.length, 12);
  assert.equal(new Set(sent.map((c) => c.params.chat_id)).size, 12);
  assert.ok(sent[0].params.reply_markup.inline_keyboard.flat().some((b) => /^a:\d+:\d+$/.test(b.callback_data || '')));
  await tick();
  assert.equal((await outbox('open')).filter((r) => r.status === 'sent').length, 12);
});

await scenario('a move: private answer, changeable, only the count is shown', async () => {
  const world = await loadWorld(1);
  const g = G[0];
  const can = await choices(world, await slotOf(g));
  assert.ok(can.attack.length >= 2 && can.scout.length >= 0);
  let out = await g.press(1000, `a:${world.day}:${can.attack[0]}`);
  assert.match(toast(out.calls), /حمله به/);
  assert.equal(screens(out.calls).length, 0, 'nothing about the move is posted to the group');
  const edit = callsOf(out.calls, 'editMessageReplyMarkup')[0];
  assert.ok(JSON.stringify(edit.params).includes('حرکت امروز: ۱'));
  await g.press(1000, `d:${world.day}:${can.defend[0]}`);
  out = await g.press(1000, `ct:${world.day}`);
  assert.match(toast(out.calls), /دفاع از/);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_moves`), 1);
  assert.equal(toast((await g.press(1001, `a:${world.day}:0`)).calls), fa('mv_bad').replace(/\u200F/g, ''));
  assert.equal(toast((await g.press(2001, `w:${world.day}`)).calls), fa('mv_not_citizen').replace(/\u200F/g, ''));
  assert.equal(toast((await g.press(1001, `w:${world.day - 1}`)).calls), fa('mv_over').replace(/\u200F/g, ''));
});

await scenario('the private board: tabs, the reminder switch, and leaving the group is noticed', async () => {
  const u = w.user(1002);
  let out = await u.send('/start mv');
  assert.match(lastScreen(out.calls).text, /هنوز حرکتی نکرده‌اید/);
  out = await u.press('mv:d');
  const def = lastScreen(out.calls).data.flat().find((d) => d.startsWith('d:'));
  out = await u.press(def);
  assert.match(toast(out.calls), /دفاع از/);
  await u.press('rm');
  assert.equal(Number((await db.get(sql`SELECT remind FROM r_citizens WHERE user_id = 1002`)).remind), 1);
  await db.run(sql`UPDATE r_citizens SET checked_at = 0 WHERE user_id = 1003`);
  G[0].g.members.delete(1003);
  const u3 = w.user(1003);
  await u3.send('/move');
  assert.equal(toast((await u3.press(def)).calls), fa('not_member'));
  G[0].g.members.set(1003, 'member');
});

await scenario('reminders: a quiet group once, a person who asked once, a muted group never', async () => {
  await db.run(sql`UPDATE r_countries SET mute = 1 WHERE chat_id = ${G[5].id}`);
  await db.run(sql`UPDATE r_citizens SET remind = 1 WHERE user_id = 3001`);
  toEnd(2 * 3600);
  await tick();
  w.advance(400);
  await tick();
  const sent = await outbox('remind');
  assert.equal(sent.length, 10); // 12 without the busy first group and the muted one
  assert.ok(sent.every((r) => r.status === 'sent'));
  const mine = callsOf(w.tg.state.calls, 'sendMessage').filter((c) => Number(c.params.chat_id) === 3001);
  assert.equal(mine.length, 1);
});

/** Everyone in `g` makes this move; straight into the database rules, without the screens. */
const all = async (g, kind, pick, people = [0, 1, 2, 3, 4]) => {
  const world = await loadWorld(1);
  const slot = await slotOf(g);
  const can = await choices(world, slot);
  const base = Math.min(...g.g.members.keys());
  for (const p of people) assert.equal(await setMove({ userId: base + p, world, slot, countryId: (await g.country()).id, day: world.day, kind, cell: kind === 'w' ? null : pick(can), now: w.nowSec() }), 'ok');
};

let reference;
await scenario('the night cut off after each step gives the very same result as an uncut one', async () => {
  for (const g of G) await all(g, 'a', (can) => can.attack[0]);
  toEnd(1);
  const world = await loadWorld(1);
  // the last second still counts ...
  assert.equal(await setMove({ userId: 1004, world, slot: await slotOf(G[0]), countryId: (await G[0].country()).id, day: world.day, kind: 'w', now: w.nowSec() }), 'ok');
  w.advance(1);
  // ... the next one doesn't
  assert.equal(await setMove({ userId: 1004, world, slot: await slotOf(G[0]), countryId: (await G[0].country()).id, day: world.day, kind: 'w', now: w.nowSec() }), 'over');
  const day = Number((await row()).day);
  await db.run(sql`CREATE TABLE moves_copy AS SELECT * FROM r_moves`);
  const results = [];
  for (const stop of [1, 2, 3, 4, 5, 0]) {
    assert.equal(await resolveWorld(1, w.nowSec(), stop), stop ? 'cut' : 'done');
    if (stop) {
      assert.equal(Number((await row()).day), day);
      assert.equal(await resolveWorld(1, w.nowSec()), 'busy', 'the lease holds');
      const late = await loadWorld(1); // a move for the closed day can't slip in, even with an old clock
      assert.equal(await setMove({ userId: 1001, world: late, slot: await slotOf(G[0]), countryId: (await G[0].country()).id, day, kind: 'w', now: w.nowSec() - 60 }), 'over');
      w.advance(41);
      assert.equal(await resolveWorld(1, w.nowSec()), 'done');
    }
    results.push((await db.get(sql`SELECT state, input, events FROM r_nights WHERE day = ${day + 1}`)));
    assert.equal((await outbox('paper')).length, 12);
    if (stop) {
      await db.run(sql`DELETE FROM r_nights WHERE day = ${day + 1}`);
      await db.run(sql`DELETE FROM r_outbox WHERE kind = 'paper'`);
      await db.run(sql`UPDATE r_worlds SET day = ${day}, sealed_day = ${day - 1}, lease_until = 0`);
    }
  }
  for (const r of results) assert.deepEqual(r, results[0]);
  assert.ok(JSON.parse(results[0].events).taken.length >= 6);
  reference = { day, state: results[0].state, events: results[0].events };
});

await scenario('the order in which moves arrived makes no difference; two nights at once count once', async () => {
  const { day } = reference;
  await db.run(sql`DELETE FROM r_nights WHERE day = ${day + 1}`);
  await db.run(sql`DELETE FROM r_outbox WHERE kind = 'paper'`);
  await db.run(sql`UPDATE r_worlds SET day = ${day}, sealed_day = ${day - 1}, lease_until = 0`);
  await db.run(sql`DELETE FROM r_moves`);
  await db.run(sql`INSERT INTO r_moves (day, user_id, world_id, country_id, kind, cell) SELECT day, user_id, world_id, country_id, kind, cell FROM moves_copy ORDER BY user_id % 7, user_id DESC`);
  await Promise.all([1, 2, 3, 4].map(() => resolveWorld(1, w.nowSec())));
  const r = await db.get(sql`SELECT state, events FROM r_nights WHERE day = ${day + 1}`);
  assert.equal(r.state, reference.state);
  assert.equal(r.events, reference.events);
  assert.equal(Number((await row()).day), day + 1);
});

await scenario('the newspaper: one for each group, with captures, a hero, the link and today\'s board', async () => {
  const from = w.tg.state.calls.length;
  await tick();
  const papers = callsOf(w.tg.state.calls.slice(from), 'sendMessage').filter((c) => /روزنامهٔ جنگ/.test(c.params.text));
  assert.equal(papers.length, 12);
  assert.ok(papers.some((c) => /گرفتیم/.test(c.params.text)));
  assert.ok(papers.some((c) => /قهرمان روز: U\d+/.test(c.params.text)));
  assert.ok(papers.every((c) => /startgroup=go/.test(c.params.text)));
  assert.ok(papers.every((c) => c.params.reply_markup.inline_keyboard.flat().some((b) => (b.callback_data || '').startsWith(`a:${reference.day + 1}:`) || (b.callback_data || '').startsWith(`w:${reference.day + 1}`))));
  const text = JSON.stringify(papers.map((c) => c.params));
  for (const g of G) assert.ok(!papers.filter((c) => Number(c.params.chat_id) !== g.id).some((c) => JSON.stringify(c.params).includes(String(g.id))), 'no foreign group id');
  assert.ok(text.length > 100);
});

await scenario('mail: a 429 waits and goes on, a kicked bot leaves, a cut send is never repeated', async () => {
  toEnd(-5);
  const chat = G[0].id;
  w.slow.set(chat, [w.tg.err(429, 'Too Many Requests: retry after 7', { retry_after: 7 })]);
  G[1].g.kicked = true;
  G[2].g.kicked = false;
  w.slow.set(G[3].id, [w.tg.err(400, 'Bad Request: group chat was upgraded to a supergroup chat', { migrate_to_chat_id: -100999 })]);
  const g3 = (await G[3].country()).id;
  w.groups.set(-100999, G[3].g);
  await resolveWorld(1, w.nowSec());
  const from = w.tg.state.calls.length;
  await sendMail(w.nowSec());
  assert.equal(await sendMail(w.nowSec()), 0, 'waits as long as Telegram asked');
  w.advance(8);
  await sendMail(w.nowSec());
  await sendMail(w.nowSec());
  const good = callsOf(w.tg.state.calls.slice(from), 'sendMessage').filter((c) => c.result.ok).map((c) => Number(c.params.chat_id));
  assert.equal(good.length, 11);
  assert.equal(new Set(good).size, 11);
  assert.ok((await G[1].country()).away_since > 0);
  assert.equal(Number((await db.get(sql`SELECT chat_id FROM r_countries WHERE id = ${g3}`)).chat_id), -100999);
  G[3].id = -100999;
  // cut between sending and noting it
  await db.run(sql`UPDATE r_outbox SET status = 'sending', next_at = ${w.nowSec() - 1} WHERE id = (SELECT max(id) FROM r_outbox)`);
  await tick();
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_outbox WHERE status = 'uncertain'`), 1);
});

await scenario('several days without any update: all nights are worked out, one newspaper covers them', async () => {
  const before = Number((await row()).day);
  const papers = (await outbox('paper')).filter((r) => r.status === 'sent').length;
  await db.run(sql`UPDATE r_citizens SET active_from = 0`);
  w.advance(4 * 86400);
  const from = w.tg.state.calls.length;
  const out = await G[4].say(5000, '/realm'); // an ordinary command finds the world late
  assert.match(lastScreen(out.calls).text, /خانه‌ها/);
  assert.equal(Number((await row()).day), before + 4);
  await tick();
  const sent = callsOf(w.tg.state.calls.slice(from), 'sendMessage').filter((c) => /روزنامهٔ جنگ/.test(c.params.text) && c.result.ok);
  assert.ok(sent.length >= 11 - 1 && sent.length <= 12, String(sent.length));
  assert.ok(sent.every((c) => /۴ روز با هم/.test(c.params.text)));
  assert.equal((await outbox('paper')).filter((r) => r.status === 'sent').length, papers + sent.length);
});

await scenario('a removed bot: after 48 hours the land is free; coming back starts anew', async () => {
  const c = await G[1].country();
  assert.equal(c.status, 'gone');
  const world = await loadWorld(1);
  assert.ok(world.state.countries[c.slot].gone);
  assert.ok(!world.state.owner.includes(c.slot));
  await G[1].member('member');
  assert.equal((await G[1].country()).status, 'founding');
  await G[1].press(2000, 'cit'); // its citizens are still there: back in line at once
  const back = await G[1].country();
  assert.equal(back.status, 'queue');
  assert.equal(back.world_id, 1);
  toEnd(-1);
  await resolveWorld(1, w.nowSec());
  const again = await G[1].country();
  assert.equal(again.status, 'live');
  assert.equal(again.slot, 12);
  assert.equal(back.slot, null);
});

await scenario('the clock: the tick channel, our own wake once, the owner-only endpoint', async () => {
  const chat = -100777000;
  await w.user(owner).send(`/clock ${chat}`);
  assert.equal(Number(await kvGet('wake_chat')), chat);
  toEnd(-1);
  await w.run('channel_post', { message_id: 5, chat: { id: chat, type: 'channel' }, date: w.nowSec(), text: 'tick' });
  assert.equal(Number((await row()).day), dayOf(w.nowSec()));
  assert.equal((await w.run('channel_post', { message_id: 6, chat: { id: -1, type: 'channel' }, date: w.nowSec(), text: 'x' })).result.ignored, true);
  await kvSet('wake_poll', 'p9');
  assert.equal((await bot.poll({ id: 'p9', is_closed: true })).ok, true);
  assert.equal((await bot.poll({ id: 'p9', is_closed: true })).ignored, true);
  await assert.rejects(tickEndpoint({}, { initData: { user: { id: 5 } } }), /Not allowed/);
  assert.equal((await tickEndpoint({}, { initData: { user: { id: owner } } })).ok, true);
  const out = await w.user(1000).send('/clock');
  assert.equal(lastScreen(out.calls).text, fa('unknown_command'));
});

await scenario('an ordinary update finds an ended day and hands the work to a fresh run', async () => {
  toEnd(-1);
  const out = await w.user(1000).send('/help');
  assert.equal(callsOf(out.calls, 'stopPoll').length, 1);
  assert.equal(Number((await row()).day), dayOf(w.nowSec()) - 1);
  await w.run('poll', { id: await kvGet('wake_poll'), is_closed: true });
  assert.equal(Number((await row()).day), dayOf(w.nowSec()));
});

/** Puts two countries side by side: `b` gets a free cell next to `a`'s land. */
const touch = async (a, b) => {
  const world = await loadWorld(1);
  const [sa, sb] = [await slotOf(a), await slotOf(b)];
  const x = world.state.owner.findIndex((o, i) => o < 0 && world.map.next[i].some((y) => world.state.owner[y] === sa));
  world.state.owner[x] = sb;
  for (const k of [sa, sb]) Object.assign(world.state.countries[k], { shieldTo: 0, newTo: 0 });
  await db.run(sql`UPDATE r_nights SET state = ${packState(world.state)} WHERE world_id = 1 AND day = ${world.day}`);
  return x;
};

await scenario("scouting tells walls and last night's defence, and is final", async () => {
  const x = await touch(G[0], G[4]);
  const { day } = await loadWorld(1);
  let out = await w.user(1000).send('/move');
  out = await w.user(1000).press('mv:s');
  assert.ok(lastScreen(out.calls).data.flat().includes(`s:${day}:${x}`));
  out = await G[0].press(1000, `s:${day}:${x}`);
  assert.match(toast(out.calls), /دفاع دیروز (۵|۱۰|۱۵)\./);
  assert.equal(toast((await G[0].press(1000, `w:${day}`)).calls), fa('mv_spied').replace(/\u200F/g, ''));
  assert.match(toast((await G[0].press(1000, `ct:${day}`)).calls), /دیده‌بانی|دفاع دیروز/);
});

await scenario('/news and /top, in the group and in private; every message well-formed', async () => {
  assert.match(lastScreen((await G[0].say(1000, '/news')).calls).text, /اخبار دنیا/);
  assert.match(lastScreen((await w.user(1000).send('/top')).calls).text, /🥇/);
  const bad = w.tg.state.calls.filter((c) => !c.result.ok && /parse entities|not mocked/.test(c.result.description));
  assert.deepEqual(bad.map((c) => [c.method, c.params.text]), []);
});

await w.close();
finish();
