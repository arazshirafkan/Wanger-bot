/*
 * The chat of a room: everyone with a seat can write, from the lobby to long after the game. Messages are
 * kept apart from the room's state, so writing never gets in the way of a move: a message only raises
 * rooms.msgs (the newest message's id), which the polling call compares with what the player has.
 * A game may silence a player for a while (chatOk in the rules): the dead in Werewolf, whoever is drawing.
 */
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { CHAT_KEEP, CHAT_MAX, CHAT_PHRASES } from './config.js';
import { fail } from './endpoint.js';
import { loadRoom, MODS, seatOf, validRoomId } from './rooms.js';

const BURST = 5; /* at most this many messages … */
const BURST_SEC = 8; /* … in this many seconds */

/* One line of plain text: no control characters, no direction overrides (they could garble other lines). */
export function cleanText(s) {
  const text = String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/[\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/ {2,}/g, ' ').trim();
  return Array.from(text).slice(0, CHAT_MAX).join('');
}

/* Messages after `id`, oldest first (at most the last 60). */
export async function messagesAfter(room, id, userId) {
  const rows = await db.all(sql`SELECT id, user_id, name, seat, text, phrase, at FROM messages WHERE room = ${room} AND id > ${id} ORDER BY id DESC LIMIT 60`);
  return rows.reverse().map((m) => ({
    id: Number(m.id), me: Number(m.user_id) === userId, name: m.name, seat: Number(m.seat), text: m.text, phrase: Number(m.phrase), at: Number(m.at),
  }));
}

/* input: { room, text } or { room, phrase }, and `after`: the id of the newest message the player has */
export async function postMessage(input, env) {
  if (!validRoomId(input.room)) throw fail('BAD_ROOM');
  const room = await loadRoom(input.room);
  if (!room || room.status === 'expired') throw fail('NO_ROOM');
  const userId = env.user.user_id;
  const seat = seatOf(room, userId);
  if (seat < 0) throw fail('NOT_SEATED');
  const phrase = Number.isInteger(input.phrase) && input.phrase >= 0 && input.phrase < CHAT_PHRASES ? input.phrase : -1;
  const text = phrase >= 0 ? '' : cleanText(input.text);
  if (phrase < 0 && !text) throw fail('EMPTY');
  const mod = MODS[room.game];
  if (room.status === 'playing' && mod.chatOk && !mod.chatOk(room.state, seat, text)) throw fail('CHAT_CLOSED');
  const recent = await db.get(sql`SELECT count(*) AS n FROM messages WHERE room = ${room.id} AND user_id = ${userId} AND at > ${env.now - BURST_SEC}`);
  if (Number(recent.n) >= BURST) throw fail('SLOW_DOWN');
  const r = await db.run(sql`INSERT INTO messages (room, user_id, name, seat, text, phrase, at)
    VALUES (${room.id}, ${userId}, ${room.seats[seat].name}, ${seat}, ${text}, ${phrase}, ${env.now}) RETURNING id`);
  const id = Number(r.rows[0].id);
  await db.run(sql`UPDATE rooms SET msgs = max(msgs, ${id}) WHERE id = ${room.id}`);
  if (id % 10 === 0) {
    await db.run(sql`DELETE FROM messages WHERE room = ${room.id} AND id <= (SELECT id FROM messages WHERE room = ${room.id} ORDER BY id DESC LIMIT 1 OFFSET ${CHAT_KEEP})`);
  }
  return { chat: await messagesAfter(room.id, Number.isInteger(input.after) ? input.after : id - 1, userId) };
}
