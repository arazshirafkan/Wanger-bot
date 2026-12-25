// The bot's screens and buttons, in groups and in private. A group's country is the group's own; in private it
// is the country the person is a citizen of. The core doesn't gate groups (no mother-bot check, no forced
// join), so guard() here does; ordinary members are never asked to join anything.
//
// Buttons (callback_data): new, dice, col, emb, okc (founding) · cit (citizen) · rl realm · mp map ·
// st settings, gl:<lang>, mu mute, del / delok · hp help · fg / fgok forget me
import * as mother from './core/mother.js';
import { checkJoin } from './core/join.js';
import { fromTelegram, LANG_NAMES, LANGS, pickLang, t } from './core/i18n.js';
import { whoAmI } from './core/peers.js';
import { nowSec } from './core/store.js';
import { parseCommand } from './core/text.js';
import { urlBtn } from './core/tg.js';
import { db } from 'sdk';
import { sql } from 'sdk/db';
import * as K from './countries.js';
import { cleanName, inventName } from './names.js';
import { cellCounts } from './night.js';
import { COLORS, dayOf, EMBLEMS, GAME, MIN_CITIZENS, NAME_MAX, SWITCH_WAIT_DAYS } from './rules.js';
import { resolveWorld } from './clock.js';
import { movedToday } from './moves.js';
import { appBtn } from './mail.js';
import { pactLines } from './politics.js';
import { cups } from './seasons.js';
import * as V from './views.js';
import { countriesOf, loadWorld, queueLength } from './worlds.js';

const n = (v) => Number(v || 0);
/** Every button and command of the game, by name; lib/bot.js fills them in from the modules. */
export const menu = {};
export const words = {};
export const isGroup = (c) => Number(c.chatId) < 0;

export const botLink = async (c, query) => `https://t.me/${(await whoAmI(c)).username}?${query}`;

/** The country this update is about (c.country), and in a group its language. */
async function setCountry(c) {
  if (isGroup(c)) {
    c.country = await K.byChat(c.chatId);
    if (c.country) c.lang = c.country.lang;
  } else {
    c.citizen = await K.citizen(c.userId);
    c.country = c.citizen ? await K.byId(c.citizen.country_id) : null;
  }
}

/** The mother bot's ban and maintenance, for groups (the core only checks private chats). */
async function guard(c) {
  const g = await mother.peek(c.userId, { admin: c.isOwner });
  if (g.ok) return true;
  if (c.callbackId) await c.answer(t(c.lang, g.reason === 'ban' ? 'gate_ban' : 'gate_closed'), true);
  return false;
}

/** Only for the group's admins. In private: an admin of the group of one's own country. */
export async function adminOnly(c) {
  if (c.country && (await K.isAdmin(c, c.country.chat_id, c.userId))) return true;
  if (c.callbackId) await c.answer(c.t('admin_only'), true);
  else await c.send('admin_only', c.t('admin_only'));
  return false;
}

// ---------- private ----------

export async function start(c, arg = '') {
  await setCountry(c);
  if (arg === 'mv') return menu.mv(c, []);
  if (arg === 'map') return map(c);
  const kb = [];
  if (c.country) kb.push([c.btn(c.t('btn_move'), 'mv')], [c.btn(c.t('btn_realm'), 'rl'), c.btn(c.t('btn_map'), 'mp')]);
  kb.push([urlBtn(c.t('btn_add'), await botLink(c, 'startgroup=go'))]);
  kb.push([c.btn(c.t('btn_help'), 'hp'), c.btn(c.t('btn_forget'), 'fg')], [c.backupBtn(), c.langBtn()]);
  return c.show('menu', `${c.t('menu')}\n\n${c.country ? c.t('menu_country', { country: V.title(c.country) }) : c.t('menu_none')}`, kb);
}

const help = (c) => c.show('help', c.t('help', { min: c.num(MIN_CITIZENS), cap: c.num(GAME.maxCaptures) }), isGroup(c) ? null : [[c.menuBtn()]]);

