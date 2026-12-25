// Politics: commanders, targets, walls, pacts, betrayal, ready-made messages, reports. Commanders and the
// group's admins decide; everyone may look. Countries are named by their random code in buttons, and every
// limit (coins, three pacts, one message a day) is part of the one statement that writes.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { OWNERS } from './config.js';
import { nowSec } from './core/store.js';
import { esc, short } from './core/text.js';
import * as K from './countries.js';
import { isGroup, needWorld } from './game.js';
import { cellCounts } from './night.js';
import { choices, ordersOf, pactsOn } from './moves.js';
import { dayOf, GAME, MAX_COMMANDERS, MAX_PACTS, MAX_TARGETS } from './rules.js';
import { cups } from './seasons.js';
import * as V from './views.js';
import { countriesOf } from './worlds.js';

const n = (v) => Number(v || 0);

async function mayCommand(c) {
  const k = c.country;
  if (k && ((await db.get(sql`SELECT 1 AS x FROM r_commanders WHERE country_id = ${k.id} AND user_id = ${c.userId}`)) || (await K.isAdmin(c, k.chat_id, c.userId)))) return true;
  if (c.callbackId) await c.answer(c.t('not_commander'), true);
  else await c.send('not_commander', c.t('not_commander'));
  return false;
}

/** The world and its countries for someone who may command, or null (they were told why). */
async function post(c) {
  const w = await needWorld(c);
  if (!w || !(await mayCommand(c))) return null;
  return { w, all: await countriesOf(w.id), slot: c.country.slot };
}

const grid = (list, size = 3) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
const back = (c, to) => [c.btn(c.t('btn_back'), to)];

// "is this day still open": part of every order's INSERT
const open = (w) => sql`EXISTS (SELECT 1 FROM r_worlds o WHERE o.id = ${w.id} AND o.day = ${w.day} AND o.sealed_day < ${w.day} AND o.status = 'live')`;
const stale = (c, w) => w.day !== dayOf(nowSec()) && c.answer(c.t('expired'), true);

// ---------- the command post ----------

async function orders(c) {
  const p = await post(c);
  if (!p) return null;
  return c.show('orders', c.t('orders', { country: V.title(c.country), coins: c.num(await purse(p.w, p.slot)), cost: c.num(GAME.fortCost) }), [
    [c.btn(c.t('btn_targets'), 'tg'), c.btn(c.t('btn_build'), 'bd')], [c.btn(c.t('btn_pacts'), 'pc')], ...(isGroup(c) ? [] : [[c.menuBtn()]]),
  ]);
}

/** Coins not yet promised to today's walls. */
async function purse(w, slot) {
  const k = w.state.countries[slot];
  const r = await db.get(sql`SELECT COALESCE(sum(cost), 0) AS s FROM r_orders WHERE world_id = ${w.id} AND day = ${w.day} AND country_id = ${k.id} AND kind = 'build'`);
  return k.coins - n(r.s);
}

async function targets(c, [day, cell] = []) {
  const p = await post(c);
  if (!p) return null;
  const { w, all, slot } = p;
  const can = await choices(w, slot);
  if (cell !== undefined) {
    const x = Number(cell);
    if (Number(day) !== w.day || stale(c, w)) return c.answer(c.t('expired'), true);
    const id = c.country.id;
    if (can.targets.includes(x)) await db.run(sql`DELETE FROM r_orders WHERE world_id = ${w.id} AND day = ${w.day} AND country_id = ${id} AND kind = 'target' AND value = ${x}`);
    else if (can.attack.includes(x)) {
      await db.run(sql`INSERT INTO r_orders (world_id, day, country_id, kind, value) SELECT ${w.id}, ${w.day}, ${id}, 'target', ${x}
        WHERE ${open(w)} AND (SELECT count(*) FROM r_orders q WHERE q.world_id = ${w.id} AND q.day = ${w.day} AND q.country_id = ${id} AND q.kind = 'target') < ${MAX_TARGETS}`);
    } else return c.answer(c.t('mv_bad'), true);
    can.targets = (await ordersOf(w, slot)).targets;
  }
  const kb = grid(can.attack.slice(0, 24).map((x) => c.btn(`${can.targets.includes(x) ? '🎯 ' : ''}${V.place(w, all, x)}`, `tg:${w.day}:${x}`)));
  return c.show('targets', c.t('targets', { max: c.num(MAX_TARGETS) }), [...kb, back(c, 'or')]);
}

