// The clock: working out the nights that are due and sending the bot's own messages. Nothing on the platform
// wakes the bot by itself, so this runs on a post in the tick channel, on GitHub's tick, and after ordinary
// updates; every step is claimed or conditional, so it may be cut off anywhere and run any number of times.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import * as config from './config.js';
import { plainContext } from './context.js';
import * as K from './countries.js';
import * as mother from './core/mother.js';
import { kvClaim, kvGet, kvSet, nowSec, userLang } from './core/store.js';
import { pickLang } from './core/i18n.js';
import { describeError, isApiError, retryAfter } from './core/tg.js';
import { mail } from './mail.js';
import { slotsOf } from './moves.js';
import { night } from './night.js';
import { dayOf, endOf, GAME } from './rules.js';
import { endSeason } from './seasons.js';
import * as V from './views.js';
import { openWorlds, packState, settle, unpackState } from './worlds.js';
import { unpackMap } from './hexmap.js';

const n = (v) => Number(v || 0);
const LEASE_SEC = 40;
const MAX_DAYS = 5; // nights of one world in one run
const REMIND_LEFT = 3 * 3600; // reminders go out this long before the end of the day

// ---------- a night ----------

/** Sums up a day's moves, orders and pacts for lib/night.js, by slot. */
export async function collect(worldId, day, state) {
  const slots = slotsOf(state);
  const input = { countries: {}, pacts: [], betray: [], gone: [], join: [] };
  const of = (slot) => { input.countries[slot] = input.countries[slot] || { movers: 0, attack: {}, defend: {}, work: 0, scout: {}, build: [] }; return input.countries[slot]; };
  const [moves, orders, pacts, rows] = await Promise.all([
    db.all(sql`SELECT country_id, kind, cell, count(*) AS c FROM r_moves WHERE world_id = ${worldId} AND day = ${day} GROUP BY country_id, kind, cell ORDER BY country_id, kind, cell LIMIT 9000`),
    db.all(sql`SELECT country_id, kind, value, target FROM r_orders WHERE world_id = ${worldId} AND day = ${day} AND kind IN ('build', 'betray') ORDER BY id LIMIT 4000`),
    db.all(sql`SELECT a, b FROM r_pacts WHERE world_id = ${worldId} AND to_day > ${day} AND from_day <= ${day} AND status = 'signed' ORDER BY a, b LIMIT 200`),
    db.all(sql`SELECT * FROM r_countries WHERE world_id = ${worldId} ORDER BY queued_at, id LIMIT 80`),
  ]);
  for (const m of moves) {
    const slot = slots.get(n(m.country_id));
    if (slot === undefined) continue;
    const k = of(slot);
    k.movers += n(m.c);
    if (m.kind === 'w') k.work += n(m.c);
    else k[{ a: 'attack', d: 'defend', s: 'scout' }[m.kind]][n(m.cell)] = n(m.c);
  }
  for (const o of orders) {
    const slot = slots.get(n(o.country_id));
    if (slot === undefined) continue;
    if (o.kind === 'build') of(slot).build.push(n(o.value));
    else if (slots.has(n(o.target))) input.betray.push([slot, slots.get(n(o.target))]);
  }
  for (const p of pacts) if (slots.has(n(p.a)) && slots.has(n(p.b))) input.pacts.push([slots.get(n(p.a)), slots.get(n(p.b))]);
  const live = new Map(rows.map((r) => [n(r.id), r]));
  for (const [id, slot] of slots) {
    const r = live.get(id);
    if (!r || r.slot === null || n(r.slot) !== slot || K.goneBy(r, endOf(day))) input.gone.push(slot);
  }
  for (const r of rows) if (r.slot === null && r.status === 'queue' && r.away_since === null) input.join.push({ id: n(r.id), late: true });
  return input;
}

/**
 * Works out the due days of one world, up to MAX_DAYS. Gives 'done', 'more' (days are left) or 'busy' (another
 * run holds it). `stop` cuts it off after a step (tests).
 *   1 seal the day and take the lease (one statement: from here on it takes no more moves)
 *   2 read and compute; 3 store the whole result as the row of the next day (the first one to do so wins)
 *   4 everything else comes from the stored row: slots, countries that left, the mail
 *   5 open the next day
 */
