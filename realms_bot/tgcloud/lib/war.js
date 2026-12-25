// Screens of the daily war: the board, making a move, the news and the ranking. In a group everybody presses
// the same board, so answers go to the presser alone (as an alert) and only the number of moves is shown.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { kvClaim, nowSec } from './core/store.js';
import * as K from './countries.js';
import { isGroup, needWorld } from './game.js';
import { appBtn, boardKb, hotNews, paper } from './mail.js';
import { choices, myMove, setMove, spy } from './moves.js';
import { dayOf, GAME } from './rules.js';
import * as V from './views.js';
import { countriesOf } from './worlds.js';

const n = (v) => Number(v || 0);
const plain = (s) => s.replace(/<[^>]+>|\u200F/g, '');

/** What a stored move says, without HTML. */
export async function moveText(c, world, countries, m) {
  if (!m) return c.t('mv_none');
  const cell = V.place(world, countries, n(m.cell));
  if (m.kind === 's') {
    const s = await spy(world, n(m.cell));
    return c.t('mv_s', { cell, walls: c.num(s.walls), def: c.num(s.defence) });
  }
  return c.t(`mv_${m.kind}`, m.kind === 'w' ? {} : { cell });
}

export async function board(c, [mode = 'a'] = []) {
  if (isGroup(c) && c.callbackId) await c.answer();
  const w = await needWorld(c);
  if (!w) return null;
  const countries = await countriesOf(w.id);
  const now = nowSec();
  const { h, m } = V.left(dayOf(now), now);
  const head = c.t('board', { country: V.title(c.country), h: c.num(h), m: c.num(m) });
  if (isGroup(c)) return c.send('board', head, await boardKb(c, w, countries, c.country.slot));

  const can = await choices(w, c.country.slot);
  const tab = ['a', 'd', 's'].includes(mode) ? mode : 'a';
  const icon = { a: '⚔️', d: '🛡', s: '🔭' };
  const cells = { a: can.attack, d: can.defend, s: can.scout }[tab].slice(0, 30);
  const kb = [['a', 'd', 's'].map((k) => c.btn(`${k === tab ? '• ' : ''}${icon[k]}`, `mv:${k}`))];
  for (let i = 0; i < cells.length; i += 3) kb.push(cells.slice(i, i + 3).map((x) => c.btn(`${tab === 'a' && can.targets.includes(x) ? '🎯 ' : ''}${V.place(w, countries, x)}`, `${tab}:${w.day}:${x}`)));
  kb.push([c.btn(c.t('btn_work'), `w:${w.day}`), c.btn(c.t('btn_map'), 'mp')]);
  const app = await appBtn(c);
  if (app) kb.push([app]);
  kb.push([c.btn(c.t('btn_remind', { state: c.citizen && n(c.citizen.remind) ? '✅' : '➖' }), 'rm')], [c.menuBtn()]);
  return c.show('board', `${head}\n\n${plain(await moveText(c, w, countries, await myMove(c.userId, w.day)))}`, kb);
}

const move = (kind) => async (c, [day, cell]) => {
  const w = await needWorld(c);
  if (!w) return null;
  const now = nowSec();
  if (!isGroup(c) && c.citizen && n(c.citizen.checked_at) < now - 86400) { // pressing in the group proves it; in private Telegram is asked once a day
    if ((await K.inGroup(c, c.country.chat_id, c.userId)) === 'no') return c.answer(c.t('not_member'), true);
    await db.run(sql`UPDATE r_citizens SET checked_at = ${now} WHERE user_id = ${c.userId}`);
  }
  const x = kind === 'w' ? null : Number(cell);
  const got = await setMove({ userId: c.userId, world: w, slot: c.country.slot, countryId: c.country.id, day: Number(day), kind, cell: x, now });
  if (got !== 'ok') return c.answer(plain(got.wait ? c.t('mv_wait', { n: c.num(got.wait) }) : c.t(`mv_${got}`)), true);
  const countries = await countriesOf(w.id);
  await c.answer(plain(await moveText(c, w, countries, { kind, cell: x })), true);
  if (!isGroup(c)) return board(c, [kind === 'w' ? 'a' : kind]);
  if (!(await kvClaim(`bd:${c.country.id}`, 60))) return null;
  const kb = await boardKb(c, w, countries, c.country.slot);
  try {
    return await c.call('editMessageReplyMarkup', { chat_id: c.chatId, message_id: c.messageId, reply_markup: { inline_keyboard: kb } }, 'board');
  } catch {
    return null; // not changed, or too old
  }
};

async function news(c) {
  const w = await needWorld(c);
  if (!w) return null;
  const countries = await countriesOf(w.id);
  const lines = hotNews(c, w, countries).slice(0, 10);
  const own = w.night ? `${await paper(c, w, countries, c.country)}\n\n` : '';
  return c.show('news', `${own}${c.t('news', { day: c.num(w.state.day) })}\n${lines.length ? lines.join('\n') : c.t('news_none')}`, isGroup(c) ? null : [[c.menuBtn()]]);
}

async function top(c) {
  const w = await needWorld(c);
  if (!w) return null;
  const countries = await countriesOf(w.id);
  const rank = V.ranking(w.state);
  const line = ([slot, cells], i) => `${['🥇', '🥈', '🥉'][i] || `${c.num(i + 1)}.`} ${V.title(countries[slot])}${w.state.day < w.state.countries[slot].traitorTo ? ' 🗡' : ''} — ${c.num(cells)}`;
  const lines = rank.slice(0, 10).map(line);
  const mine = rank.findIndex(([s]) => s === c.country.slot);
  if (mine >= 10) lines.push('…', line(rank[mine], mine));
  return c.show('top', `${c.t('top', { day: c.num(w.state.day + 1), days: c.num(GAME.seasonDays) })}\n\n${lines.map((l) => c.dir(l)).join('\n')}\n\n${c.t('top_note')}`, isGroup(c) ? null : [
    ...[0, 5].map((i) => rank.slice(i, i + 5).filter(([s]) => s !== c.country.slot && countries[s]).map(([s]) => c.btn(V.flag(countries[s]), `dp:${countries[s].code}`))).filter((r) => r.length), [c.menuBtn()]]);
}

export const actions = {
  mv: board,
  a: move('a'),
  d: move('d'),
  s: move('s'),
  w: move('w'),
  ct: async (c) => {
    const w = await needWorld(c);
    return w && c.answer(plain(await moveText(c, w, await countriesOf(w.id), await myMove(c.userId, w.day))), true);
  },
  rm: async (c) => {
    if (isGroup(c) || !c.citizen) return c.answer(c.t('expired'), true);
    c.citizen.remind = n(c.citizen.remind) ? 0 : 1;
    await db.run(sql`UPDATE r_citizens SET remind = ${c.citizen.remind} WHERE user_id = ${c.userId}`);
    return board(c);
  },
};
export const commands = { move: (c) => board(c), news, top };
