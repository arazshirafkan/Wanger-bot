// The texts of the messages groups get unasked, built from what is stored (never from a run's memory):
// mail(row, country) gives { text, kb } or null when it no longer makes sense.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { plainContext } from './context.js';
import { esc, short } from './core/text.js';
import { whoAmI } from './core/peers.js';
import { kvGet, kvSet, nowSec } from './core/store.js';
import { choices, movedToday } from './moves.js';
import { cellCounts } from './night.js';
import { dayOf, endOf, GAME } from './rules.js';
import * as V from './views.js';
import { countriesOf, loadWorld, unpackState } from './worlds.js';

const n = (v) => Number(v || 0);

/**
 * The button of the Mini App. In private Telegram opens it by its address (every copy has its own); in groups only
 * a link works, and only once BotFather has a Main Mini App, so until then it leads to the private chat's /map.
 */
export async function appBtn(c) {
  if (Number(c.chatId) > 0) {
    const { id } = await whoAmI(c);
    return id ? { text: c.t('btn_app'), web_app: { url: `https://app${id}.tgcloud.ai/` } } : null;
  }
  return c.urlBtn(c.t('btn_app'), await link(c, (await hasMainApp(c)) ? 'startapp=map' : 'start=map'));
}

async function hasMainApp(c) {
  const [yes, at] = String((await kvGet('mainapp')) || '').split(':').map(Number);
  if (at > nowSec() - 3600) return yes === 1;
  const me = await c.call('getMe', {}, 'mainapp').catch(() => null);
  if (!me) return yes === 1;
  await kvSet('mainapp', `${me.has_main_web_app ? 1 : 0}:${nowSec()}`);
  return !!me.has_main_web_app;
}

export const link = async (c, query) => `https://t.me/${(await whoAmI(c)).username}?${query}`;

/** The buttons of today's shared board. The number of moves is on a button, so only the buttons change during the day. */
export async function boardKb(c, world, countries, slot) {
  const can = await choices(world, slot);
  const label = (icon, x) => `${icon} ${V.place(world, countries, x)}`;
  const rows = (list) => { const out = []; for (let i = 0; i < list.length; i += 3) out.push(list.slice(i, i + 3)); return out; };
  return [
    ...rows(can.attack.slice(0, 6).map((x) => c.btn(label(can.targets.includes(x) ? '🎯' : '⚔️', x), `a:${world.day}:${x}`))),
    ...rows(can.defend.slice(0, 3).map((x) => c.btn(label('🛡', x), `d:${world.day}:${x}`))),
    [c.btn(c.t('btn_work'), `w:${world.day}`), c.urlBtn(c.t('btn_more'), await link(c, 'start=mv'))],
    [c.btn(c.t('moved_count', { n: c.num(await movedToday(world.state.countries[slot].id, world.day)) }).replace(/\u200F/g, ''), `ct:${world.day}`), c.btn(c.t('btn_citizen'), 'cit')],
  ];
}

/** Last night's news of a world, the most exciting first, as lines. */
export function hotNews(c, world, countries) {
  const ev = world.night && world.night.events;
  if (!ev) return [];
  const name = (slot) => V.title(countries[slot]);
  const out = [];
  for (const [a, b] of ev.betrayed) out.push(c.t('hot_betray', { a: name(a), b: name(b) }));
  for (const a of ev.revolt) out.push(c.t('hot_revolt', { a: name(a) }));
  const took = new Map();
  for (const [, , by] of ev.taken) took.set(by, (took.get(by) || 0) + 1);
  for (const [a, k] of [...took].sort((x, y) => y[1] - x[1] || x[0] - y[0])) if (k >= 3) out.push(c.t('hot_big', { a: name(a), n: c.num(k) }));
  for (const a of ev.gone) out.push(c.t('hot_gone', { a: name(a) }));
  for (const a of ev.joined) out.push(c.t('hot_join', { a: name(a) }));
  const [lead] = V.ranking(world.state);
  if (lead) out.push(c.t('hot_lead', { a: name(lead[0]), n: c.num(lead[1]) }));
  return out;
}

const list = (c, world, cells) => `${cells.slice(0, 6).map((x) => `${V.landIcon(world.map.terrain[x])} ${V.cell(world, x)}`).join(', ')}${cells.length > 6 ? ' …' : ''}`;

/** Someone whose move did something last night, by name; the name is asked of Telegram now and not kept. */
async function hero(c, world, country, took) {
  const rows = await db.all(sql`SELECT user_id, kind, cell FROM r_moves WHERE day = ${world.day - 1} AND country_id = ${country.id} AND world_id = ${world.id} ORDER BY (user_id * ${world.day}) % 997, user_id LIMIT 200`);
  const best = rows.find((m) => m.kind === 'a' && took.includes(n(m.cell))) || rows.find((m) => m.kind === 'd') || rows[0];
  if (!best) return null;
  try {
    const m = await c.call('getChatMember', { chat_id: country.chat_id, user_id: n(best.user_id) }, 'hero');
    return m.user && m.user.first_name && !['left', 'kicked'].includes(m.status) ? esc(short(m.user.first_name, 40)) : null;
  } catch {
    return null; // Telegram doesn't tell bots that aren't admins everything
  }
}