// ---------- founding a country ----------

async function hello(c) {
  if (!c.country) c.country = await K.ensure(c.chatId, c.lang);
  if (c.country.status === 'founding') return invite(c);
  if (c.country.status !== 'setup') return realm(c);
  return c.send('hello', c.t('hello', { min: c.num(MIN_CITIZENS) }), [[c.btn(c.t('btn_new'), 'new')], [c.btn(c.t('btn_lang'), 'gl')]]);
}

const setupScreen = (c) => c.show('setup', c.t('setup', { country: V.title(c.country), color: V.color(c.country), max: c.num(NAME_MAX) }), [
  [c.btn(c.t('btn_dice'), 'dice')],
  [c.btn(`${V.color(c.country)} ${c.t('btn_color')}`, 'col'), c.btn(`${V.flag(c.country)} ${c.t('btn_emblem')}`, 'emb')],
  [c.btn(c.t('btn_done'), 'okc')],
]);

/** Changes the look of a country that isn't on the map yet. */
async function restyle(c, set) {
  if (!(await adminOnly(c))) return null;
  if (!['setup', 'founding'].includes(c.country.status)) return c.answer(c.t('too_late'), true);
  await db.run(sql`UPDATE r_countries SET name = ${set.name || c.country.name}, color = ${set.color ?? c.country.color}, emblem = ${set.emblem ?? c.country.emblem} WHERE id = ${c.country.id}`);
  Object.assign(c.country, set);
  return setupScreen(c);
}

async function invite(c) {
  const have = await K.citizenCount(c.country.id);
  return c.show('invite', c.t('invite', { country: V.title(c.country), n: c.num(have), min: c.num(MIN_CITIZENS), min2: c.num(SWITCH_WAIT_DAYS) }), [
    [c.btn(c.t('btn_citizen'), 'cit')],
    [c.btn(c.t('btn_realm'), 'rl')],
  ]);
}

async function rename(c, arg) {
  if (!c.country || !(await adminOnly(c))) return null;
  if (!['setup', 'founding'].includes(c.country.status)) return c.send('too_late', c.t('too_late'));
  const name = cleanName(arg);
  if (!name) return c.send('name_bad', c.t('name_bad', { max: c.num(NAME_MAX) }));
  await db.run(sql`UPDATE r_countries SET name = ${name} WHERE id = ${c.country.id}`);
  c.country.name = name;
  return setupScreen(c);
}

async function becomeCitizen(c) {
  const k = c.country;
  if (!k || ['setup', 'blocked', 'gone'].includes(k.status)) return c.answer(c.t('expired'), true);
  if ((await K.inGroup(c, k.chat_id, c.userId)) === 'no') return c.answer(c.t('not_member'), true);
  const got = await K.enroll(c.userId, k);
  if (got === 'ask') {
    const old = await K.byId((await K.citizen(c.userId)).country_id);
    return c.answer(c.t('cit_ask', { old: V.plainTitle(old), n: c.num(SWITCH_WAIT_DAYS) }), true);
  }
  if (got === 'already') {
    await c.answer(c.t('cit_already'));
    const placed = await K.tryQueue(k); // a country that came back with its people
    return placed ? announceQueue(c, placed) : null;
  }
  if (got === 'no_switch' || got === 'lost') return c.answer(c.t(got === 'lost' ? 'expired' : 'cit_no_switch'), true);
  await c.answer(c.t('cit_ok', { country: V.plainTitle(k) }), true);
  await mother.track(c.userId, got === 'ok');
  const placed = await K.tryQueue(k);
  if (placed) return announceQueue(c, placed);
  return k.status === 'founding' ? invite(c) : null;
}

async function announceQueue(c, placed) {
  if (placed === 'open') return null; // the new world's own message comes to every group
  return c.send('queue', c.t(placed === 'joined' ? 'queue_joined' : 'queue', { country: V.title(c.country), n: c.num(await queueLength()) }));
}

// ---------- the country and the map ----------

