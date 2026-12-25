// 1000 trips with failures at random moments. Whatever breaks, every traveler is always in exactly one place
// (one group, or the road), no stage is sent twice, and nobody gets stuck.
//   node --no-warnings --import ./test/core/sdk/register.mjs test/sim.mjs [seed] [trips]
import assert from 'node:assert/strict';
import { errors } from './run.mjs';
import { createWorld, DAY } from './world.mjs';

const SEED = Number(process.argv[2]) || 20261224;
const TRIPS = Number(process.argv[3]) || 1000;
let x = SEED;
const rnd = () => {
  x = (x + 0x6d2b79f5) | 0;
  let r = Math.imul(x ^ (x >>> 15), 1 | x);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
};
Math.random = rnd;
const pick = (list) => list[Math.floor(rnd() * list.length)];

const w = await createWorld({ start: Date.UTC(2026, 0, 1, 9, 0) });
const { h, db, sql } = w;
const LANGS = ['ru', 'en', 'fa', 'ar', 'zh', 'uz', 'es', 'uk', 'fr', 'id', 'de', 'pt', 'tr'];
const owner = h.user(h.config.OWNERS[0]);
await owner.send('/start');

const groups = [];
let nextId = -5000;
for (const lang of LANGS) {
  for (let i = 0; i < 5; i += 1) {
    const G = w.group((nextId -= 1), { lang });
    G.lang = lang;
    await G.light(lang);
    groups.push(G);
  }
}

// ---------- failures ----------
let chaos = false;
const stats = { cut: 0, refused: 0, unknown: 0, kicks: 0, migrations: 0, twice: 0, gaps: 0 };
const realRun = db.run.bind(db);
db.run = async (...args) => {
  if (chaos && rnd() < 0.004) { // the isolate dies here: before or after the write
    stats.cut += 1;
    if (rnd() < 0.5) await realRun(...args);
    throw new Error('cut');
  }
  return realRun(...args);
};
const realSend = h.tg.handlers.sendMessage;
h.tg.handlers.sendMessage = (p) => {
  if (chaos && w.groups.has(Number(p.chat_id))) {
    const r = rnd();
    if (r < 0.02) {
      stats.refused += 1;
      return h.tg.err(429, 'Too Many Requests: retry after 20', { retry_after: 20 });
    }
    if (r < 0.03) { // the answer is lost: the message may have arrived
      stats.unknown += 1;
      if (rnd() < 0.5) realSend(p);
      return h.tg.err(500, 'Internal Server Error');
    }
  }
  return realSend(p);
};

// ---------- the rule ----------
const place = new Map();
async function check() {
  const rows = await db.all(sql`SELECT * FROM tv_travelers`);
  assert.equal(rows.length, 13);
  const taken = new Set();
  for (const r of rows) {
    if (r.state === 'road') assert.equal(r.gid, null);
    else {
      assert.ok(r.gid, `${r.lang} is ${r.state} but nowhere`);
      assert.ok(!taken.has(r.gid), 'two travelers in one group');
      taken.add(r.gid);
    }
    const old = place.get(r.lang);
    if (old) {
      assert.ok(r.trip >= old.trip, 'the trip number never goes back');
      if (r.trip === old.trip && r.gid && old.gid) assert.equal(r.gid, old.gid, 'one trip, one group');
      if (r.trip === old.trip && old.state !== 'road' && r.state === 'road') old.left = true;
      if (r.trip === old.trip && old.left) assert.equal(r.state, 'road', 'a finished trip never comes back');
    }
    place.set(r.lang, { trip: r.trip, gid: r.gid, state: r.state, left: old && old.trip === r.trip ? old.left : false });
  }
}

const trips = async () => Number((await db.get(sql`SELECT sum(trip) AS s FROM tv_travelers`)).s);
const settleRun = async (fn) => {
  try {
    await fn();
  } catch (err) {
    if (!/cut/.test(String(err && err.message))) throw err; // our own failure reached the platform: it goes on
  }
};