/** Orders a wall for tonight, or takes the order back. Gives true when an order was placed. */
export async function orderWall(w, slot, x) {
  const id = w.state.countries[slot].id;
  if (w.state.owner[x] !== slot) return false;
  const gone = await db.run(sql`DELETE FROM r_orders WHERE world_id = ${w.id} AND day = ${w.day} AND country_id = ${id} AND kind = 'build' AND value = ${x} AND ${open(w)}`);
  if (gone.rowsAffected) return null;
  const r = await db.run(sql`INSERT INTO r_orders (world_id, day, country_id, kind, value, cost) SELECT ${w.id}, ${w.day}, ${id}, 'build', ${x}, ${GAME.fortCost}
    WHERE ${open(w)} AND ${w.state.fort[x]} < ${GAME.fortMax}
      AND (SELECT COALESCE(sum(cost), 0) FROM r_orders q WHERE q.world_id = ${w.id} AND q.day = ${w.day} AND q.country_id = ${id} AND q.kind = 'build') + ${GAME.fortCost} <= ${w.state.countries[slot].coins}`);
  return r.rowsAffected > 0;
}

async function build(c, [day, cell] = []) {
  const p = await post(c);
  if (!p) return null;
  const { w, all, slot } = p;
  if (cell !== undefined) {
    if (Number(day) !== w.day || stale(c, w)) return c.answer(c.t('expired'), true);
    const done = await orderWall(w, slot, Number(cell));
    if (done === false) return c.answer(c.t('build_no'), true);
    if (done) await c.answer(c.t('build_ok', { cell: V.cell(w, Number(cell)) }), true);
  }
  const can = await choices(w, slot);
  const own = [w.state.countries[slot].capital, ...can.defend].filter((x) => w.state.fort[x] < GAME.fortMax && (x !== w.state.countries[slot].capital));
  const kb = grid(own.slice(0, 24).map((x) => c.btn(`${can.builds.includes(x) ? '✅ ' : ''}${V.landIcon(w.map.terrain[x])} ${V.cell(w, x)}${'🧱'.repeat(w.state.fort[x])}`, `bd:${w.day}:${x}`)));
  return c.show('build', c.t('build', { coins: c.num(await purse(w, slot)), cost: c.num(GAME.fortCost) }), [...kb, back(c, 'or')]);
}

// ---------- diplomacy ----------

async function pacts(c) {
  const w = await needWorld(c);
  if (!w) return null;
  const all = await countriesOf(w.id);
  const { slot } = c.country;
  const { list } = await pactsOn(w);
  const near = V.neighbours(w, slot);
  for (const p of list) for (const s of [p.a, p.b]) if ((p.a === slot || p.b === slot) && s !== slot && !near.includes(s)) near.push(s);
  const allied = new Set(list.filter((p) => p.a === slot || p.b === slot).map((p) => (p.a === slot ? p.b : p.a)));
  const kb = grid(near.filter((s) => all[s]).slice(0, 20).map((s) => c.btn(`${allied.has(s) ? '🤝 ' : ''}${V.plainTitle(all[s])}`, `dp:${all[s].code}`)), 2);
  return c.show('pact', `${c.t('pact', { country: V.title(c.country), days: c.num(GAME.pactDays), max: c.num(MAX_PACTS) })}${near.length ? '' : `\n\n${c.t('pact_none')}`}`, [...kb, ...(isGroup(c) ? [] : [[c.menuBtn()]])]);
}

/** Another country of the same world by its code: { w, all, other } or null (answered). */
async function dealWith(c, code) {
  const w = await needWorld(c);
  if (!w) return null;
  const other = await K.byCode(code);
  if (!other || other.world_id !== w.id || other.slot === null || other.id === c.country.id || w.state.countries[other.slot].gone) { await c.answer(c.t('expired'), true); return null; }
  return { w, other };
}

/** The pact or open offer between two countries that counts today: { id, status, asked_by, from_day, to_day } or null. */
const between = (w, x, y) => db.get(sql`SELECT * FROM r_pacts WHERE world_id = ${w.id} AND a = ${Math.min(x, y)} AND b = ${Math.max(x, y)} AND to_day > ${w.day} AND status IN ('asked', 'signed') ORDER BY id DESC LIMIT 1`);