export async function noCountry(c) {
  if (isGroup(c)) return hello(c);
  return c.show('no_country', c.t('menu_none'), [[urlBtn(c.t('btn_add'), await botLink(c, 'startgroup=go'))], [c.menuBtn()]]);
}

/** The country's world, or a message why there is none yet. */
export async function needWorld(c) {
  if (!c.country) { await noCountry(c); return null; }
  if (c.country.world_id && (await resolveWorld(c.country.world_id)) !== 'done') { // another run is at it: try again in a moment
    if (c.callbackId) await c.answer(c.t('expired'), true);
    else await c.send('busy', c.t('expired'));
    return null;
  }
  c.country = await K.byId(c.country.id); // the night may have put it on the map
  const k = c.country;
  if (k.status === 'live' && k.world_id && k.slot !== null) {
    const w = await loadWorld(k.world_id);
    if (w && w.status === 'frozen') { await (c.callbackId ? c.answer(c.t('frozen'), true) : c.send('frozen', c.t('frozen'))); return null; }
    if (w) return w;
  }
  if (k.status === 'blocked') await c.show('blocked', c.t('blocked'));
  else if (k.status === 'setup' || k.status === 'founding') { if (isGroup(c)) await hello(c); else await c.show('founding', c.t('founding', { country: V.title(k) }), [[c.menuBtn()]]); }
  else if (k.world_id) await c.show('queue_joined', c.t('queue_joined', { country: V.title(k) }));
  else await c.show('queue', c.t('queue', { country: V.title(k), n: c.num(await queueLength()) }));
  return null;
}

const navigation = (c) => [[c.btn(c.t('btn_realm'), 'rl'), c.btn(c.t('btn_map'), 'mp')], ...(isGroup(c) ? [] : [[c.menuBtn()]])];

async function realm(c) {
  const w = await needWorld(c);
  if (!w) return null;
  const k = c.country;
  const me = w.state.countries[k.slot];
  const now = nowSec();
  const rank = V.ranking(w.state).findIndex(([s]) => s === k.slot) + 1;
  const { h, m } = V.left(dayOf(now), now);
  const lines = [
    c.t('realm', {
      country: V.title(k), color: V.color(k), day: c.num(w.state.day + 1), days: c.num(GAME.seasonDays), cells: c.num(cellCounts(w.state)[k.slot]), rank: c.num(rank),
      all: c.num(w.state.countries.length), citizens: c.num(await K.citizenCount(k.id)), moved: c.num(await movedToday(k.id, w.day)), coins: c.num(me.coins), h: c.num(h), m: c.num(m),
    }),
  ];
  if (w.state.day < me.shieldTo) lines.push(c.t('realm_shield', { n: c.num(me.shieldTo - w.state.day) }));
  if (w.state.day < me.traitorTo) lines.push(c.t('realm_traitor', { n: c.num(me.traitorTo - w.state.day) }));
  const won = await cups(c, k.id);
  if (won) lines.push(won);
  lines.push(...(await pactLines(c, w, await countriesOf(w.id), k.slot)));
  return c.show('realm', lines.join('\n'), isGroup(c) ? [[c.btn(c.t('btn_move'), 'mv'), c.btn(c.t('btn_map'), 'mp')], [c.btn(c.t('btn_pacts'), 'pc'), c.btn(c.t('btn_citizen'), 'cit')]] : [[c.btn(c.t('btn_move'), 'mv'), c.btn(c.t('btn_map'), 'mp')], [c.btn(c.t('btn_pacts'), 'pc'), c.menuBtn()]]);
}

async function map(c) {
  const w = await needWorld(c);
  if (!w) return null;
  const countries = await countriesOf(w.id);
  const near = V.neighbours(w, c.country.slot).slice(0, 8).map((s) => V.title(countries[s]));
  return c.show('map', `${V.mapRows(w, countries, c.country.slot)}\n\n${c.t('map_key', { color: V.color(c.country), near: near.length ? near.join(' · ') : '—' })}`, [[await appBtn(c)].filter(Boolean), ...navigation(c)].filter((r) => r.length));
}

