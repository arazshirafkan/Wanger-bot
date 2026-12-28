/*
 * Inline mode, the main way in: typing @bot in any chat lists the games in the user's language.
 * Each result posts a message with a URL button that leads to the game (web_app buttons aren't
 * allowed in inline messages; links.js picks the link that works for how the bot is set up).
 * Room games get a fresh random room id per result, reserved right away with the inviter already
 * seated (rooms.reserveRooms), so a friend who opens the link finds them there and the inviter is
 * messaged to come and play. chosen_inline_result (inline feedback on) adds the inline_message_id,
 * so the message can be edited with the game's progress and result.
 * With dozens of games the list comes in pages (next_offset), and text after the bot's name filters it by the
 * game's name in any of the languages; only the games of the page get rooms.
 * "room <id>" (from the Mini App's invite sheet) lists just that room.
 * Users who haven't joined the forced-join channels get no games, only a button to the bot's chat; so do
 * users the mother bot's gate stops (lib/mothergate.js), with its notice on the button. A sent invitation
 * is counted for the mother bot; errors are reported to it.
 */
import { APP_URL, GAMES, GAME_SEATS, INLINE_PAGE, ROOM_GAMES } from './config.js';
import { GAME_ICONS, LANGS, t } from './i18n/index.js';
import { joinStatus } from './join.js';
import { botInfo, gameLink, payloadFor } from './links.js';
import * as mother from './mother.js';
import { motherNotice } from './mothergate.js';
import { ensureRoom, loadRoom, newRoomId, playerName, reserveRooms } from './rooms.js';
import * as store from './store.js';
import { call, createCtx, esc, short } from './tg.js';

/* "2 players", "2–4 players" */
function seatsText(lang, game) {
  const [min, max] = GAME_SEATS[game];
  return min === max ? t(lang, 'players_n', { n: max }) : t(lang, 'players_range', { a: min, b: max });
}

export function article(lang, info, game, roomId, from) {
  const room = ROOM_GAMES.includes(game);
  const name = esc(short(from.first_name || 'A friend'));
  const vars = { icon: GAME_ICONS[game], game: t(lang, `game_${game}`), name };
  const desc = room ? `${seatsText(lang, game)} · ${t(lang, `desc_${game}`)}` : `${t(lang, 'solo')} · ${t(lang, `desc_${game}`)}`;
  const r = {
    type: 'article',
    id: room ? `${game}.${roomId}` : game,
    title: `${GAME_ICONS[game]} ${t(lang, `game_${game}`)}`,
    description: desc,
    input_message_content: { message_text: t(lang, room ? 'inline_invite' : 'inline_solo', vars), parse_mode: 'HTML' },
    reply_markup: { inline_keyboard: [[{ text: t(lang, 'inline_play'), url: gameLink(info, payloadFor(game, roomId)) }]] },
  };
  if (APP_URL) {
    r.thumbnail_url = `${APP_URL}thumbs/${game}.png`;
    r.thumbnail_width = 192;
    r.thumbnail_height = 192;
  }
  return r;
}

/* The games whose name (in any language) contains the text; all of them for no text or no match. */
export function gamesFor(query) {
  const q = String(query || '').trim().toLowerCase().replace(/\u200c/g, ' ');
  if (!q) return GAMES;
  const found = GAMES.filter((g) => LANGS.some((l) => t(l, `game_${g}`).toLowerCase().replace(/\u200c/g, ' ').includes(q)));
  return found.length ? found : GAMES;
}

export async function onInlineQuery(iq) {
  const ctx = createCtx();
  try {
    const user = await store.touchUser(iq.from);
    const lang = user.lang;
    const notice = await motherNotice(iq.from.id, lang, { inline: true });
    if (notice) {
      await call(ctx, 'answerInlineQuery', {
        inline_query_id: iq.id, results: [], cache_time: 0, is_personal: true,
        button: { text: Array.from(notice).slice(0, 64).join(''), start_parameter: 'help' },
      }, 'inline-mother');
      return { trace: ctx.trace };
    }
    const join = await joinStatus(ctx, iq.from.id);
    if (!join.ok) {
      await call(ctx, 'answerInlineQuery', {
        inline_query_id: iq.id, results: [], cache_time: 0, is_personal: true,
        button: { text: t(lang, 'inline_join'), start_parameter: 'join' },
      }, 'inline-join');
      return { trace: ctx.trace };
    }
    const info = await botInfo(ctx);
    const m = /^room\s+([A-Za-z0-9]{12})$/.exec(String(iq.query || '').trim());
    let results;
    let next = '';
    if (m) {
      const room = await loadRoom(m[1]);
      results = room && room.status !== 'expired' ? [article(lang, info, room.game, room.id, iq.from)] : [];
      if (results.length) results[0].title = `${GAME_ICONS[room.game]} ${t(lang, 'inline_room_title', { game: t(lang, `game_${room.game}`) })}`;
    } else {
      const list = gamesFor(iq.query);
      const from = Math.max(0, parseInt(iq.offset, 10) || 0);
      const games = list.slice(from, from + INLINE_PAGE);
      if (from + INLINE_PAGE < list.length) next = String(from + INLINE_PAGE);
      const ids = {};
      for (const g of games) if (ROOM_GAMES.includes(g)) ids[g] = newRoomId();
      await reserveRooms(Object.keys(ids).map((g) => ({ id: ids[g], game: g })), { id: iq.from.id, name: playerName(iq.from) }, lang);
      results = games.map((g) => article(lang, info, g, ids[g] || null, iq.from));
    }
    await call(ctx, 'answerInlineQuery', { inline_query_id: iq.id, results, next_offset: next, cache_time: 0, is_personal: true }, 'inline');
  } catch (err) {
    ctx.error = String((err && err.stack) || err);
    console.error(err);
    await mother.reportError('handlers/inline_query', err);
  }
  const out = { trace: ctx.trace };
  if (ctx.error) out.error = ctx.error;
  return out;
}

/* A result was sent: create its room (or remember the message on an existing one). */
export async function onChosenInlineResult(chosen) {
  const ctx = createCtx();
  try {
    const [game, roomId] = String(chosen.result_id || '').split('.');
    if (ROOM_GAMES.includes(game) && roomId) {
      const user = await store.touchUser(chosen.from);
      await ensureRoom({ id: roomId, game, creator: chosen.from.id, inlineId: chosen.inline_message_id || null, lang: user.lang });
    }
    await mother.track(chosen.from.id, false); /* an invitation (or a solo game) sent from inline mode */
  } catch (err) {
    ctx.error = String((err && err.stack) || err);
    console.error(err);
    await mother.reportError('handlers/chosen_inline_result', err);
  }
  const out = { trace: ctx.trace };
  if (ctx.error) out.error = ctx.error;
  return out;
}