export async function resolveWorld(id, now = nowSec(), stop = 0) {
  for (let i = 0; i < MAX_DAYS; i += 1) {
    const w = await db.get(sql`SELECT * FROM r_worlds WHERE id = ${id}`);
    if (!w || w.status !== 'live' || n(w.day) >= dayOf(now)) return 'done';
    const day = n(w.day);
    const claim = await db.run(sql`UPDATE r_worlds SET sealed_day = ${day}, lease_until = ${now + LEASE_SEC}
      WHERE id = ${id} AND day = ${day} AND status = 'live' AND lease_until <= ${now}`);
    if (!claim.rowsAffected) return 'busy';
    if (stop === 1) return 'cut';
    let next = await db.get(sql`SELECT state, events FROM r_nights WHERE world_id = ${id} AND day = ${day + 1}`);
    if (!next) {
      const row = await db.get(sql`SELECT state FROM r_nights WHERE world_id = ${id} AND day = ${day}`);
      const before = unpackState(row.state);
      const input = await collect(id, day, before);
      const result = night(GAME, unpackMap(GAME, w.map), before, input);
      if (stop === 2) return 'cut';
      await db.run(sql`INSERT OR IGNORE INTO r_nights (world_id, day, state, input, events, at)
        VALUES (${id}, ${day + 1}, ${packState(result.state)}, ${JSON.stringify(input)}, ${JSON.stringify(result.events)}, ${now})`);
      if (stop === 3) return 'cut';
      next = await db.get(sql`SELECT state, events FROM r_nights WHERE world_id = ${id} AND day = ${day + 1}`);
    }
    await settle(id, day + 1);
    const state = unpackState(next.state);
    const gone = JSON.parse(next.events).gone.map((slot) => state.countries[slot].id);
    for (const cid of gone) await db.run(sql`UPDATE r_countries SET status = CASE WHEN status = 'blocked' THEN 'blocked' ELSE 'gone' END WHERE id = ${cid} AND world_id = ${id}`);
    for (const [a, b] of JSON.parse(next.events).betrayed) {
      const [x, y] = [state.countries[a].id, state.countries[b].id];
      await db.run(sql`UPDATE r_pacts SET status = 'broken', to_day = ${day + 1} WHERE world_id = ${id} AND a = ${Math.min(x, y)} AND b = ${Math.max(x, y)} AND status = 'signed' AND from_day <= ${day}`);
    }
    if (stop === 4) return 'cut';
    if (state.day >= GAME.seasonDays) return (await endSeason(id, day + 1, state, now, (step) => step === stop)) ? 'done' : 'cut';
    // one newspaper for days that were worked out together: the older ones that didn't go out are dropped
    await db.run(sql`UPDATE r_outbox SET status = 'dropped' WHERE world_id = ${id} AND kind = 'paper' AND status = 'pending' AND day <= ${day}`);
    await db.run(sql`INSERT OR IGNORE INTO r_outbox (country_id, day, slot, kind, world_id)
      SELECT id, ${day + 1}, 1, 'paper', ${id} FROM r_countries WHERE world_id = ${id} AND slot IS NOT NULL AND status = 'live' AND away_since IS NULL AND mute < 2`);
    if (stop === 5) return 'cut';
    await db.run(sql`UPDATE r_worlds SET day = ${day + 1}, lease_until = 0 WHERE id = ${id} AND day = ${day}`);
  }
  return 'more';
}

// ---------- messages to groups ----------

const mark = (id, status, nextAt = 0) => db.run(sql`UPDATE r_outbox SET status = ${status}, next_at = ${nextAt} WHERE id = ${id} AND status = 'sending'`);

/**
 * Sends waiting messages, for at most `budget` seconds. A row is taken with one statement before it is sent and
 * marked after: if the run dies in between it is "uncertain" and never sent again, so no group gets one twice.
 */