// ---------- settings ----------

async function settings(c) {
  if (!c.country) return noCountry(c);
  if (!(await adminOnly(c))) return null;
  const k = c.country;
  return c.show('settings', c.t('settings', { country: V.title(k), lang: LANG_NAMES[k.lang] || k.lang, mute: c.t(`mute_${n(k.mute)}`) }), [
    [c.btn(c.t('btn_lang'), 'gl'), c.btn(c.t('btn_mute'), 'mu')],
    [c.btn(c.t('btn_delete'), 'del')],
  ]);
}

async function groupLang(c, [lang]) {
  if (!c.country) return noCountry(c);
  if (!(await adminOnly(c))) return null;
  if (!LANGS.includes(lang)) {
    const kb = [];
    for (let i = 0; i < LANGS.length; i += 2) kb.push(LANGS.slice(i, i + 2).map((l) => c.btn(`${l === c.country.lang ? '✅ ' : ''}${LANG_NAMES[l]}`, `gl:${l}`)));
    return c.show('group_lang', c.t('group_lang'), kb);
  }
  await db.run(sql`UPDATE r_countries SET lang = ${lang} WHERE id = ${c.country.id}`);
  c.country.lang = lang;
  if (isGroup(c)) c.lang = lang;
  return c.country.status === 'setup' ? c.show('hello', c.t('hello', { min: c.num(MIN_CITIZENS) }), [[c.btn(c.t('btn_new'), 'new')], [c.btn(c.t('btn_lang'), 'gl')]]) : settings(c);
}

// ---------- what the buttons do ----------

export const actions = {
  hp: help,
  rl: realm,
  mp: map,
  cit: becomeCitizen,
  st: settings,
  gl: groupLang,
  /** The founder must have joined the forced channels; nobody else in the group is ever asked. */
  new: async (c) => {
    if (!isGroup(c) || !c.country) return c.answer(c.t('expired'), true);
    if (c.country.status !== 'setup') return invite(c);
    if (!(await adminOnly(c))) return null;
    const join = await checkJoin(c, c.userId);
    if (!join.ok) {
      await c.answer(c.t('founder_join'), true);
      return c.show('founder_join', c.t('founder_join'), [...join.missing.filter((ch) => ch.url).map((ch) => [urlBtn(`📢 ${ch.title}`, ch.url)]), [c.btn(c.t('btn_joined'), 'new')]]);
    }
    return setupScreen(c);
  },
  dice: (c) => restyle(c, { name: inventName() }),
  col: (c) => restyle(c, { color: (c.country.color + 1) % COLORS.length }),
  emb: (c) => restyle(c, { emblem: (c.country.emblem + 1) % EMBLEMS.length }),
  okc: async (c) => {
    if (!isGroup(c) || !c.country || !(await adminOnly(c))) return null;
    let members = 0;
    try {
      members = n(await c.call('getChatMemberCount', { chat_id: c.chatId }));
    } catch {
      members = 0;
    }
    await db.run(sql`UPDATE r_countries SET status = 'founding', founder = ${c.userId}, members = ${members} WHERE id = ${c.country.id} AND status = 'setup'`);
    c.country.status = c.country.status === 'setup' ? 'founding' : c.country.status;
    return invite(c);
  },
  mu: async (c) => {
    if (!c.country || !(await adminOnly(c))) return null;
    c.country.mute = (n(c.country.mute) + 1) % 3;
    await db.run(sql`UPDATE r_countries SET mute = ${c.country.mute} WHERE id = ${c.country.id}`);
    return settings(c);
  },
  del: async (c) => {
    if (!c.country || !(await adminOnly(c))) return null;
    return c.show('delete_ask', c.t('delete_ask', { country: V.title(c.country) }), [[c.btn(c.t('btn_delete'), 'delok')], [c.btn(c.t('btn_cancel'), 'st')]]);
  },
  delok: async (c) => {
    if (!c.country || !(await adminOnly(c))) return null;
    await db.run(sql`DELETE FROM r_citizens WHERE country_id = ${c.country.id}`);
    await db.run(sql`DELETE FROM r_commanders WHERE country_id = ${c.country.id}`);
    // on the map: the land is given up tonight; not yet on it: just a new start
    await db.run(sql`UPDATE r_countries SET status = CASE WHEN status = 'live' THEN 'gone' WHEN status = 'blocked' THEN 'blocked' ELSE 'setup' END,
      world_id = CASE WHEN status = 'live' THEN world_id ELSE NULL END, founder = NULL WHERE id = ${c.country.id}`);
    return c.show('deleted', c.t('deleted'));
  },
  fg: (c) => c.show('forget_ask', c.t('forget_ask'), [[c.btn(c.t('btn_forget'), 'fgok')], [c.menuBtn()]]),
  fgok: async (c) => {
    if (isGroup(c)) return c.answer(c.t('expired'), true);
    await K.forget(c.userId);
    return c.show('forgotten', c.t('forgotten'), [[c.menuBtn()]]);
  },
};