async function card(c, [code]) {
  const d = await dealWith(c, code);
  if (!d) return null;
  const { w, other } = d;
  const rank = V.ranking(w.state).findIndex(([s]) => s === other.slot) + 1;
  const p = await between(w, c.country.id, other.id);
  const lines = [c.t('card', { color: V.color(other), country: V.title(other), cells: c.num(cellCounts(w.state)[other.slot]), rank: c.num(rank) })];
  const k = w.state.countries[other.slot];
  if (w.state.day < k.shieldTo) lines.push(c.t('realm_shield', { n: c.num(k.shieldTo - w.state.day) }));
  if (w.state.day < k.traitorTo) lines.push(c.t('realm_traitor', { n: c.num(k.traitorTo - w.state.day) }));
  const won = await cups(c, other.id);
  if (won) lines.push(won);
  const kb = [];
  if (!p) kb.push([c.btn(c.t('btn_offer'), `of:${code}`)]);
  else if (p.status === 'signed') {
    lines.push('', c.t('dip_signed', { n: c.num(n(p.to_day) - w.day) }));
    if (n(p.from_day) <= w.day) kb.push([c.btn(c.t('btn_betray'), `bt:${code}`)]);
  } else if (n(p.asked_by) === c.country.id) lines.push('', c.t('dip_sent'));
  else {
    lines.push('', c.t('dip_got'));
    kb.push([c.btn(c.t('btn_accept'), `ac:${p.id}`), c.btn(c.t('btn_refuse'), `rf:${p.id}`)]);
  }
  for (const i of [1, 2, 3]) kb.push([c.btn(c.t(`btn_say_${i}`), `sy:${i}:${code}`)]);
  kb.push([c.btn(c.t('btn_report'), `rp:${code}`)], back(c, 'pc'));
  return c.show('card', lines.join('\n'), kb);
}

/** Puts a message into another country's one free place a day. Diplomacy takes the place of a joke or a reminder not sent yet. */
async function letter(w, to, kind, data) {
  const weak = kind === 'say' ? 'none' : 'say';
  const r = await db.run(sql`INSERT INTO r_outbox (country_id, day, slot, kind, world_id, data)
    SELECT c.id, ${w.day}, 2, ${kind}, ${w.id}, ${JSON.stringify(data)} FROM r_countries c WHERE c.id = ${to} AND c.mute = 0 AND c.status = 'live' AND c.away_since IS NULL
    ON CONFLICT(country_id, day, slot) DO UPDATE SET kind = excluded.kind, data = excluded.data, next_at = 0
    WHERE r_outbox.status = 'pending' AND r_outbox.kind IN (${weak}, ${weak === 'say' ? 'remind' : 'none'})`);
  return r.rowsAffected > 0;
}

// a country has fewer than MAX_PACTS signed pacts that go on after today
const room = (w, id) => sql`(SELECT count(*) FROM r_pacts q WHERE q.world_id = ${w.id} AND q.status = 'signed' AND q.to_day > ${w.day + 1} AND (q.a = ${id} OR q.b = ${id})) < ${MAX_PACTS}`;

async function offer(c, [code]) {
  const d = await dealWith(c, code);
  if (!d || !(await mayCommand(c))) return null;
  const { w, other } = d;
  const [a, b] = [Math.min(c.country.id, other.id), Math.max(c.country.id, other.id)];
  const r = await db.run(sql`INSERT INTO r_pacts (world_id, a, b, asked_by, to_day) SELECT ${w.id}, ${a}, ${b}, ${c.country.id}, ${w.day + 2}
    WHERE NOT EXISTS (SELECT 1 FROM r_pacts q WHERE q.world_id = ${w.id} AND q.a = ${a} AND q.b = ${b} AND q.to_day > ${w.day} AND q.status IN ('asked', 'signed'))
      AND ${room(w, a)} AND ${room(w, b)} AND ${open(w)}`);
  if (!r.rowsAffected) return c.answer(c.t('offer_no', { max: c.num(MAX_PACTS) }), true);
  const p = await between(w, a, b);
  await letter(w, other.id, 'offer', { from: c.country.id, pact: n(p.id) });
  await c.answer(c.t('offer_ok'), true);
  return card(c, [code]);
}

const reply = (yes) => async (c, [id]) => {
  const w = await needWorld(c);
  if (!w || !(await mayCommand(c))) return null;
  const me = c.country.id;
  const p = await db.get(sql`SELECT * FROM r_pacts WHERE id = ${Number(id) || 0} AND world_id = ${w.id} AND status = 'asked' AND to_day > ${w.day} AND asked_by <> ${me} AND (a = ${me} OR b = ${me})`);
  if (!p) return c.answer(c.t('expired'), true);
  const r = yes
    ? await db.run(sql`UPDATE r_pacts SET status = 'signed', from_day = ${w.day + 1}, to_day = ${w.day + 1 + GAME.pactDays}
        WHERE id = ${p.id} AND status = 'asked' AND ${room(w, n(p.a))} AND ${room(w, n(p.b))} AND ${open(w)}`)
    : await db.run(sql`UPDATE r_pacts SET status = 'refused' WHERE id = ${p.id} AND status = 'asked'`);
  if (!r.rowsAffected) return c.answer(c.t('offer_no', { max: c.num(MAX_PACTS) }), true);
  if (yes) await letter(w, n(p.asked_by), 'signed', { from: me });
  await c.answer(c.t(yes ? 'pact_signed' : 'pact_refused'), true);
  return c.show('pact_answer', `${V.title(await K.byId(n(p.asked_by)))}\n${c.t(yes ? 'pact_signed' : 'pact_refused')}`, [back(c, 'pc')]);
};