export async function sendMail(now = nowSec(), { max = 20, budget = 12 } = {}) {
  let sent = 0;
  await db.run(sql`UPDATE r_outbox SET status = 'uncertain' WHERE status = 'sending' AND next_at <= ${now}`);
  await db.run(sql`UPDATE r_outbox SET status = 'dropped' WHERE status = 'pending' AND next_at <= ${now} AND day < ${dayOf(now)} AND kind <> 'final'`);
  if (n(await kvGet('mail_wait')) > now) return sent;
  while (sent < max && nowSec() - now <= budget) {
    const r = await db.run(sql`UPDATE r_outbox SET status = 'sending', next_at = ${nowSec() + 60}, tries = tries + 1
      WHERE status = 'pending' AND id = (SELECT id FROM r_outbox WHERE status = 'pending' AND next_at <= ${nowSec()} ORDER BY next_at, id LIMIT 1)
      RETURNING *`);
    const row = r.rows && r.rows[0];
    if (!row) break;
    const id = n(row.id);
    const country = await K.byId(n(row.country_id));
    const wanted = country && country.away_since === null && country.world_id !== null && ['live', 'queue'].includes(country.status);
    const msg = wanted || row.kind === 'final' ? await mail(row, country) : null;
    if (!msg || !country) { await mark(id, 'dropped'); continue; }
    const c = plainContext(country.chat_id, null);
    try {
      await c.call('sendMessage', {
        chat_id: country.chat_id, text: msg.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(msg.kb ? { reply_markup: { inline_keyboard: msg.kb } } : {}),
      }, row.kind);
      await mark(id, 'sent');
      sent += 1;
    } catch (err) {
      const wait = retryAfter(err);
      const to = isApiError(err) && err.parameters && err.parameters.migrate_to_chat_id;
      if (wait) {
        await mark(id, 'pending', nowSec() + wait);
        await kvSet('mail_wait', nowSec() + wait);
        break;
      } else if (to) {
        await K.migrate(country.chat_id, Number(to));
        await mark(id, 'pending', 0);
      } else if (isApiError(err) && (err.code === 403 || /chat not found/i.test(err.description))) {
        await mark(id, 'dropped');
        await K.leave(country.chat_id);
      } else if (isApiError(err) && err.code === 400) { // no right to write there, ...: Telegram refused, nothing was sent
        await mark(id, 'dropped');
        console.warn(`mail ${row.kind} refused: ${describeError(err)}`);
      } else await mark(id, 'uncertain'); // it may have arrived
    }
  }
  return sent;
}

/** In the last hours of the day: one reminder to groups where few have moved, and to people who asked for one. */
export async function remind(now = nowSec()) {
  const day = dayOf(now);
  if (endOf(day) - now > REMIND_LEFT || endOf(day) - now < 600 || !(await kvClaim('remind', 60))) return;
  await db.run(sql`INSERT OR IGNORE INTO r_outbox (country_id, day, slot, kind, world_id)
    SELECT c.id, ${day}, 2, 'remind', c.world_id FROM r_countries c JOIN r_worlds w ON w.id = c.world_id
    WHERE w.status = 'live' AND w.day = ${day} AND c.status = 'live' AND c.slot IS NOT NULL AND c.away_since IS NULL AND c.mute = 0
      AND (SELECT count(*) FROM r_moves m WHERE m.world_id = c.world_id AND m.day = ${day} AND m.country_id = c.id) * 3
        < (SELECT count(*) FROM r_citizens z WHERE z.country_id = c.id)`);
  const people = await db.all(sql`SELECT z.user_id, z.country_id FROM r_citizens z JOIN r_countries c ON c.id = z.country_id
    WHERE z.remind = 1 AND z.reminded_day < ${day} AND z.active_from <= ${day} AND c.status = 'live' AND c.slot IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM r_moves m WHERE m.day = ${day} AND m.user_id = z.user_id) ORDER BY z.user_id LIMIT 20`);
  for (const p of people) {
    const got = await db.run(sql`UPDATE r_citizens SET reminded_day = ${day} WHERE user_id = ${p.user_id} AND reminded_day < ${day}`);
    if (!got.rowsAffected) continue;
    const c = plainContext(n(p.user_id), null);
    const l = await userLang(n(p.user_id));
    c.lang = pickLang(l.lang, l.tgLang);
    await c.send('remind_me', c.t('remind_me', { country: V.title(await K.byId(n(p.country_id))), h: c.num(Math.max(1, Math.round((endOf(day) - now) / 3600))) }), [[c.btn(c.t('btn_move'), 'mv')]]);
  }
}

async function clean(now) {
  if (!(await kvClaim('clean', 6 * 3600))) return;
  const day = dayOf(now);
  for (const q of [
    sql`DELETE FROM r_moves WHERE id IN (SELECT id FROM r_moves WHERE day < ${day - 3} LIMIT 4000)`,
    sql`DELETE FROM r_outbox WHERE id IN (SELECT id FROM r_outbox WHERE day < ${day - 10} LIMIT 4000)`,
    sql`DELETE FROM r_orders WHERE id IN (SELECT id FROM r_orders WHERE day < ${day - 3} LIMIT 4000)`,
    sql`DELETE FROM r_pacts WHERE id IN (SELECT id FROM r_pacts WHERE to_day < ${day - 40} LIMIT 4000)`, // a stopped world's wait longer
    sql`DELETE FROM r_nights WHERE id IN (SELECT x.id FROM r_nights x JOIN r_worlds w ON w.id = x.world_id WHERE w.status = 'ended' AND x.day < w.day LIMIT 100)`, // the last day stays
  ]) await db.run(q);
}