chaos = true;
let rounds = 0;
while ((await trips()) < TRIPS) {
  rounds += 1;
  assert.ok(rounds < 60000, `stuck after ${await trips()} trips`);
  const gap = rnd() < 0.004 ? 5 * DAY : 600 + rnd() * 2400;
  if (gap > DAY) stats.gaps += 1;
  h.advance(Math.round(gap));

  // People at home open doors (mostly), choose, answer and suggest.
  for (const r of await db.all(sql`SELECT t.*, g.chat_id AS chat FROM tv_travelers t JOIN tv_groups g ON g.gid = t.gid`)) {
    if (rnd() > 0.35) continue;
    const G = groups.find((y) => y.chatId === Number(r.chat));
    if (!G || G.info.kicked) continue;
    const v = `${r.lang}${r.trip}`;
    if (r.state === 'knock' && rnd() < 0.9) {
      const presses = [1, 2, 3, 3].map((i) => () => G.press(G.p(i + 10), `o:${v}`, 7));
      if (rnd() < 0.5) {
        stats.twice += 1;
        await Promise.all(presses.map((p) => settleRun(p)));
      } else for (const p of presses) await settleRun(p);
    } else if (r.state === 'visit' && r.stage === 2) await settleRun(() => G.press(G.p(11), `f:${v}:${Math.floor(rnd() * 12)}`, 8));
    else if (r.state === 'visit' && (r.stage === 4 || r.stage === 6)) {
      const m = await db.get(sql`SELECT message_id AS m FROM tv_msgs WHERE id = ${`${v}:${r.stage === 4 ? 'ask' : 'keep'}`}`);
      if (m) await settleRun(() => G.reply(G.p(12), Number(m.m), `یک چیز خوب ${r.trip}`));
      const it = await db.get(sql`SELECT id FROM tv_items WHERE vkey = ${v} AND status = 'draft'`);
      if (it) {
        await settleRun(() => G.press(G.p(12), `k:${it.id}:0`, 9));
        await settleRun(() => G.press(G.p(13), `b:${it.id}`, 9));
      }
    }
  }
  if (rnd() < 0.05) {
    const it = await db.get(sql`SELECT id FROM tv_items WHERE status = 'pending' LIMIT 1`);
    if (it) await settleRun(() => owner.press(`d:ok:${it.id}`));
  }
  if (rnd() < 0.01) { // kicked, and invited again later
    const G = pick(groups);
    stats.kicks += 1;
    if (G.info.kicked) await settleRun(() => G.light(G.lang));
    else if (rnd() < 0.5) await settleRun(() => G.kick());
    else G.info.kicked = true; // nobody told the bot
  }
  if (rnd() < 0.003) { // the group becomes a supergroup; sometimes only the API says so
    const G = pick(groups);
    if (!G.info.kicked) {
      stats.migrations += 1;
      const old = G.chatId;
      const id = (nextId -= 1);
      w.groups.set(id, { count: 8, admins: G.info.admins, kicked: false, moved: 0 });
      G.info.moved = id;
      if (rnd() < 0.5) await settleRun(() => h.run('message', { message_id: 1, from: { id: 1, is_bot: true }, chat: { id: old, type: 'group' }, date: h.nowSec(), migrate_to_chat_id: id }));
      else await settleRun(() => h.run('message', { message_id: 1, from: { id: 1, is_bot: true }, chat: { id, type: 'supergroup' }, date: h.nowSec(), migrate_from_chat_id: old }));
      G.chatId = id;
      G.info = w.groups.get(id);
    }
  }
  if (rnd() < 0.02) { // someone lights a lamp that went out
    const out = groups.filter((G) => !G.info.kicked);
    const G = pick(out);
    await settleRun(() => G.press(G.admin, 'g:lamp'));
  }
  // Two updates arrive together.
  await Promise.all([settleRun(w.nudge), settleRun(w.nudge)]);
  await check();
}

chaos = false;
// Afterwards everything still works: every traveler with a waiting group sets off again.
for (const G of groups) if (G.info.kicked) await G.light(G.lang); else await G.press(G.admin, 'g:lamp');
const before = new Map((await db.all(sql`SELECT lang, trip FROM tv_travelers`)).map((r) => [r.lang, r.trip]));
for (let i = 0; i < 24 * 12; i += 1) {
  h.advance(3600);
  await w.nudge();
  await check();
}
for (const r of await db.all(sql`SELECT lang, trip FROM tv_travelers`)) assert.ok(r.trip > before.get(r.lang), `${r.lang} is stuck`);

// No stage twice: a stage's message to one group carries that trip's number in its buttons, or its own label.
const stages = h.tg.state.calls.filter((c) => c.method === 'sendMessage' && c.result.ok && /"o:[a-z]{2}\d+"/.test(JSON.stringify(c.params.reply_markup || '')));
const seen = new Map();
for (const c of stages) {
  if (!c.params.text.includes('🚪')) continue;
  const v = /"o:([a-z]{2}\d+)"/.exec(JSON.stringify(c.params.reply_markup))[1];
  assert.ok(!seen.has(v), `knock ${v} was sent twice`);
  seen.set(v, 1);
}
for (const kind of ['f', 'r']) {
  const once = new Set();
  for (const c of h.tg.state.calls) {
    if (c.method !== 'sendMessage' || !c.result.ok) continue;
    const m = new RegExp(`"${kind}:([a-z]{2}\\d+):`).exec(JSON.stringify(c.params.reply_markup || ''));
    if (!m) continue;
    assert.ok(!once.has(m[1]), `stage ${kind} of ${m[1]} was sent twice`);
    once.add(m[1]);
  }
}
const odd = errors.filter((e) => !/cut/.test(e));
assert.deepEqual(odd.slice(0, 3), [], 'only our own failures were logged');
const outcomes = Object.fromEntries((await db.all(sql`SELECT COALESCE(outcome, 'now') AS o, count(*) AS c FROM tv_visits GROUP BY outcome`)).map((r) => [r.o, r.c]));
console.log(`✓ ${await trips()} trips (seed ${SEED}), each traveler always in exactly one place\n  outcomes ${JSON.stringify(outcomes)}\n  failures ${JSON.stringify(stats)}, ${rounds} rounds`);
process.exit(0);
