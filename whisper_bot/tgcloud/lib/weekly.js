// 📊 The weekly recap (numbers in lib/recap.js): on demand (💬 → 📊) and, for those who turned it on
// (users.wk_push), every Friday from WEEKLY_HOUR, Tehran time. There is no scheduler, so like the daily
// question (lib/daily.js) the first update that Friday claims the week (kv wk_week, compare-and-set)
// and the recaps go out in user-id order from kv wk_cursor — a few on the side of an update, a batch
// when the bot woke itself for it (lib/wake.js); kv wk_lock keeps two runs apart. Claiming the week
// also posts the wall's "🔥 week's top" (lib/confess.js). A quiet week sends nothing.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import {
  BC_CHUNK, DAILY_BATCH, TZ_OFFSET_MIN, WEEKLY_DAY, WEEKLY_HOUR,
} from './config.js';
import { ratingLine } from './anon.js';
import { botInfo } from './bot.js';
import { cardUrl } from './card.js';
import { postWeeklyTop } from './confess.js';
import { langOf, t } from './i18n.js';
import { isQuiet, recapLines, recapOf } from './recap.js';
import {
  claimTurn, getUser, markInactive, setKv, setUserField,
} from './store.js';
import {
  answer, btn, call, describeError, isApiError, show, webAppBtn,
} from './tg.js';
import { localDay, localHour, nowSec } from './util.js';
import { wakeSoon } from './wake.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const LOCK_SEC = 60;

const localWeekday = (sec = nowSec()) => new Date((sec + TZ_OFFSET_MIN * 60) * 1000).getUTCDay();

function recapText(lang, r, user) {
  const lines = [t(lang, 'wr.head'), '', ...recapLines(lang, r)];
  if (user.ratingCount) lines.push(ratingLine(lang, user));
  lines.push('', t(lang, isQuiet(r) ? 'wr.quiet' : 'wr.share'));
  return lines.join('\n');
}

function keyboard(lang, user, botId) {
  const kb = [];
  if (botId) kb.push([webAppBtn(t(lang, 'wr.btn_card'), cardUrl(botId, { k: 'wk', l: lang }))]);
  kb.push([btn(t(lang, user.wkPush ? 'wr.btn_push_on' : 'wr.btn_push_off'), 'wr:p')]);
  kb.push([btn(t(lang, 'btn.back'), 'an')]);
  return kb;
}

/** "wr": this week's recap, with a card and the Friday switch. */
export async function showRecap(ctx, user, kv) {
  const r = await recapOf(user);
  const bot = await botInfo(ctx, kv);
  await answer(ctx);
  return show(ctx, 'weekly', recapText(ctx.lang, r, user), keyboard(ctx.lang, user, bot.id));
}

/** "wr:p": the recap every Friday, on or off. */
export async function togglePush(ctx, user, kv) {
  user.wkPush = !user.wkPush;
  await setUserField(user.id, 'wk_push', user.wkPush ? 1 : 0);
  await answer(ctx, T(ctx, user.wkPush ? 'wr.push_on' : 'wr.push_off'));
  return showRecap(ctx, user, kv);
}

async function claimWeek(week, seen) {
  const r = seen
    ? await db.run(sql`UPDATE kv SET value = ${week} WHERE key = 'wk_week' AND value = ${seen}`)
    : await db.run(sql`INSERT INTO kv (key, value) VALUES ('wk_week', ${week}) ON CONFLICT(key) DO NOTHING`);
  return r.rowsAffected > 0;
}

async function sendRecap(ctx, id, botId) {
  const u = await getUser(id);
  if (!u) return;
  const r = await recapOf(u);
  if (isQuiet(r)) return;
  const lang = langOf(u);
  try {
    await call(ctx, 'sendMessage', {
      chat_id: id, text: recapText(lang, r, u), parse_mode: 'HTML', reply_markup: { inline_keyboard: keyboard(lang, u, botId) },
    }, 'weekly_recap');
  } catch (err) {
    if (isApiError(err) && err.code === 403) await markInactive(id);
    else console.warn(`weekly recap to ${id} failed: ${describeError(err)}`);
  }
}

/** On the side of every update (not inline keystrokes); never throws. */
export async function weeklyTick(ctx, kv, { woken = false } = {}) {
  try {
    if (localWeekday() !== WEEKLY_DAY || localHour() < WEEKLY_HOUR) return;
    const week = localDay();
    let cursor = kv.wk_cursor;
    if (kv.wk_week !== week) {
      if (!(await claimWeek(week, kv.wk_week || null))) return; // another run started this week's
      kv.wk_week = week;
      cursor = '0';
      await setKv('wk_cursor', cursor);
      await postWeeklyTop(ctx, kv);
    }
    if (cursor === 'done') return;
    if (!(await claimTurn('wk_lock', LOCK_SEC))) return;
    const limit = woken ? DAILY_BATCH : BC_CHUNK;
    const ids = (await db.all(sql`
      SELECT user_id FROM users WHERE wk_push = 1 AND started = 1 AND active = 1 AND banned = 0 AND user_id > ${Number(cursor || 0)}
      ORDER BY user_id LIMIT ${limit}`)).map((r) => Number(r.user_id));
    const bot = await botInfo(ctx, kv);
    for (const id of ids) {
      await sendRecap(ctx, id, bot.id);
      await setKv('wk_cursor', String(id)); // after every send: a killed run never sends twice
    }
    const done = ids.length < limit;
    if (done) await setKv('wk_cursor', 'done');
    await setKv('wk_lock', '0');
    if (!done) await wakeSoon(ctx, 'weekly');
  } catch (err) {
    console.warn(`weekly recap push failed: ${describeError(err)}`);
  }
}