const betray = (sure) => async (c, [code]) => {
  const d = await dealWith(c, code);
  if (!d || !(await mayCommand(c))) return null;
  const { w, other } = d;
  const p = await between(w, c.country.id, other.id);
  if (!p || p.status !== 'signed' || n(p.from_day) > w.day) return c.answer(c.t('expired'), true);
  if (!sure) return c.show('betray', c.t('betray_ask', { country: V.title(other), n: c.num(GAME.traitorDays) }), [[c.btn(c.t('btn_betray'), `bk:${code}`)], back(c, `dp:${code}`)]);
  await db.run(sql`INSERT INTO r_orders (world_id, day, country_id, kind, value, target) SELECT ${w.id}, ${w.day}, ${c.country.id}, 'betray', 0, ${other.id}
    WHERE ${open(w)} AND NOT EXISTS (SELECT 1 FROM r_orders q WHERE q.world_id = ${w.id} AND q.day = ${w.day} AND q.country_id = ${c.country.id} AND q.kind = 'betray' AND q.target = ${other.id})`);
  await c.answer(c.t('betray_ok'), true);
  return c.show('betray_ok', c.t('betray_ok'), [back(c, 'tg')]);
};

async function say(c, [i, code]) {
  const d = await dealWith(c, code);
  if (!d || !(await mayCommand(c))) return null;
  if (!['1', '2', '3'].includes(i)) return c.answer(c.t('expired'), true);
  return c.answer(c.t((await letter(d.w, d.other.id, 'say', { from: c.country.id, say: Number(i) })) ? 'say_ok' : 'say_limit'), true);
}

// ---------- commanders ----------

async function commander(c, arg, msg) {
  if (!isGroup(c) || !c.country) return c.send('cmdr_usage', c.t('cmdr_usage'));
  if (!(await K.isAdmin(c, c.country.chat_id, c.userId))) return c.send('admin_only', c.t('admin_only'));
  const who = msg && msg.reply_to_message && msg.reply_to_message.from;
  if (!who || who.is_bot) return c.send('cmdr_usage', c.t('cmdr_usage'));
  const name = esc(short(who.first_name || '', 40));
  const id = c.country.id;
  const out = await db.run(sql`DELETE FROM r_commanders WHERE country_id = ${id} AND user_id = ${who.id}`);
  if (out.rowsAffected) return c.send('cmdr_removed', c.t('cmdr_removed', { name }));
  const r = await db.run(sql`INSERT OR IGNORE INTO r_commanders (country_id, user_id) SELECT ${id}, ${who.id}
    WHERE EXISTS (SELECT 1 FROM r_citizens z WHERE z.user_id = ${who.id} AND z.country_id = ${id})
      AND (SELECT count(*) FROM r_commanders q WHERE q.country_id = ${id}) < ${MAX_COMMANDERS}`);
  return r.rowsAffected ? c.send('cmdr_added', c.t('cmdr_added', { name })) : c.send('cmdr_full', c.t('cmdr_full', { max: c.num(MAX_COMMANDERS) }));
}

// ---------- reports ----------

async function report(c, [code]) {
  const k = await K.byCode(code);
  if (!k) return c.answer(c.t('expired'), true);
  const r = await db.run(sql`INSERT OR IGNORE INTO r_reports (country_id, user_id, at) VALUES (${k.id}, ${c.userId}, ${nowSec()})`);
  await c.answer(c.t('reported'), true);
  if (!r.rowsAffected) return null;
  const count = n((await db.get(sql`SELECT count(*) AS c FROM r_reports WHERE country_id = ${k.id}`)).c);
  if (count !== 1 && count % 5) return null; // the first, then every fifth
  const lang = c.lang;
  c.lang = 'fa'; // the owner's language
  await c.send('own_report', c.t('own_report', { country: V.title(k), n: c.num(count) }), ownerRow(c, k), OWNERS[0]);
  c.lang = lang;
  return null;
}
export const ownerRow = (c, k) => [[c.btn(c.t('btn_rename'), `orn:${k.code}`), c.btn(c.t(k.status === 'blocked' ? 'btn_unblock' : 'btn_block'), `obl:${k.code}`)]];

/** A country's pacts for its own page: lines. */
export async function pactLines(c, w, all, slot) {
  const { list } = await pactsOn(w);
  return list.filter((p) => p.a === slot || p.b === slot).map((p) => c.t('realm_pact', { country: V.title(all[p.a === slot ? p.b : p.a]), n: c.num(p.to - w.day) }));
}

export const actions = {
  or: orders,
  tg: targets,
  bd: build,
  pc: pacts,
  dp: card,
  of: offer,
  ac: reply(true),
  rf: reply(false),
  bt: betray(false),
  bk: betray(true),
  sy: say,
  rp: report,
};
export const commands = { orders, pact: pacts, commander };