/** The night's newspaper, for the world's open day. */
export async function paper(c, world, countries, country) {
  const slot = country.slot;
  const me = world.state.countries[slot];
  const past = await db.get(sql`SELECT count(*) AS k FROM r_outbox WHERE country_id = ${country.id} AND kind = 'paper' AND status = 'dropped' AND day < ${world.day}
    AND day > COALESCE((SELECT max(day) FROM r_outbox WHERE country_id = ${country.id} AND status IN ('sent', 'uncertain') AND slot = 1 AND day < ${world.day}), 0)`);
  const days = Math.min(5, 1 + n(past.k));
  const then = await db.get(sql`SELECT state FROM r_nights WHERE world_id = ${world.id} AND day = ${world.day - days}`);
  const before = then ? unpackState(then.state).owner : world.state.owner;
  const took = [];
  const lost = [];
  world.state.owner.forEach((o, x) => { if (o === slot && before[x] !== slot) took.push(x); else if (o !== slot && before[x] === slot) lost.push(x); });
  const ev = (world.night && world.night.events) || { held: [], revolt: [], joined: [] };
  const fresh = ev.joined.includes(slot);
  const held = ev.held.filter((h) => h[1] === slot).length;
  const lines = [c.t('paper', { day: c.num(world.state.day), country: V.title(country) }), ''];
  if (days > 1) lines.push(c.t('paper_missed', { n: c.num(days) }));
  if (took.length && !fresh) lines.push(c.t('paper_took', { n: c.num(took.length), list: list(c, world, took) }));
  if (lost.length) lines.push(c.t('paper_lost', { n: c.num(lost.length), list: list(c, world, lost) }));
  if (held) lines.push(c.t('paper_held', { n: c.num(held) }));
  if (ev.revolt.includes(slot)) lines.push(c.t('paper_revolt'));
  if (!took.length && !lost.length && !held) lines.push(c.t('paper_quiet'));
  const who = fresh ? null : await hero(c, world, country, took);
  if (who) lines.push(c.t('paper_hero', { name: who }));
  const rank = V.ranking(world.state);
  lines.push(c.t('paper_sum', { cells: c.num(cellCounts(world.state)[slot]), rank: c.num(rank.findIndex(([s]) => s === slot) + 1), all: c.num(rank.length), coins: c.num(me.coins) }));
  const [hot] = hotNews(c, world, countries);
  if (hot) lines.push('', c.t('paper_world'), hot);
  lines.push('', c.t('paper_link', { url: await link(c, 'startgroup=go') })); // in the text too: buttons don't survive forwarding
  return lines.join('\n');
}

const kinds = {
  async open(c, row, country, world, countries) {
    const text = c.t('open', { country: V.title(country), all: c.num(world.state.countries.length), days: c.num(GAME.seasonDays), shield: c.num(GAME.startShield) });
    return { text, kb: await boardKb(c, world, countries, country.slot) };
  },
  async paper(c, row, country, world, countries) {
    if (world.day !== n(row.day)) return null; // a newer night has its own
    return { text: await paper(c, world, countries, country), kb: [...(await boardKb(c, world, countries, country.slot)), [c.urlBtn(c.t('btn_own'), await link(c, 'startgroup=go'))]] };
  },
  async remind(c, row, country, world, countries) {
    const day = dayOf(nowSec());
    if (n(row.day) !== day || world.day !== day) return null;
    const h = Math.max(1, Math.round((endOf(day) - nowSec()) / 3600));
    return { text: c.t('remind_group', { h: c.num(h), n: c.num(await movedToday(country.id, day)), country: V.title(country) }), kb: await boardKb(c, world, countries, country.slot) };
  },
  async offer(c, row, country, world, countries, data) {
    const p = await db.get(sql`SELECT id FROM r_pacts WHERE id = ${data.pact} AND status = 'asked' AND to_day > ${world.day}`);
    const from = countries.find((k) => k && k.id === data.from);
    return p && from ? { text: c.t('mail_offer', { country: V.title(from), n: c.num(GAME.pactDays) }), kb: [[c.btn(c.t('btn_accept'), `ac:${n(p.id)}`), c.btn(c.t('btn_refuse'), `rf:${n(p.id)}`)]] } : null;
  },
  async signed(c, row, country, world, countries, data) {
    const from = countries.find((k) => k && k.id === data.from);
    return from ? { text: c.t('mail_signed', { country: V.title(from) }) } : null;
  },
  async say(c, row, country, world, countries, data) {
    const from = countries.find((k) => k && k.id === data.from);
    return from ? { text: c.t(`mail_say_${data.say}`, { country: V.title(from) }), kb: [[c.btn(V.plainTitle(from), `dp:${from.code}`)]] } : null;
  },
};

/** The season's result, whole from its row: the country may be in a new world by now. */
function final(c, country, data) {
  const lines = [c.t('final', { country: V.title(country), rank: c.num(data.rank), all: c.num(data.all), score: c.num(data.score), winner: data.winner })];
  if (data.titles.length) lines.push('', ...data.titles.map((t) => c.t(`title_${t}`)));
  if (data.again) lines.push('', c.t('final_next'));
  return { text: lines.join('\n'), kb: data.again ? null : [[c.btn(c.t('btn_citizen'), 'cit')]] };
}

export async function mail(row, country) {
  if (country && row.kind === 'final') {
    const c = plainContext(country.chat_id, null);
    c.lang = country.lang;
    return final(c, country, JSON.parse(row.data));
  }
  if (!country || !Object.prototype.hasOwnProperty.call(kinds, row.kind)) return null;
  const c = plainContext(country.chat_id, null);
  c.lang = country.lang;
  const world = await loadWorld(n(row.world_id));
  if (!world || world.id !== country.world_id || country.slot === null) return null;
  return kinds[row.kind](c, row, country, world, await countriesOf(world.id), row.data ? JSON.parse(row.data) : {});
}