// ---------- the tick ----------

/** What waits now: { nights, mail }. */
export async function waiting(now = nowSec()) {
  const r = await db.get(sql`SELECT (SELECT count(*) FROM r_worlds WHERE status = 'live' AND day < ${dayOf(now)} AND lease_until <= ${now}) AS nights,
    (SELECT count(*) FROM r_outbox WHERE status = 'pending' AND next_at <= ${now}) AS mail`);
  return { nights: n(r.nights), mail: n(await kvGet('mail_wait')) > now ? 0 : n(r.mail) };
}

/** All the work that is due, as far as one run goes; asks for another run when something is left. */
export async function tick(now = nowSec(), { wake = true } = {}) {
  await openWorlds(now);
  const due = await db.all(sql`SELECT id FROM r_worlds WHERE status = 'live' AND day < ${dayOf(now)} AND lease_until <= ${now} ORDER BY day, id LIMIT 4`);
  for (const w of due) if (nowSec() - now < 10) await resolveWorld(n(w.id), now); // the rest in the next run
  await remind(now);
  const sent = await sendMail(now);
  await clean(now);
  const left = await waiting(nowSec());
  const more = left.nights > 0 || left.mail > 0;
  if (more && wake) await wakeSoon();
  return { ok: true, nights: due.length, sent, left };
}

/** After an ordinary update: is something due? Then a fresh run is asked for; if that can't be, it is done here. */
export async function pulse() {
  const now = nowSec();
  const w = await waiting(now);
  const queue = w.nights || w.mail ? null : await db.get(sql`SELECT 1 AS x FROM r_countries WHERE status = 'queue' AND world_id IS NULL AND queued_at < ${now - 3 * 86400} LIMIT 1`);
  const evening = endOf(dayOf(now)) - now < REMIND_LEFT;
  if (!w.nights && !w.mail && !queue && !evening) return;
  if (!(await kvClaim('pulse', evening && !w.nights && !w.mail ? 300 : 5))) return;
  if (!(await wakeSoon())) await tick(now, { wake: false });
}

// ---------- waking itself (the way aegis does it) ----------
// When the bot stops its own poll Telegram sends it a `poll` update at once: a fresh run with a fresh budget.

const WAKE_MAX_PER_HOUR = 600;

export async function wakeSoon() {
  const chat = n(await kvGet('wake_chat')) || config.OWNERS[0];
  if (!(await kvClaim('wake_at', 20))) return true; // one is on its way
  const hour = Math.floor(nowSec() / 3600);
  const [h, k] = String((await kvGet('wake_rate')) || '').split(':').map(Number);
  if (h === hour && k >= WAKE_MAX_PER_HOUR) return false;
  await kvSet('wake_rate', `${hour}:${h === hour ? k + 1 : 1}`);
  const c = plainContext(chat, null);
  try {
    const m = await c.call('sendPoll', { chat_id: chat, question: '⏱', options: [{ text: '·' }, { text: '··' }], is_anonymous: true, disable_notification: true }, 'wake');
    await kvSet('wake_poll', m.poll.id); // before the stop: its update may arrive while this run goes on
    await c.call('stopPoll', { chat_id: chat, message_id: m.message_id }, 'wake');
    try { await c.call('deleteMessage', { chat_id: chat, message_id: m.message_id }, 'wake'); } catch { /* it only looks untidy */ }
    return true;
  } catch (err) {
    console.warn(`wake failed: ${describeError(err)}`);
    await kvSet('wake_at', 0);
    return false;
  }
}

/** handlers/poll: our own wake (once) runs the tick; other polls are nothing to us. */
export async function onPoll(poll) {
  if (!poll || !poll.is_closed) return { ignored: true };
  const r = await db.run(sql`UPDATE core_kv SET value = '' WHERE key = 'wake_poll' AND value = ${String(poll.id)}`);
  if (!r.rowsAffected) return { ignored: true };
  await kvSet('wake_last', nowSec());
  await kvSet('wake_at', 0);
  return tick();
}

/** A post in the tick channel is the clock. */
export async function onChannelPost(post) {
  const chat = n(await kvGet('wake_chat'));
  if (!chat || post.poll || Number(post.chat.id) !== chat) return { ignored: true };
  await kvSet('tick_last', nowSec());
  const c = plainContext(chat, null);
  try { await c.call('deleteMessage', { chat_id: chat, message_id: post.message_id }, 'tick'); } catch { /* another copy did */ }
  try {
    return await tick();
  } catch (err) {
    await mother.reportError('realms/tick', err);
    throw err;
  }
}
