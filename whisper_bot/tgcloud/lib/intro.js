// Introductions with both sides' consent. Under an anonymous message its recipient can ask the sender
// to say who they are ("🙋"). The sender gets the request with their own message quoted and decides:
// only if they accept does each side get the other's name and username; declining (or not answering)
// tells the recipient nothing, and the sender can turn requests off for good (users.intro_off).
// Limits: one request per message, INTRO_ASK_PER_DAY per asker, INTRO_RECV_PER_DAY per sender.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import {
  INTRO_ASK_PER_DAY, INTRO_RECV_PER_DAY, INTRO_TTL_SEC,
} from './config.js';
import { getAnonMsg, isAnonBlocked } from './astore.js';
import { langOf, num, t } from './i18n.js';
import {
  getUser, isBlocked, markInactive, setUserField,
} from './store.js';
import {
  answer, btn, describeError, isApiError, send, show,
} from './tg.js';
import { esc, nowSec, truncate } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const isRef = (s) => /^[0-9A-Za-z]{10}$/.test(String(s));

/** "<a href=tg://user?id=…>Name</a> · @username": how each side is shown once both agreed. */
export function whoLine(u) {
  const name = esc(u.firstName || u.username || String(u.id));
  const link = `<a href="tg://user?id=${u.id}">${name}</a>`;
  return u.username ? `${link} · @${esc(u.username)}` : link;
}

/** The sender's message, short, as the request quotes it (their own words). */
function preview(lang, row) {
  const body = String(row.body || '').replace(/\s+/g, ' ').trim();
  if (body) return esc(truncate(body, 40));
  return t(lang, `kind.${row.kind}`);
}

async function getIntro(id) {
  const r = await db.get(sql`SELECT id, msg_id, asker_id, sender_id, status, created_at FROM intros WHERE id = ${Number(id) || 0}`);
  return r ? {
    id: Number(r.id), msgId: r.msg_id, askerId: Number(r.asker_id), senderId: Number(r.sender_id), status: r.status, createdAt: Number(r.created_at),
  } : null;
}

async function countSince(column, userId, since) {
  const r = column === 'asker'
    ? await db.get(sql`SELECT count(*) AS n FROM intros WHERE asker_id = ${userId} AND created_at > ${since}`)
    : await db.get(sql`SELECT count(*) AS n FROM intros WHERE sender_id = ${userId} AND created_at > ${since}`);
  return Number(r.n);
}

/** The message, if `user` received it from someone anonymous; otherwise null. */
async function askable(user, ref) {
  const row = isRef(ref) ? await getAnonMsg(ref) : null;
  if (!row || row.toId !== user.id || !row.anon || row.folder === 2 || row.fromId === user.id) return null;
  return row;
}

/** "iq:<ref>": what accepting would mean, and a button to send the request. */
export async function confirm(ctx, user, ref) {
  const row = await askable(user, ref);
  if (!row) return answer(ctx, T(ctx, 'it.not_allowed'), { alert: true });
  if (await db.get(sql`SELECT 1 AS x FROM intros WHERE msg_id = ${row.id}`)) return answer(ctx, T(ctx, 'it.already'), { alert: true });
  await answer(ctx);
  ctx.messageId = null;
  return send(ctx, 'intro_confirm', T(ctx, 'it.confirm'), [[btn(T(ctx, 'it.btn_send'), `iqy:${row.id}`), btn(T(ctx, 'btn.cancel'), 'iqn')]]);
}

/** "iqy:<ref>": the request goes to the sender (if they take requests and nothing else stops it). */
export async function request(ctx, user, ref) {
  const row = await askable(user, ref);
  if (!row) return answer(ctx, T(ctx, 'it.not_allowed'), { alert: true });
  const now = nowSec();
  if (await countSince('asker', user.id, now - 86400) >= INTRO_ASK_PER_DAY) return answer(ctx, T(ctx, 'it.limit'), { alert: true });
  const sender = await getUser(row.fromId);
  if (!sender || !sender.started || !sender.active || sender.banned || sender.introOff
    || (await isBlocked(sender.id, user.id)) || (await isAnonBlocked(sender.id, user.id))) {
    return answer(ctx, T(ctx, 'it.closed'), { alert: true });
  }
  if (await countSince('sender', sender.id, now - 86400) >= INTRO_RECV_PER_DAY) return answer(ctx, T(ctx, 'it.busy'), { alert: true });
  const ins = await db.run(sql`
    INSERT INTO intros (msg_id, asker_id, sender_id, status, created_at) VALUES (${row.id}, ${user.id}, ${sender.id}, 'pending', ${now})
    ON CONFLICT(msg_id) DO NOTHING RETURNING id`);
  const id = ins.rows && ins.rows[0] ? Number(ins.rows[0].id) : 0;
  if (!id) return answer(ctx, T(ctx, 'it.already'), { alert: true });
  const slang = langOf(sender);
  const text = t(slang, row.cf ? 'it.request_cf' : 'it.request', { preview: preview(slang, row), id: num(slang, row.cf || 0) });
  try {
    await send(ctx, 'intro_request', text, [
      [btn(t(slang, 'it.btn_accept'), `iy:${id}`), btn(t(slang, 'it.btn_decline'), `in:${id}`)],
      [btn(t(slang, 'it.btn_off'), `io:${id}`)],
    ], sender.id, { rethrow: true, secret: true }); // quotes their message: kept out of the trace
  } catch (err) {
    await db.run(sql`DELETE FROM intros WHERE id = ${id}`);
    if (isApiError(err) && err.code === 403) await markInactive(sender.id);
    else console.warn(`introduction request ${id} failed: ${describeError(err)}`);
    return answer(ctx, T(ctx, 'it.closed'), { alert: true });
  }
  await answer(ctx, T(ctx, 'it.sent'), { alert: true });
  return show(ctx, 'intro_sent', T(ctx, 'it.sent_text'), null);
}