/** Commands, the same in groups and in private. */
export const commands = {
  help,
  realm,
  map,
  settings,
  name: rename,
};

/** A function for createBot's callbacks / commands: private chats, already gated and joined by the core. */
export const inPrivate = (fn) => async (c, args, extra) => {
  await setCountry(c);
  return fn(c, args, extra);
};

// ---------- groups ----------

export async function onGroupMessage(c, msg) {
  const cmd = parseCommand(msg.text);
  if (!cmd) return null; // nothing else people write is looked at
  const run = cmd.name === 'start' ? hello : Object.prototype.hasOwnProperty.call(words, cmd.name) && words[cmd.name];
  if (!run) return null;
  const to = /^\/\w+@(\w+)/.exec(msg.text.trim());
  if (to && to[1].toLowerCase() !== String((await whoAmI(c)).username).toLowerCase()) return null; // for another bot, or another copy of this one
  await setCountry(c);
  if (!(await guard(c))) return null;
  if (c.country && c.country.status === 'blocked') return c.send('blocked', c.t('blocked'));
  if (c.country && (c.country.away_since !== null || (c.country.status === 'gone' && cmd.name === 'start'))) {
    await K.comeBack(c.chatId);
    c.country = await K.byChat(c.chatId);
  }
  await run(c, cmd.arg, msg);
  return mother.track(c.userId);
}

export async function onGroupButton(c, q) {
  if (!q.message || !q.message.chat || Number(q.message.chat.id) >= 0) return null;
  try {
    await setCountry(c);
    if (!(await guard(c))) return null;
    if (c.country && c.country.status === 'blocked') return await c.answer(c.t('blocked'), true);
    const [name, ...args] = String(q.data || '').split(':');
    if (!Object.prototype.hasOwnProperty.call(menu, name)) return await c.answer(c.t('expired'), true);
    await menu[name](c, args, q);
    return await mother.track(c.userId);
  } catch (err) {
    // the core's own handling would post the technical details into the group when the owner pressed
    console.error('group button failed:', err);
    await mother.reportError('realms/group button', err);
    return c.answer(c.t('error'), true);
  }
}

/** my_chat_member in a group: the bot came, went, or came back. */
export async function onGroupMembership(c, u) {
  const status = u.new_chat_member && u.new_chat_member.status;
  const before = u.old_chat_member && u.old_chat_member.status;
  const here = (s) => s === 'member' || s === 'administrator' || (s === 'restricted');
  if (u.chat.type === 'channel') return null;
  if (!here(status)) return K.leave(u.chat.id);
  await K.comeBack(u.chat.id);
  if (here(before)) return null;
  await setCountry(c);
  if (!c.country) {
    c.lang = pickLang(null, u.from && fromTelegram(u.from.language_code));
    c.country = await K.ensure(u.chat.id, c.lang);
  }
  if (c.country.status === 'blocked') return null;
  return hello(c);
}
