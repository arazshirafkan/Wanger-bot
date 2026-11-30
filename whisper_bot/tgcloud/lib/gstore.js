// Database access for group anonymous boxes (lib/gbox.js). Index-backed and LIMITed; a message's status
// change is a compare-and-set, so two presses can't both post it.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { num } from './store.js';
import { nowSec, randomId } from './util.js';

const B_COLS = sql`id, chat_id, title, code, owner_id, approve, open, lang, n_posts, created_at`;
const M_COLS = sql`id, box_id, author_id, body, status, num, post_msg, reported, created_at, decided_at`;

function toBox(r) {
  return r ? {
    id: num(r.id), chatId: Number(r.chat_id), title: r.title || '', code: r.code, ownerId: Number(r.owner_id),
    approve: num(r.approve) === 1, open: num(r.open) === 1, lang: r.lang || 'fa', nPosts: num(r.n_posts), createdAt: num(r.created_at),
  } : null;
}

function toMsg(r) {
  return r ? {
    id: num(r.id), boxId: num(r.box_id), authorId: Number(r.author_id), body: r.body || '', status: r.status, num: num(r.num),
    postMsg: r.post_msg == null ? null : num(r.post_msg), reported: num(r.reported) === 1, createdAt: num(r.created_at),
  } : null;
}

export async function getBox(id) {
  return toBox(await db.get(sql`SELECT ${B_COLS} FROM gboxes WHERE id = ${Number(id) || 0}`));
}

export async function getBoxByChat(chatId) {
  return toBox(await db.get(sql`SELECT ${B_COLS} FROM gboxes WHERE chat_id = ${Number(chatId)}`));
}

export async function getBoxByCode(code) {
  return toBox(await db.get(sql`SELECT ${B_COLS} FROM gboxes WHERE code = ${String(code)}`));
}

export async function boxesOf(ownerId, limit = 20) {
  return (await db.all(sql`SELECT ${B_COLS} FROM gboxes WHERE owner_id = ${ownerId} ORDER BY id LIMIT ${limit}`)).map(toBox);
}

export async function createBox({ chatId, title, ownerId, lang }) {
  for (let i = 0; i < 3; i += 1) {
    const code = randomId(8);
    const r = await db.run(sql`
      INSERT INTO gboxes (chat_id, title, code, owner_id, approve, open, lang, created_at)
      VALUES (${chatId}, ${String(title || '').slice(0, 64)}, ${code}, ${ownerId}, 1, 1, ${lang}, ${nowSec()})
      ON CONFLICT DO NOTHING`);
    if (r.rowsAffected) return getBoxByChat(chatId);
    if (await getBoxByChat(chatId)) return getBoxByChat(chatId); // made meanwhile
  }
  throw new Error('could not create a group box');
}

export async function setBoxField(id, column, value) {
  if (column === 'approve') await db.run(sql`UPDATE gboxes SET approve = ${value ? 1 : 0} WHERE id = ${id}`);
  else if (column === 'open') await db.run(sql`UPDATE gboxes SET open = ${value ? 1 : 0} WHERE id = ${id}`);
  else if (column === 'title') await db.run(sql`UPDATE gboxes SET title = ${String(value || '').slice(0, 64)} WHERE id = ${id}`);
  else throw new Error(`not a box column: ${column}`);
}

export async function deleteBox(id) {
  await db.run(sql`DELETE FROM gbox_msgs WHERE box_id = ${id}`);
  await db.run(sql`DELETE FROM gbox_bans WHERE box_id = ${id}`);
  await db.run(sql`DELETE FROM gboxes WHERE id = ${id}`);
}

export async function addMsg(boxId, authorId, body) {
  const r = await db.run(sql`
    INSERT INTO gbox_msgs (box_id, author_id, body, status, created_at) VALUES (${boxId}, ${authorId}, ${body}, 'pending', ${nowSec()})
    RETURNING id`);
  return num(r.rows && r.rows[0] && r.rows[0].id);
}

export async function getMsg(id) {
  return toMsg(await db.get(sql`SELECT ${M_COLS} FROM gbox_msgs WHERE id = ${Number(id) || 0}`));
}

/** pending → status, once (compare-and-set). */
export async function decideMsg(id, status) {
  return (await db.run(sql`UPDATE gbox_msgs SET status = ${status}, decided_at = ${nowSec()} WHERE id = ${id} AND status = 'pending'`)).rowsAffected > 0;
}

/** Back to pending (the group refused the post). */
export async function undecideMsg(id) {
  await db.run(sql`UPDATE gbox_msgs SET status = 'pending', decided_at = 0 WHERE id = ${id} AND status = 'posted'`);
}

/** The box's next number (taken before posting, so the post can carry it; a failed post leaves a gap). */
export async function takeNumber(boxId) {
  const r = await db.run(sql`UPDATE gboxes SET n_posts = n_posts + 1 WHERE id = ${boxId} RETURNING n_posts`);
  return num(r.rows && r.rows[0] && r.rows[0].n_posts);
}

/** The message posted in the group as #n. */
export async function setPosted(msgId, n, postMsg) {
  await db.run(sql`UPDATE gbox_msgs SET num = ${n}, post_msg = ${postMsg} WHERE id = ${msgId}`);
}

export async function markRemoved(id) {
  return (await db.run(sql`UPDATE gbox_msgs SET status = 'removed' WHERE id = ${id} AND status = 'posted'`)).rowsAffected > 0;
}

/** The first report only: true once. */
export async function markReported(id) {
  return (await db.run(sql`UPDATE gbox_msgs SET reported = 1 WHERE id = ${id} AND reported = 0 AND status = 'posted'`)).rowsAffected > 0;
}

export async function countPending(boxId) {
  return num((await db.get(sql`SELECT count(*) AS n FROM gbox_msgs WHERE box_id = ${boxId} AND status = 'pending'`)).n);
}

/** { day, last }: how many `authorId` wrote to the box in 24 hours, and when last (for the gap). */
export async function authorActivity(authorId, boxId, since) {
  const r = await db.get(sql`
    SELECT count(*) AS n, max(created_at) AS last FROM gbox_msgs WHERE author_id = ${authorId} AND created_at > ${since} AND box_id = ${boxId}`);
  return { day: num(r && r.n), last: num(r && r.last) };
}

export async function isBanned(boxId, userId) {
  return !!(await db.get(sql`SELECT 1 AS x FROM gbox_bans WHERE box_id = ${boxId} AND user_id = ${userId}`));
}

export async function ban(boxId, userId) {
  await db.run(sql`INSERT INTO gbox_bans (box_id, user_id, at) VALUES (${boxId}, ${userId}, ${nowSec()}) ON CONFLICT DO NOTHING`);
}

/** "Delete my data": the messages they wrote stay in the groups, but no longer lead back to them. */
export async function unlinkGboxAuthor(userId) {
  await db.run(sql`UPDATE gbox_msgs SET author_id = 0 WHERE author_id = ${userId}`);
}