/** The pending request `id` addressed to `user`, or null after saying why not. */
async function pendingFor(ctx, user, id) {
  const r = await getIntro(id);
  if (!r || r.senderId !== user.id) {
    await answer(ctx, T(ctx, 'e.old_button'));
    return null;
  }
  if (r.status !== 'pending' || nowSec() - r.createdAt > INTRO_TTL_SEC) {
    await answer(ctx, T(ctx, 'it.expired'), { alert: true });
    await show(ctx, 'intro_expired', T(ctx, 'it.expired'), null);
    return null;
  }
  return r;
}

async function decide(id, status) {
  return (await db.run(sql`UPDATE intros SET status = ${status}, decided_at = ${nowSec()} WHERE id = ${id} AND status = 'pending'`)).rowsAffected > 0;
}

/** "iy:<id>": the sender agrees — each side gets the other's name and username. */
export async function accept(ctx, user, id) {
  const r = await pendingFor(ctx, user, id);
  if (!r) return null;
  const asker = await getUser(r.askerId);
  if (!asker || !asker.active || !(await decide(r.id, 'accepted'))) {
    await answer(ctx, T(ctx, 'it.expired'), { alert: true });
    return show(ctx, 'intro_expired', T(ctx, 'it.expired'), null);
  }
  const row = await getAnonMsg(r.msgId);
  const alang = langOf(asker);
  try {
    await send(ctx, 'intro_accepted', t(alang, 'it.accepted_asker', { preview: row ? preview(alang, row) : '…', who: whoLine(user) }), null, asker.id, { rethrow: true, secret: true });
  } catch (err) {
    if (isApiError(err) && err.code === 403) await markInactive(asker.id);
    await db.run(sql`UPDATE intros SET status = 'declined' WHERE id = ${r.id}`); // they can't get it: nobody learns anything
    await answer(ctx, T(ctx, 'it.expired'), { alert: true });
    return show(ctx, 'intro_expired', T(ctx, 'it.expired'), null);
  }
  await answer(ctx, T(ctx, 'it.accepted_short'));
  return show(ctx, 'intro_done', T(ctx, 'it.accepted_sender', { who: whoLine(asker) }), null);
}

/** "in:<id>": the sender stays anonymous; the asker is told nothing. */
export async function decline(ctx, user, id) {
  const r = await pendingFor(ctx, user, id);
  if (!r) return null;
  await decide(r.id, 'declined');
  await answer(ctx);
  return show(ctx, 'intro_declined', T(ctx, 'it.declined'), null);
}

/** "io:<id>": declines this one and every future request. */
export async function turnOff(ctx, user, id) {
  const r = await getIntro(id);
  if (r && r.senderId === user.id) await decide(r.id, 'declined');
  user.introOff = true;
  await setUserField(user.id, 'intro_off', 1);
  await answer(ctx);
  return show(ctx, 'intro_off', T(ctx, 'it.off_done'), null);
}

/** ⚙️ anonymous settings: takes introduction requests or not. */
export async function toggle(ctx, user) {
  user.introOff = !user.introOff;
  await setUserField(user.id, 'intro_off', user.introOff ? 1 : 0);
  return answer(ctx, T(ctx, user.introOff ? 'it.now_off' : 'it.now_on'));
}

/** "Delete my data": the requests they made or got. */
export async function deleteFor(userId) {
  await db.run(sql`DELETE FROM intros WHERE asker_id = ${userId}`);
  await db.run(sql`DELETE FROM intros WHERE sender_id = ${userId}`);
}
