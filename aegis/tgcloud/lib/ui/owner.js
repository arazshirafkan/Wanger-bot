/*
 * The owner panel (private chat, OWNER_ID only — router.js checks before calling anything here):
 * the root screen, statistics and forced-join channel management. Broadcasts: owner_bc.js.
 *
 * callback_data: op (panel) · sa (the management sections — ui/admin.js) · os (stats; refreshes stale member counts) · oj (forced-join list) ·
 * oj:a (add: asks for the channel) · oj:r:<id> (remove?) · oj:y:<id> (remove!) · oj:u:<id> / oj:d:<id>
 * (move up / down) · oj:t (on/off) · oj:c (re-check the bot's admin rights) · oj:s:<id> (set up a channel Aegis is an admin of
 * but never set up: it gets its panel and protections) · ox (cancel an input).
 * Pending input (aegis_states): join_add — the next message names a channel.
 * 💝 Gifts to the creator (everyone's side gf…, the owner's og…): the section at the end of this file.
 */
import { MAX_JOIN_CHANNELS, MEMBER_COUNT_REFRESH, OWNER_ID, STATS_TZ_OFFSET_MIN } from '../config.js';
import * as audit from '../core/audit.js';
import { answer, appBtn, appUrl, btn, call, describeError, edit, me, screen, send, tryCall, urlBtn } from '../core/tg.js';
import { countSince } from '../core/errors.js';
import * as kv from '../core/kv.js';
import * as state from '../core/state.js';
import { tzOf } from '../core/clock.js';
import { dayStart, esc, fullName, iso, nowSec, RLM, short, toInt } from '../core/util.js';
import * as bc from '../engines/broadcast.js';
import * as admins from '../engines/admins.js';
import * as chats from '../engines/chats.js';
import * as settings from '../engines/settings.js';
import * as join from '../engines/join.js';
import { gifts, stars } from '../engines/system.js';
import * as users from '../engines/users.js';
import { dur, isRtl, num, pickLang, t } from '../i18n/index.js';
import { onBotMembership } from './group.js';

const back = (lang, data = 'op') => [btn(t(lang, 'common.back'), data)];
const cancelRow = (lang) => [btn(t(lang, 'common.cancel'), 'ox')];

/* ---------- root ---------- */

export async function panel(ctx, lang, place = null) {
  await state.clear(OWNER_ID);
  const s = await kv.all(ctx);
  const c = await chats.counts();
  const active = await bc.active();
  const lines = [
    t(lang, 'owner.title'),
    '',
    t(lang, 'owner.summary_users', { n: await users.countReachable() }),
    t(lang, 'owner.summary_chats', { groups: c.groups, channels: c.channels }),
    t(lang, 'owner.summary_join', { state: t(lang, join.enabled(s) ? 'common.on' : 'common.off'), n: await join.count() }),
  ];
  if (active) lines.push(t(lang, 'owner.summary_bc', { id: Number(active.id), status: t(lang, `bc.st_${active.status}`) }));
  if (s.shutdown === '1') lines.push('', t(lang, 'owner.summary_shutdown'));
  const rows = [
    [btn(t(lang, 'owner.btn_stats'), 'os'), btn(t(lang, 'owner.btn_status'), 'sy:st')],
    [btn(t(lang, 'owner.btn_join'), 'oj'), btn(t(lang, 'owner.btn_bc'), 'ob')],
    [btn(t(lang, 'owner.btn_admin'), 'sa')],
    [btn(t(lang, 'owner.btn_main'), 'mm')],
  ];
  return screen(ctx, OWNER_ID, place, lines.join('\n'), rows, 'owner');
}

/* ---------- stats ---------- */

export async function stats(ctx, lang, place = null) {
  const now = nowSec();
  const stale = await chats.refreshStaleCounts(ctx, MEMBER_COUNT_REFRESH, 3000);
  const u = await users.counts(now, dayStart(now, STATS_TZ_OFFSET_MIN));
  const c = await chats.counts();
  const lines = [
    t(lang, 'stats.title'),
    '',
    t(lang, 'stats.started', { n: u.started }),
    t(lang, 'stats.reachable', { n: u.reachable }),
    t(lang, 'stats.blocked', { n: u.blocked }),
    t(lang, 'stats.new', { today: u.newToday, week: u.newWeek }),
    t(lang, 'stats.active', { d1: u.active24h, d7: u.active7d }),
    '',
    t(lang, 'stats.chats', { groups: c.groups, channels: c.channels }),
    t(lang, 'stats.members', { n: c.members }),
  ];
  if (stale > 0) lines.push(t(lang, 'stats.members_stale', { n: stale }));
  lines.push('', t(lang, 'stats.errors', { n: await countSince(now - 86400) }), '', t(lang, 'stats.note'));
  return screen(ctx, OWNER_ID, place, lines.join('\n'), [[btn(t(lang, 'common.refresh'), 'os')], back(lang)], 'owner-stats');
}

/* ---------- forced join ---------- */

async function refreshStale(ctx, chans, all) {
  const botId = (await me(ctx)).id;
  const limit = nowSec() - 600;
  for (const ch of chans) if (all || Number(ch.checked_at) < limit) await join.refreshChannel(ctx, ch, botId);
}

/*
 * A channel Aegis checks memberships in (it is an admin there) but never set up: no my_chat_member reached it, so it
 * has no panel in anyone's «My chats» and none of a channel's protections. Groups set themselves up with /config.
 */
async function needsSetup(ch) {
  if (Number(ch.bot_admin) !== 1 || !Number(ch.chat_id)) return false;
  const c = await chats.get(Number(ch.chat_id));
  return !c || (c.type === 'channel' && (!Number(c.registered) || !Number(c.active)));
}

/* Sets such a channel up at the owner's word, as if Aegis had just been added there: the owner gets its details in private. */
async function setupChannel(ctx, lang, ch) {
  const chat = await call(ctx, 'getChat', { chat_id: Number(ch.chat_id) }, 'join-setup-chat');
  if (chat.type !== 'channel') return t(lang, 'join.setup_not_channel');
  const m = await call(ctx, 'getChatMember', { chat_id: chat.id, user_id: (await me(ctx)).id }, 'join-setup-bot');
  if (m.status !== 'administrator' && m.status !== 'creator') return t(lang, 'join.setup_not_admin');
  const owner = await users.get(OWNER_ID);
  const from = { id: OWNER_ID, is_bot: false, first_name: (owner && owner.first_name) || 'Owner' };
  await onBotMembership(ctx, { chat: { id: chat.id, type: 'channel', title: chat.title, ...(chat.username ? { username: chat.username } : {}) }, from, date: nowSec(),
    old_chat_member: { status: 'left', user: m.user }, new_chat_member: m }, lang);
  const c = await chats.get(chat.id);
  return c && Number(c.registered) && Number(c.active) ? null : t(lang, 'join.setup_not_admin');
}

export async function joinScreen(ctx, lang, place = null, { notice = '', recheck = false } = {}) {
  const s = await kv.all(ctx);
  const chans = await join.list();
  await refreshStale(ctx, chans, recheck);
  const on = join.enabled(s);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'join.admin_title', { state: t(lang, on ? 'common.on' : 'common.off'), n: chans.length, max: MAX_JOIN_CHANNELS }), '');
  const bad = chans.filter((ch) => Number(ch.bot_admin) !== 1);
  if (bad.length) lines.push(t(lang, 'join.admin_warn', { n: bad.length }), '');
  const unset = new Set();
  for (const ch of chans) if (await needsSetup(ch)) unset.add(Number(ch.id));
  if (unset.size) lines.push(t(lang, 'join.admin_setup_warn', { n: unset.size }), '');
  if (!chans.length) lines.push(t(lang, 'join.admin_empty'));
  chans.forEach((ch, i) => {
    const ok = Number(ch.bot_admin) === 1;
    const vars = { i: i + 1, title: iso(join.channelTitle(ch), 40), uname: ch.username ? `@${esc(ch.username)}` : t(lang, 'join.private') };
    lines.push(t(lang, ok ? (unset.has(Number(ch.id)) ? 'join.admin_item_setup' : 'join.admin_item') : 'join.admin_item_bad', vars));
  });
  lines.push('', t(lang, 'join.admin_hint'));
  const rows = chans.map((ch, i) => [
    btn('⬆️', `oj:u:${ch.id}`), btn('⬇️', `oj:d:${ch.id}`), btn(t(lang, 'join.btn_remove', { i: i + 1 }), `oj:r:${ch.id}`),
    ...(unset.has(Number(ch.id)) ? [btn(t(lang, 'join.btn_setup', { i: i + 1 }), `oj:s:${ch.id}`)] : []),
  ]);
  if (chans.length < MAX_JOIN_CHANNELS) rows.push([btn(t(lang, 'join.btn_add'), 'oj:a')]);
  rows.push([btn(t(lang, on ? 'join.btn_turn_off' : 'join.btn_turn_on'), 'oj:t'), btn(t(lang, 'join.btn_recheck'), 'oj:c')]);
  rows.push(back(lang));
  return screen(ctx, OWNER_ID, place, lines.join('\n'), rows, 'owner-join');
}

/* @name, t.me/name, https://t.me/name, -100…, or a bare id → a chat_id for getChat; null if none. */
export function parseChannelInput(text) {
  const s = String(text || '').trim();
  let m = /^@([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(s);
  if (m) return `@${m[1]}`;
  m = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i.exec(s);
  if (m) return `@${m[1]}`;
  if (/^-100\d{6,16}$/.test(s)) return toInt(s);
  if (/^\d{6,16}$/.test(s)) return toInt(`-100${s}`);
  return null;
}

/* The owner's message while join_add is pending. */
export async function joinAddInput(ctx, lang, message) {
  const origin = message.forward_origin;
  let ref = null;
  if (origin && origin.type === 'channel' && origin.chat) ref = origin.chat.id;
  else if (message.forward_from_chat) ref = message.forward_from_chat.id;
  else ref = parseChannelInput(message.text);
  const retry = [cancelRow(lang)];
  if (ref === null) return send(ctx, OWNER_ID, t(lang, 'join.add_bad_input'), retry, 'join-add-bad');
  if (await join.count() >= MAX_JOIN_CHANNELS) {
    await state.clear(OWNER_ID);
    return joinScreen(ctx, lang, null, { notice: t(lang, 'join.add_limit', { max: MAX_JOIN_CHANNELS }) });
  }
  let chat;
  try {
    chat = await call(ctx, 'getChat', { chat_id: ref }, 'join-add-chat');
  } catch (err) {
    return send(ctx, OWNER_ID, t(lang, 'join.add_not_found', { error: esc(describeError(err)) }), retry, 'join-add-missing');
  }
  if (chat.type !== 'channel' && chat.type !== 'supergroup') return send(ctx, OWNER_ID, t(lang, 'join.add_bad_type'), retry, 'join-add-type');
  const title = chat.title || (chat.username ? `@${chat.username}` : String(chat.id));
  if (await join.findDuplicate(chat.id, chat.username)) {
    await state.clear(OWNER_ID);
    return joinScreen(ctx, lang, null, { notice: t(lang, 'join.add_exists', { title: iso(title) }) });
  }
  let admin = false;
  try {
    const m = await call(ctx, 'getChatMember', { chat_id: chat.id, user_id: (await me(ctx)).id }, 'join-add-admin');
    admin = m.status === 'administrator' || m.status === 'creator';
  } catch (err) {
    admin = false;
  }
  let link = null;
  if (!chat.username) {
    link = chat.invite_link || null;
    if (!link && admin) {
      try {
        link = await call(ctx, 'exportChatInviteLink', { chat_id: chat.id }, 'join-add-link');
      } catch (err) {
        link = null;
      }
    }
    if (!link) return send(ctx, OWNER_ID, t(lang, 'join.add_need_link', { title: iso(title) }), retry, 'join-add-link-missing');
  }
  const id = await join.add({ chatId: chat.id, username: chat.username || null, title, inviteLink: link, botAdmin: admin });
  await state.clear(OWNER_ID);
  if (!id) return joinScreen(ctx, lang, null, { notice: t(lang, 'join.add_exists', { title: iso(title) }) });
  await join.bumpRev(ctx);
  await audit.log(OWNER_ID, 'join.add', { chatId: chat.id, target: id, details: { title, username: chat.username || null, admin } });
  const notice = t(lang, admin ? 'join.added' : 'join.added_not_admin', { title: iso(title) });
  return joinScreen(ctx, lang, null, { notice });
}

export async function joinCallback(ctx, lang, parts, place) {
  const [, action, arg] = parts;
  const id = toInt(arg);
  if (!action) return joinScreen(ctx, lang, place);
  if (action === 'c') return joinScreen(ctx, lang, place, { recheck: true });
  if (action === 'a') {
    if (await join.count() >= MAX_JOIN_CHANNELS) {
      await answer(ctx, t(lang, 'join.add_limit', { max: MAX_JOIN_CHANNELS }), true);
      return null;
    }
    await state.set(OWNER_ID, 'join_add');
    return screen(ctx, OWNER_ID, place, t(lang, 'join.add_prompt'), [cancelRow(lang)], 'join-add');
  }
  if (action === 't') {
    const on = join.enabled(await kv.all(ctx));
    await kv.set(ctx, 'join_enabled', on ? '0' : '1');
    await join.bumpRev(ctx);
    await audit.log(OWNER_ID, 'join.toggle', { details: { enabled: !on } });
    return joinScreen(ctx, lang, place, { notice: t(lang, on ? 'join.turned_off' : 'join.turned_on') });
  }
  if (id === null) return joinScreen(ctx, lang, place);
  const ch = await join.get(id);
  if (!ch) return joinScreen(ctx, lang, place, { notice: t(lang, 'join.gone') });
  if (action === 'u' || action === 'd') {
    if (await join.move(id, action === 'u' ? -1 : 1)) await audit.log(OWNER_ID, 'join.move', { target: id, details: { dir: action } });
    return joinScreen(ctx, lang, place);
  }
  if (action === 's') {
    if (!(await needsSetup(ch))) return joinScreen(ctx, lang, place);
    let problem;
    try {
      problem = await setupChannel(ctx, lang, ch);
    } catch (err) {
      problem = esc(describeError(err));
    }
    const title = iso(join.channelTitle(ch));
    return joinScreen(ctx, lang, place, { notice: problem ? t(lang, 'join.setup_failed', { title, error: problem }) : t(lang, 'join.setup_done', { title }) });
  }
  if (action === 'r') {
    const rows = [[btn(t(lang, 'common.yes_remove'), `oj:y:${id}`), btn(t(lang, 'common.no'), 'oj')]];
    return screen(ctx, OWNER_ID, place, t(lang, 'join.remove_q', { title: iso(join.channelTitle(ch)) }), rows, 'join-remove?');
  }
  if (action === 'y') {
    await join.remove(id);
    await join.bumpRev(ctx);
    await audit.log(OWNER_ID, 'join.remove', { chatId: Number(ch.chat_id) || 0, target: id, details: { title: join.channelTitle(ch) } });
    return joinScreen(ctx, lang, place, { notice: t(lang, 'join.removed', { title: iso(join.channelTitle(ch)) }) });
  }
  return joinScreen(ctx, lang, place);
}

/* ========== 💝 Gifts to the creator — the givers' side (gf…) and the owner's (og…) ==========
 * engines/system.js gifts keeps the data. Anyone in private: gf (menu) · gf:p:<code> (a symbolic gift → its draft) ·
 * gf:k:<id> (the draft again) · gf:n:<id> / gf:nx:<id> (write / remove the note or a Telegram gift's words) · gf:a:<id>
 * (named ↔ anonymous) · gf:s:<id> (give) · gf:t (Telegram gifts) · gf:tp:<gift id> · gf:tu:<id> (the upgrade too) ·
 * gf:tb:<id> (the invoice) · gf:g (the goal) · gf:ga:<stars> (a share's invoice) · gf:w (the wall) · gf:v (show my
 * name on the wall and the 💝 badge, or not) · gf:h (payment help, /paysupport) · gf:ps (write to it) · gf:tr (/terms) ·
 * gf:lv (levels) · gf:pf (🔗 pass a gift on: pick one) · gf:pl:<code> (its link; /start pf<code> opens it: chainOpen) ·
 * gf:c:<id> (🔒 the draft as a time capsule: none → Nowruz → the owner's birthday) · gf:yr[:1] (🎆 my year with gifts, or the one before).
 * The owner (router.js checks OWNER_ID): og (home) · og:i:<offset> (inbox) · og:c:<id> (a gift's card) · og:th / og:rp /
 * og:pn / og:bl :<id> (thank · answer · on the wall · block the giver) · og:o og:l og:n og:w og:f og:tg og:d (settings) ·
 * og:nm / og:nmx, og:bd / og:bdx (name, birthday) · og:ws, og:wt:<gift id> (wishes) · og:g, og:gn:<months>, og:gp,
 * og:gg:<gift id>, og:gx, og:gxy, og:gr (the goal) · og:b, og:u:<user id> (blocked) · og:sr:<user id> (answer payment help) ·
 * og:j[:1] (🫙 the jar: this month, the one before) · og:jd (the monthly jar on/off) · og:cu, og:ca, og:cx:<code> (🎨 the owner's own gifts) ·
 * og:cp (🔒 time capsules on/off) · og:co:<opened at>[:<offset>] (an opened capsule's gifts) · og:yr[:1] (🎆 the year with gifts) ·
 * og:yd (the Nowruz recap on/off). «🙏 Thank every giver» is a broadcast to the givers: ob:a:v (ui/owner_bc.js).
 * Groups (giftInGroup, giftGroupCallback): gc… the 💌 thank-you card, ga… 💐 a gift for an admin.
 * Pending inputs: gf_note {id}, gf_support (givers); gf_reply {id}, gf_sreply {uid}, gf_name, gf_bday, gf_custom (the owner).
 */
export const GIFT_INPUTS = new Set(['gf_note', 'gf_support']);
export const GIFT_OWNER_INPUTS = new Set(['gf_reply', 'gf_sreply', 'gf_name', 'gf_bday', 'gf_custom']);
const INBOX_PAGE = 8;
const SHARES = [10, 50, 100, 250, 500];
const GOAL_GIFT_MAX = 10000;

const gName = (cfg, lang) => (cfg.name ? iso(cfg.name, 40) : t(lang, 'gift.owner_default'));
const gPlain = (cfg, lang) => (cfg.name ? cfg.name : t(lang, 'gift.owner_default').replace(/<[^>]+>/g, '')).replace(/\u200F/g, '');
const gAgo = (lang, at) => t(lang, 'sa.ago', { d: dur(lang, nowSec() - Number(at)) });
const pct = (g) => Math.min(100, Math.floor((100 * Number(g.raised)) / Math.max(1, Number(g.target))));
const bar = (p) => `${'▓'.repeat(Math.round(p / 10))}${'░'.repeat(10 - Math.round(p / 10))}`;
const mark = (lang) => (isRtl(lang) ? RLM : ''); /* a line not made by t() still starts right-to-left */
const pctOf = (lang, g) => `${num(lang, pct(g))}${lang === 'fa' ? '٪' : '%'}`;

/* «🌹 a rose», «🧸 a Telegram gift (⭐ 15)», «🎯 a share of the goal (⭐ 50)» */
function giftLabel(lang, row) {
  if (row.kind === 's') return itemLabel(lang, row.item);
  if (row.kind === 'c') return `💌 ${t(lang, 'gift.card_label', { n: Number(row.stars) })}`;
  if (row.kind === 't') return `${row.emoji || '🎁'} ${t(lang, 'gift.tg_label', { n: gifts.total(row) })}`;
  return `🎯 ${t(lang, 'gift.share_label', { n: Number(row.stars) })}`;
}
/* a symbolic gift's name and what it means (one the owner added: as the owner wrote them) */
function itemLabel(lang, code) {
  const x = gifts.customOf(code);
  return x ? `${x.e} ${iso(x.n, 24)}` : `${gifts.emojiOf(code)} ${t(lang, `gift.i_${code}`)}`;
}
function meaningOf(lang, code) {
  const x = gifts.customOf(code);
  if (!x) return t(lang, `gift.m_${code}`);
  return x.m ? `${mark(lang)}${esc(x.m)}` : t(lang, 'gift.custom_no_meaning');
}
const plainOf = (s) => String(s).replace(/<[^>]+>/g, '').replace(/[\u200F\u2068\u2069]/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const levelLabel = (lang, i) => (i ? `${gifts.LEVELS[i - 1][1]} ${t(lang, `gift.lv_${i}`)}` : '');
const giverTz = (lang, now) => tzOf('auto', lang, now);
/* the owner's time zone (their language's): capsules open and the gift year turns on the owner's own day */
async function ownerZone(now) {
  const o = await users.get(OWNER_ID);
  return tzOf('auto', (o && o.lang) || 'en', now);
}
const daysTo = (at, now = nowSec()) => Math.max(1, Math.ceil((Number(at) - now) / 86400));
/* «1404» in Persian, «Nowruz 2025 – Nowruz 2026» elsewhere */
const yearName = (lang, y) => t(lang, lang === 'fa' ? 'gift.yr_name_j' : 'gift.yr_name', { jy: y.jy, gy: y.gy, gy2: y.gy + 1 });
/* the 🌿 level and 🔥 days in a row of a giver, for the menu and the owner's card ('' before the first gift) */
function standing(lang, g, now, key = 'gift.standing') {
  if (!g || !Number(g.gifts)) return '';
  const lv = gifts.levelOf(Number(g.gifts));
  const streak = gifts.streakNow(g, now, giverTz(lang, now));
  return t(lang, streak > 1 ? `${key}_streak` : key, { level: levelLabel(lang, lv.i), n: Number(g.gifts), streak });
}
function goalLabel(lang, g) {
  return g.kind === 'premium' ? t(lang, 'gift.goal_premium', { m: Number(g.months) }) : t(lang, 'gift.goal_gift', { e: g.emoji || '🎁' });
}
async function goalOpen() {
  const g = await gifts.current();
  return g && g.status === 'open' ? g : null;
}

/* Is anything in the gift section open to givers? (the main menu's button shows then) */
export async function giftOpen(ctx) {
  const cfg = await gifts.config(ctx);
  return cfg.on || cfg.tg || (cfg.direct && !!cfg.user) || !!(await goalOpen()) || (await stars.config(ctx)).on;
}

/* ----- givers ----- */

export async function giftMenu(ctx, user, place = null, notice = '') {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  const now = nowSec();
  const st = await stars.config(ctx);
  const goal = await goalOpen();
  const owner = gName(cfg, lang);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.menu_title', { owner }), '');
  const rows = [];
  if (!(await giftOpen(ctx))) {
    lines.push(t(lang, 'gift.closed'));
    rows.push([btn(t(lang, 'common.back'), 'mm')]);
    return screen(ctx, user.user_id, place, lines.join('\n'), rows, 'gift-closed');
  }
  const occ = cfg.on ? gifts.occasions(cfg, now, giverTz(lang, now)) : [];
  for (const o of occ) lines.push(t(lang, `gift.occ_${o.code}`, { owner }), '');
  if (cfg.on) {
    lines.push(t(lang, 'gift.menu_text', { owner }));
    const [wk] = gifts.weekly(now);
    lines.push('', t(lang, 'gift.week', { gift: itemLabel(lang, wk), meaning: t(lang, `gift.m_${wk}`) }));
    const own = cfg.custom.filter((x) => !x.off);
    if (own.length) lines.push('', t(lang, 'gift.menu_custom', { owner, list: own.map((x) => `${x.e} ${iso(x.n, 24)}`).join(t(lang, 'common.sep')) }));
    const g = await gifts.giver(user.user_id);
    const left = Math.max(0, cfg.limit - (await gifts.givenToday(user.user_id, now)));
    lines.push('', t(lang, 'gift.menu_you', { n: g ? Number(g.gifts) : 0, left }));
    const st = standing(lang, g, now);
    if (st) lines.push(st);
    rows.push([btn(t(lang, 'gift.btn_week', { e: gifts.emojiOf(wk) }), `gf:p:${wk}`)]);
    const items = gifts.ITEMS.filter(([code]) => cfg.notes || code !== 'letter');
    for (let k = 0; k < items.length; k += 4) rows.push(items.slice(k, k + 4).map(([code, e]) => btn(e, `gf:p:${code}`)));
    const extra = [...occ.flatMap((o) => o.items), ...own.map((x) => [x.c, x.e])];
    for (let k = 0; k < extra.length; k += 4) rows.push(extra.slice(k, k + 4).map(([code, e]) => btn(e, `gf:p:${code}`)));
    rows.push([btn(t(lang, 'gift.btn_chain'), 'gf:pf'), btn(t(lang, 'gift.btn_levels'), 'gf:lv')]);
  }
  const paid = [];
  if (cfg.tg) paid.push(t(lang, 'gift.menu_tg'));
  if (goal) paid.push(t(lang, 'gift.menu_goal', { goal: goalLabel(lang, goal), p: pct(goal) }));
  if (st.on) paid.push(t(lang, 'gift.menu_stars'));
  if (cfg.direct && cfg.user) paid.push(t(lang, 'gift.menu_direct'));
  if (paid.length) lines.push('', ...paid);
  if (cfg.tg) rows.push([btn(t(lang, 'gift.btn_tg'), 'gf:t')]);
  if (goal) rows.push([btn(t(lang, 'gift.btn_goal', { p: pct(goal) }), 'gf:g')]);
  if (st.on) rows.push([btn(t(lang, 'gift.btn_stars'), 'dn')]);
  const me1 = await gifts.giver(user.user_id);
  if (me1 && (Number(me1.gifts) || Number(me1.stars))) {
    if (occ.some((o) => o.code === 'nowruz')) lines.push('', t(lang, 'gift.yr_menu', { owner }));
    rows.push([btn(t(lang, 'gift.btn_my_year'), 'gf:yr')]);
  }
  if (cfg.direct && cfg.user) rows.push([urlBtn(t(lang, 'gift.btn_direct'), `https://t.me/${cfg.user}`)]);
  rows.push(cfg.wall ? [btn(t(lang, 'gift.btn_wall'), 'gf:w'), btn(t(lang, 'gift.btn_help'), 'gf:h')] : [btn(t(lang, 'gift.btn_help'), 'gf:h')]);
  rows.push([btn(t(lang, 'common.back'), 'mm')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), rows, 'gift-menu');
}

/* A symbolic gift's draft: what it means, the note, named or anonymous, then «💝 Give». */
async function giftDraft(ctx, user, row, place, notice = '') {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  if (row.kind === 't') return tgDraft(ctx, user, row, place, notice);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.draft_title', { gift: giftLabel(lang, row) }), meaningOf(lang, row.item), '');
  lines.push(t(lang, 'gift.draft_to', { owner: gName(cfg, lang) }));
  if (cfg.notes) lines.push(row.note ? t(lang, 'gift.draft_note', { note: esc(row.note) }) : t(lang, 'gift.draft_no_note'));
  lines.push(t(lang, Number(row.anon) ? 'gift.draft_anon' : 'gift.draft_named', { name: iso(user.first_name || '', 32) }));
  const now = nowSec();
  const openAt = cfg.capsule && row.opens ? gifts.capsuleAt(cfg, row.opens, now, await ownerZone(now)) : 0;
  if (cfg.capsule) lines.push(openAt ? t(lang, `gift.cap_on_${row.opens}`, { owner: gName(cfg, lang), n: daysTo(openAt, now) }) : t(lang, 'gift.cap_off', { owner: gName(cfg, lang) }));
  if (row.item === 'letter' && !row.note) lines.push('', t(lang, 'gift.letter_needs'));
  const kb = [];
  if (cfg.notes) kb.push(row.note ? [btn(t(lang, 'gift.btn_note_edit'), `gf:n:${row.id}`), btn(t(lang, 'gift.btn_note_del'), `gf:nx:${row.id}`)]
    : [btn(t(lang, 'gift.btn_note'), `gf:n:${row.id}`)]);
  kb.push([btn(t(lang, Number(row.anon) ? 'gift.btn_named' : 'gift.btn_anon'), `gf:a:${row.id}`)]);
  if (cfg.capsule) kb.push([btn(t(lang, openAt ? 'gift.btn_cap_next' : 'gift.btn_cap'), `gf:c:${row.id}`)]);
  kb.push([btn(t(lang, openAt ? 'gift.btn_give_sealed' : 'gift.btn_give', { e: gifts.emojiOf(row.item) }), `gf:s:${row.id}`)]);
  kb.push([btn(t(lang, 'common.back'), 'gf')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-draft');
}

async function noteAsk(ctx, user, row, place, problem = '') {
  const lang = user.lang;
  await state.set(user.user_id, 'gf_note', { id: Number(row.id) });
  const max = row.kind === 't' ? gifts.WORDS_MAX : gifts.NOTE_MAX;
  const lines = [];
  if (problem) lines.push(problem, '');
  lines.push(t(lang, row.kind === 't' ? 'gift.words_ask' : 'gift.note_ask', { max }));
  return screen(ctx, user.user_id, place, lines.join('\n'), [[btn(t(lang, 'common.back'), `gf:k:${row.id}`)]], 'gift-note?');
}

/* The owner's card for a gift: what, from whom (or «a friend»), the note, and what can be done with it. */
async function cardText(ctx, lang, row) {
  await gifts.config(ctx);
  const g = await gifts.giver(Number(row.user_id));
  if (row.kind === 'c') return groupCardText(lang, row);
  const who = Number(row.anon) ? t(lang, 'gift.anon_friend') : iso(await users.displayName(Number(row.user_id)), 40);
  const lines = [t(lang, 'gift.card_title'), '', t(lang, 'gift.card_what', { gift: giftLabel(lang, row), who })];
  const st = Number(row.anon) || row.kind !== 's' ? '' : standing(lang, g, nowSec(), 'gift.card_standing');
  if (st) lines.push(st);
  if (row.note) lines.push(t(lang, row.kind === 't' ? 'gift.card_words' : 'gift.card_note', { note: esc(row.note) }));
  lines.push(t(lang, 'gift.card_when', { when: gAgo(lang, row.at), id: Number(row.id) }));
  if (row.kind === 't') lines.push(t(lang, `gift.card_tg_${row.status}`, { error: esc(row.error || '') }));
  if (row.kind === 'g') lines.push(t(lang, row.status === 'refunded' || row.status === 'stuck' ? `gift.card_tg_${row.status}` : 'gift.card_share', { error: esc(row.error || '') }));
  if (Number(row.thanked)) lines.push(t(lang, Number(row.thanked) === 2 ? 'gift.card_answered' : 'gift.card_thanked'));
  if (Number(row.pinned)) lines.push(t(lang, 'gift.card_pinned'));
  if (g && Number(g.blocked)) lines.push(t(lang, 'gift.card_blocked'));
  return lines.join('\n');
}
/* a group's thank-you card, as the owner sees it: the group, who signed (the first 40) */
async function groupCardText(lang, row) {
  const names = (await gifts.signers(toInt(row.item), 40)).map((x) => iso(x.name || '', 20));
  const lines = [t(lang, 'gift.card_title'), '', t(lang, 'gift.card_group', { title: iso(row.note || '', 48), n: Number(row.stars) })];
  if (names.length) lines.push(t(lang, 'gift.card_signers', { list: names.join(t(lang, 'common.sep')) }));
  if (Number(row.stars) > names.length) lines.push(t(lang, 'gift.gc_more', { n: Number(row.stars) - names.length }));
  lines.push(t(lang, 'gift.card_when', { when: gAgo(lang, row.at), id: Number(row.id) }));
  if (Number(row.thanked)) lines.push(t(lang, Number(row.thanked) === 2 ? 'gift.card_answered' : 'gift.card_thanked'));
  return lines.join('\n');
}
async function cardRows(lang, row) {
  if (row.kind === 'c') return [[btn(t(lang, 'gift.btn_thank'), `og:th:${row.id}`), btn(t(lang, 'gift.btn_answer'), `og:rp:${row.id}`)], [btn(t(lang, 'gift.btn_inbox'), 'og:i:0')]];
  const g = await gifts.giver(Number(row.user_id));
  const kb = [[btn(t(lang, 'gift.btn_thank'), `og:th:${row.id}`), btn(t(lang, 'gift.btn_answer'), `og:rp:${row.id}`)]];
  const r2 = [];
  if (row.note && row.kind === 's') r2.push(btn(t(lang, Number(row.pinned) ? 'gift.btn_unpin' : 'gift.btn_pin'), `og:pn:${row.id}`));
  r2.push(btn(t(lang, g && Number(g.blocked) ? 'gift.btn_unblock' : 'gift.btn_block'), `og:bl:${row.id}`));
  kb.push(r2);
  if (row.charge) {
    const pay = await stars.byCharge(row.charge);
    if (pay) kb.push([btn(t(lang, 'gift.btn_payment'), `sa:p:i:${pay.id}`)]);
  }
  kb.push([btn(t(lang, 'gift.btn_inbox'), 'og:i:0')]);
  return kb;
}
/* A new gift: the owner's card, unless the owner chose quiet (paid gifts always tell). */
async function tellOwner(ctx, row, force = false) {
  const cfg = await gifts.config(ctx);
  if (!force && (cfg.notify === '0' || (cfg.notify === 'n' && !row.note))) return;
  const o = await users.get(OWNER_ID);
  const ol = (o && o.lang) || 'en';
  await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, text: await cardText(ctx, ol, row), parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: await cardRows(ol, row) } }, 'gift-owner-card');
}
/* A message to a giver in their own language; vars may be a function of that language. */
async function tellGiver(ctx, userId, key, vars, help = false) {
  const u = await users.get(Number(userId));
  const l = (u && u.lang) || 'en';
  const cfg = await gifts.config(ctx);
  const v = typeof vars === 'function' ? vars(l) : vars;
  const rows = help ? [[btn(t(l, 'gift.btn_help'), 'gf:h')]] : [[btn(t(l, 'gift.btn_menu'), 'gf')]];
  return send(ctx, Number(userId), t(l, key, { owner: gName(cfg, l), ...v }), rows, 'gift-giver');
}

/* The owner's thanks or answer for a group's card, in the group (as a reply to the card when it is still there). */
async function tellGroup(ctx, row, key, vars) {
  const c = await gifts.card(toInt(row.item));
  if (!c) return null;
  const chat = await chats.get(Number(c.chat_id));
  const l = (chat && chat.lang) || 'en';
  const cfg = await gifts.config(ctx);
  const extra = Number(c.msg_id) ? { reply_parameters: { message_id: Number(c.msg_id), allow_sending_without_reply: true } } : {};
  return send(ctx, Number(c.chat_id), t(l, key, { owner: gName(cfg, l), ...vars }), null, 'gift-card-thanks', extra);
}

async function giveDraft(ctx, user, row, place) {
  const lang = user.lang;
  if (user.user_id === OWNER_ID) {
    await answer(ctx, t(lang, 'gift.self'), true);
    return giftDraft(ctx, user, row, place);
  }
  const now = nowSec();
  const before = await gifts.giver(user.user_id);
  const cfg0 = await gifts.config(ctx);
  const openAt = row.opens ? gifts.capsuleAt(cfg0, row.opens, now, await ownerZone(now)) : 0;
  const why = await gifts.give(ctx, row, now, giverTz(lang, now), openAt);
  if (why) {
    await answer(ctx, t(lang, `gift.err_${why}`, { n: cfg0.limit }), true);
    if (why === 'capsule') await gifts.setOpens(row.id, '');
    return why === 'note' || why === 'capsule' ? giftDraft(ctx, user, await gifts.get(row.id), place) : giftMenu(ctx, user, place);
  }
  const sent = await gifts.get(row.id);
  const sealed = sent.status === 'sealed';
  await answer(ctx, t(lang, sealed ? 'gift.sealed_toast' : 'gift.sent_toast'));
  if (!sealed) await tellOwner(ctx, sent);
  const cfg = await gifts.config(ctx);
  const g = await gifts.giver(user.user_id);
  const lines = [sealed ? t(lang, `gift.sent_sealed_${sent.opens}`, { gift: giftLabel(lang, sent), owner: gName(cfg, lang), n: daysTo(sent.next_at, now) })
    : t(lang, 'gift.sent', { gift: giftLabel(lang, sent), owner: gName(cfg, lang) })];
  const was = gifts.levelOf(before ? Number(before.gifts) : 0);
  const lv = gifts.levelOf(g ? Number(g.gifts) : 0);
  if (lv.i > was.i) lines.push('', t(lang, 'gift.level_up', { level: levelLabel(lang, lv.i) }));
  const streak = gifts.streakNow(g, now, giverTz(lang, now));
  if (streak > 1 && !(before && gifts.streakNow(before, now, giverTz(lang, now)) === streak)) lines.push('', t(lang, 'gift.streak_now', { n: streak }));
  lines.push('', t(lang, 'gift.chain_offer'));
  const kb = [[btn(t(lang, 'gift.btn_chain'), 'gf:pf')], [btn(t(lang, 'gift.btn_again'), 'gf')]];
  if (!Number(sent.anon) && !(g && Number(g.shown))) {
    lines.push('', t(lang, 'gift.offer_shown'));
    kb.push([btn(t(lang, 'gift.btn_shown_on'), 'gf:v')]);
  }
  if (cfg.wall) kb.push([btn(t(lang, 'gift.btn_wall'), 'gf:w')]);
  kb.push([btn(t(lang, 'common.back'), 'mm')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-sent');
}

/* ----- 🎁 Telegram gifts ----- */

async function tgList(ctx, user, place) {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  if (!cfg.tg) return giftMenu(ctx, user, place);
  const list = await gifts.catalog(ctx, cfg.wish, 12);
  const lines = [t(lang, 'gift.tg_title', { owner: gName(cfg, lang) }), '', t(lang, 'gift.tg_text', { owner: gName(cfg, lang) })];
  if (cfg.wish.length) lines.push('', t(lang, 'gift.tg_wish_mark', { owner: gName(cfg, lang) }));
  if (!list.length) lines.push('', t(lang, 'gift.tg_none'));
  const kb = [];
  const b = (g) => btn(`${cfg.wish.includes(g.id) ? '⭐' : ''}${g.emoji} ${num(lang, g.stars)}`, `gf:tp:${g.id}`);
  for (let k = 0; k < list.length; k += 3) kb.push(list.slice(k, k + 3).map(b));
  kb.push([btn(t(lang, 'common.back'), 'gf')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-tg');
}

async function tgDraft(ctx, user, row, place, notice = '') {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.tgd_title', { e: row.emoji || '🎁', n: Number(row.stars) }), '');
  lines.push(t(lang, 'gift.draft_to', { owner: gName(cfg, lang) }));
  lines.push(row.note ? t(lang, 'gift.tgd_words', { note: esc(row.note) }) : t(lang, 'gift.tgd_no_words'));
  lines.push(t(lang, Number(row.anon) ? 'gift.tgd_anon' : 'gift.tgd_named', { name: iso(user.first_name || '', 32) }));
  if (Number(row.up_stars)) lines.push(t(lang, Number(row.up) ? 'gift.tgd_up_on' : 'gift.tgd_up_off', { n: Number(row.up_stars) }));
  lines.push('', t(lang, 'gift.tgd_total', { n: gifts.total(row) }), t(lang, 'gift.tgd_note'));
  const kb = [row.note ? [btn(t(lang, 'gift.btn_words_edit'), `gf:n:${row.id}`), btn(t(lang, 'gift.btn_note_del'), `gf:nx:${row.id}`)]
    : [btn(t(lang, 'gift.btn_words'), `gf:n:${row.id}`)]];
  kb.push([btn(t(lang, Number(row.anon) ? 'gift.btn_tg_named' : 'gift.btn_tg_anon'), `gf:a:${row.id}`)]);
  if (Number(row.up_stars)) kb.push([btn(t(lang, Number(row.up) ? 'gift.btn_up_off' : 'gift.btn_up_on', { n: Number(row.up_stars) }), `gf:tu:${row.id}`)]);
  kb.push([btn(t(lang, 'gift.btn_pay', { n: gifts.total(row) }), `gf:tb:${row.id}`)]);
  kb.push([btn(t(lang, 'common.back'), 'gf:t')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-tg-draft');
}

/* The text on the Telegram gift itself (the owner's language; plain text, 128 characters at most). */
async function tgWords(ctx, row) {
  const o = await users.get(OWNER_ID);
  const ol = (o && o.lang) || 'en';
  const name = Number(row.anon) ? t(ol, 'gift.tg_friend') : (await users.displayName(Number(row.user_id)));
  return t(ol, row.note ? 'gift.tg_words' : 'gift.tg_words_none', { name: String(name), note: row.note || '' });
}

async function invoice(ctx, user, row, title, desc, label, payload) {
  await call(ctx, 'sendInvoice', {
    chat_id: user.user_id, title: [...title].slice(0, 32).join(''), description: [...desc].slice(0, 255).join(''), payload,
    currency: 'XTR', prices: [{ label, amount: gifts.total(row) }],
  }, 'gift-invoice');
}

/* ----- 🎯 the goal ----- */

function shareAmounts(g) {
  const left = Math.max(0, Number(g.target) - Number(g.raised));
  const out = SHARES.filter((a) => a < left);
  if (left > 0) out.push(left);
  return out;
}
async function goalScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  const g = await goalOpen();
  if (!g) return giftMenu(ctx, user, place, t(lang, 'gift.goal_none'));
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.goal_title', { owner: gName(cfg, lang) }), '', t(lang, 'gift.goal_what', { goal: goalLabel(lang, g) }));
  lines.push(`${mark(lang)}${bar(pct(g))} ${pctOf(lang, g)}`);
  lines.push(t(lang, 'gift.goal_progress', { raised: Number(g.raised), target: Number(g.target), n: Number(g.givers) }), '', t(lang, 'gift.goal_text', { owner: gName(cfg, lang) }));
  const amounts = shareAmounts(g);
  const left = Math.max(0, Number(g.target) - Number(g.raised));
  const b = (a) => btn(a === left ? t(lang, 'gift.btn_rest', { n: a }) : `⭐ ${num(lang, a)}`, `gf:ga:${a}`);
  const kb = [];
  for (let k = 0; k < amounts.length; k += 3) kb.push(amounts.slice(k, k + 3).map(b));
  kb.push([btn(t(lang, 'common.back'), 'gf')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-goal');
}

/* ----- 🖼 the wall ----- */

async function wallScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  if (!cfg.wall && user.user_id !== OWNER_ID) return giftMenu(ctx, user, place, t(lang, 'gift.wall_closed'));
  const now = nowSec();
  const tot = await gifts.totals(now);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.wall_title', { owner: gName(cfg, lang) }), '');
  if (!tot.all && !tot.tg) lines.push(t(lang, 'gift.wall_empty'));
  else {
    lines.push(t(lang, 'gift.wall_total', { n: tot.all, people: tot.people }));
    const kinds = await gifts.byItem(10);
    if (kinds.length) lines.push(mark(lang) + kinds.map((k) => `${gifts.emojiOf(k.item)} ${num(lang, Number(k.n))}`).join('  '));
    if (tot.tg) lines.push(t(lang, 'gift.wall_tg', { n: tot.tg }));
  }
  const ch = await gifts.chainTotals();
  if (tot.cards) lines.push(t(lang, 'gift.wall_cards', { n: tot.cards }));
  if (ch.people) lines.push(t(lang, 'gift.wall_chain', { n: ch.people }));
  const goal = await goalOpen();
  const done = await gifts.lastDone();
  if (goal) lines.push(t(lang, 'gift.wall_goal', { goal: goalLabel(lang, goal), p: pct(goal) }));
  else if (done) lines.push(t(lang, 'gift.wall_goal_done', { goal: goalLabel(lang, done), n: Number(done.givers) }));
  const fr = await gifts.friends(10);
  if (fr.length) {
    const names = [];
    for (const f of fr) {
      const lv = gifts.levelOf(Number(((await gifts.giver(Number(f.user_id))) || {}).gifts) || 0);
      names.push(`${lv.emoji ? `${lv.emoji} ` : ''}${iso(await users.displayName(Number(f.user_id)), 20)}`);
    }
    lines.push('', t(lang, 'gift.wall_friends', { list: names.join(t(lang, 'common.sep')) }));
  }
  const notes = await gifts.pinned(5);
  if (notes.length) {
    lines.push('', t(lang, 'gift.wall_notes'));
    for (const p of notes) {
      const g = await gifts.giver(Number(p.user_id));
      const who = !Number(p.anon) && g && Number(g.shown) ? iso(await users.displayName(Number(p.user_id)), 24) : t(lang, 'gift.wall_a_friend');
      lines.push(t(lang, 'gift.wall_note', { e: gifts.emojiOf(p.item), note: esc(short(p.note, 160)), who }));
    }
  }
  const mine = await gifts.giver(user.user_id);
  const shown = !!(mine && Number(mine.shown));
  lines.push('', t(lang, shown ? 'gift.you_shown' : 'gift.you_hidden'));
  const kb = [[btn(t(lang, 'gift.btn_menu'), 'gf'), btn(t(lang, shown ? 'gift.btn_shown_off' : 'gift.btn_shown_on'), 'gf:v')]];
  if (tot.all || tot.tg) kb.push([appBtn(t(lang, 'gift.btn_wall_pic'), `${await appUrl(ctx)}wall`)]);
  kb.push([btn(t(lang, 'common.back'), 'mm')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-wall');
}

/* ----- 💳 /paysupport and 📜 /terms ----- */

export async function payHelp(ctx, user, place = null, notice = '') {
  const lang = user.lang;
  const rows = await gifts.payments(user.user_id, 5);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.help_title'), '');
  if (rows.length) {
    lines.push(t(lang, 'gift.help_yours'));
    rows.forEach((r, i) => lines.push(t(lang, 'gift.help_item', { i: i + 1, n: Number(r.amount), kind: t(lang, `gift.pk_${r.kind}`), when: gAgo(lang, r.at),
      flag: Number(r.refunded) ? ` ${t(lang, 'gift.help_refunded')}` : '' })));
  } else lines.push(t(lang, 'gift.help_none'));
  lines.push('', t(lang, 'gift.help_text'));
  return screen(ctx, user.user_id, place, lines.join('\n'), [[btn(t(lang, 'gift.btn_write'), 'gf:ps'), btn(t(lang, 'gift.btn_terms'), 'gf:tr')], [btn(t(lang, 'common.back'), 'mm')]], 'pay-help');
}
export async function terms(ctx, user, place = null) {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  return screen(ctx, user.user_id, place, t(lang, 'gift.terms', { owner: gName(cfg, lang) }), [[btn(t(lang, 'gift.btn_help'), 'gf:h')], [btn(t(lang, 'common.back'), 'mm')]], 'terms');
}

/* gf… in private (after the forced join). */
export async function giftCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const a = parts[1] || '';
  const now = nowSec();
  if (!a) return giftMenu(ctx, user, place);
  if (a === 'w') return wallScreen(ctx, user, place);
  if (a === 'h') return payHelp(ctx, user, place);
  if (a === 'tr') return terms(ctx, user, place);
  if (a === 'ps') {
    await state.set(user.user_id, 'gf_support', {});
    return screen(ctx, user.user_id, place, t(lang, 'gift.write_ask'), [[btn(t(lang, 'common.back'), 'gf:h')]], 'pay-help?');
  }
  if (a === 'v') {
    const g = await gifts.giver(user.user_id);
    const on = !(g && Number(g.shown));
    await gifts.setShown(user.user_id, on, now);
    await answer(ctx, t(lang, on ? 'gift.shown_on' : 'gift.shown_off'));
    return wallScreen(ctx, user, place);
  }
  const cfg = await gifts.config(ctx);
  if (a === 'lv') return levelsScreen(ctx, user, place);
  if (a === 'yr') return myYear(ctx, user, toInt(parts[2]) === 1 ? 1 : 0, place);
  if (a === 'pf') return chainPick(ctx, user, place);
  if (a === 'pl') {
    const code = parts[2] || '';
    if (!CHAIN_ITEMS.includes(code)) return chainPick(ctx, user, place);
    const r = await gifts.newLink(user.user_id, code, now);
    if (r.error) {
      await answer(ctx, t(lang, `gift.chain_err_${r.error}`, { n: gifts.CHAIN_DAY }), true);
      return chainPick(ctx, user, place);
    }
    await answer(ctx);
    return chainShare(ctx, user, r.row, place);
  }
  if (a === 'p') {
    const code = parts[2] || '';
    if (!gifts.giftable(cfg, code, now, giverTz(lang, now))) {
      await answer(ctx, t(lang, cfg.on ? 'gift.err_season' : 'gift.err_closed'), true);
      return giftMenu(ctx, user, place);
    }
    const id = await gifts.draft(user.user_id, { kind: 's', item: code, emoji: gifts.emojiOf(code) }, now);
    await answer(ctx);
    return giftDraft(ctx, user, await gifts.get(id), place);
  }
  if (a === 't') return tgList(ctx, user, place);
  if (a === 'tp') {
    if (!cfg.tg) return giftMenu(ctx, user, place);
    const g = await gifts.findGift(ctx, parts[2] || '');
    if (!g) {
      await answer(ctx, t(lang, 'gift.err_soldout'), true);
      return tgList(ctx, user, place);
    }
    const id = await gifts.draft(user.user_id, { kind: 't', item: g.id, emoji: g.emoji, stars: g.stars, upStars: g.up }, now);
    await answer(ctx);
    return tgDraft(ctx, user, await gifts.get(id), place);
  }
  if (a === 'g') return goalScreen(ctx, user, place);
  if (a === 'ga') {
    const g = await goalOpen();
    const n = toInt(parts[2]) || 0;
    if (!g || !shareAmounts(g).includes(n)) return goalScreen(ctx, user, place);
    if (user.user_id === OWNER_ID) {
      await answer(ctx, t(lang, 'gift.self'), true);
      return null;
    }
    const id = await gifts.draft(user.user_id, { kind: 'g', item: String(g.id), emoji: '🎯', stars: n }, now);
    const row = await gifts.get(id);
    await invoice(ctx, user, row, t(lang, 'gift.inv_goal_title'), t(lang, 'gift.inv_goal_desc', { goal: goalLabel(lang, g).replace(/<[^>]+>/g, ''), owner: gPlain(cfg, lang), n }),
      t(lang, 'gift.inv_goal_label'), `gol:${id}`);
    await answer(ctx);
    return true;
  }
  /* the rest act on one of the giver's own drafts */
  const row = await gifts.mine(user.user_id, toInt(parts[2]) || 0);
  if (!row || row.status !== 'draft') {
    await answer(ctx, t(lang, 'gift.err_gone'), true);
    return giftMenu(ctx, user, place);
  }
  if (row.kind === 'g') return goalScreen(ctx, user, place);
  if (a === 'k') {
    await state.clear(user.user_id);
    return giftDraft(ctx, user, row, place);
  }
  if (a === 'n') return noteAsk(ctx, user, row, place);
  if (a === 'nx') {
    await gifts.setNote(row.id, '');
    return giftDraft(ctx, user, await gifts.get(row.id), place);
  }
  if (a === 'a') {
    await gifts.setAnon(row.id, !Number(row.anon));
    return giftDraft(ctx, user, await gifts.get(row.id), place);
  }
  if (a === 's' && row.kind === 's') return giveDraft(ctx, user, row, place);
  if (a === 'c' && row.kind === 's') {
    const z = await ownerZone(now);
    const order = ['', ...gifts.CAPSULES];
    let next = order[(order.indexOf(row.opens || '') + 1) % order.length];
    while (next && !gifts.capsuleAt(cfg, next, now, z)) next = order[(order.indexOf(next) + 1) % order.length];
    await gifts.setOpens(row.id, next);
    await answer(ctx);
    return giftDraft(ctx, user, await gifts.get(row.id), place);
  }
  if (a === 'tu' && row.kind === 't') {
    await gifts.setUp(row.id, !Number(row.up));
    return tgDraft(ctx, user, await gifts.get(row.id), place);
  }
  if (a === 'tb' && row.kind === 't') {
    if (user.user_id === OWNER_ID) {
      await answer(ctx, t(lang, 'gift.self'), true);
      return null;
    }
    if (!cfg.tg) return giftMenu(ctx, user, place);
    await invoice(ctx, user, row, t(lang, 'gift.inv_tg_title'), t(lang, 'gift.inv_tg_desc', { e: row.emoji || '🎁', owner: gPlain(cfg, lang) }), t(lang, 'gift.inv_tg_label'), `gft:${row.id}`);
    await answer(ctx);
    return true;
  }
  return giftDraft(ctx, user, row, place);
}

/* ----- 🎆 my year with gifts (the Persian year, Nowruz to Nowruz, on the owner's clock) ----- */

async function myYear(ctx, user, back, place) {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  const now = nowSec();
  const y = gifts.yearOf(now, await ownerZone(now), back);
  const r = await gifts.recap(y.start, y.end, user.user_id);
  const g = await gifts.giver(user.user_id);
  const owner = gName(cfg, lang);
  const lines = [t(lang, 'gift.my_title', { year: yearName(lang, y), owner }), ''];
  const any = r.n || r.tg || r.passed;
  if (!any) lines.push(t(lang, back ? 'gift.my_none_last' : 'gift.my_none', { owner }));
  if (r.n) lines.push(t(lang, 'gift.my_n', { n: r.n, owner }));
  if (r.notes) lines.push(t(lang, 'gift.my_notes', { n: r.notes }));
  if (r.top.length) lines.push(t(lang, 'gift.my_top', { list: r.top.map((x) => `${gifts.emojiOf(x.item)} ${num(lang, Number(x.n))}`).join('  ') }));
  if (r.tg) lines.push(t(lang, 'gift.my_tg', { n: r.tg, s: r.stars }));
  if (r.passed) lines.push(t(lang, 'gift.my_passed', { n: r.passed }));
  if (g && Number(g.gifts)) lines.push(t(lang, 'gift.my_level', { level: levelLabel(lang, gifts.levelOf(Number(g.gifts)).i), best: Number(g.best) }));
  if (r.sealed) lines.push(t(lang, 'gift.my_sealed', { n: r.sealed, owner }));
  if (any) lines.push('', t(lang, 'gift.my_end', { owner }));
  const kb = [];
  if (any) kb.push([appBtn(t(lang, 'gift.btn_year_pic'), `${await appUrl(ctx)}wall?m=me&b=${back}`)]);
  kb.push([btn(t(lang, back ? 'gift.btn_year_now' : 'gift.btn_year_last'), back ? 'gf:yr' : 'gf:yr:1')]);
  kb.push([btn(t(lang, 'gift.btn_menu'), 'gf')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-my-year');
}

/* ----- 🌱 levels ----- */

async function levelsScreen(ctx, user, place) {
  const lang = user.lang;
  const now = nowSec();
  const g = await gifts.giver(user.user_id);
  const n = g ? Number(g.gifts) : 0;
  const lv = gifts.levelOf(n);
  const lines = [t(lang, 'gift.lv_title'), '', t(lang, 'gift.lv_text'), ''];
  gifts.LEVELS.forEach(([at], k) => lines.push(t(lang, k + 1 === lv.i ? 'gift.lv_row_you' : 'gift.lv_row', { level: levelLabel(lang, k + 1), n: at })));
  lines.push('', n ? t(lang, 'gift.lv_you', { n, streak: gifts.streakNow(g, now, giverTz(lang, now)), best: Number(g.best) }) : t(lang, 'gift.lv_none'));
  if (lv.next) lines.push(t(lang, 'gift.lv_next', { n: lv.next.at - n, level: levelLabel(lang, lv.next.i) }));
  return screen(ctx, user.user_id, place, lines.join('\n'), [[btn(t(lang, 'gift.btn_menu'), 'gf')]], 'gift-levels');
}

/* ----- 🔗 the kindness chain: a gift passed on by a link that opens once ----- */
const CHAIN_ITEMS = ['rose', 'tulip', 'sunflower', 'tea', 'chocolate', 'cake', 'heart', 'hug', 'luck', 'dove', 'sapling', 'thanks'];

async function chainPick(ctx, user, place) {
  const lang = user.lang;
  const cfg = await gifts.config(ctx);
  const tot = await gifts.chainTotals();
  const lines = [t(lang, 'gift.chain_title'), '', t(lang, 'gift.chain_text', { owner: gName(cfg, lang), n: gifts.CHAIN_DAY })];
  if (tot.people) lines.push('', t(lang, 'gift.chain_so_far', { n: tot.people, d: tot.longest }));
  const kb = [];
  for (let k = 0; k < CHAIN_ITEMS.length; k += 4) kb.push(CHAIN_ITEMS.slice(k, k + 4).map((code) => btn(gifts.emojiOf(code), `gf:pl:${code}`)));
  kb.push([btn(t(lang, 'gift.btn_menu'), 'gf')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-chain');
}

async function chainShare(ctx, user, row, place) {
  const lang = user.lang;
  const bot = (await me(ctx)).username;
  const url = `https://t.me/${bot}?start=pf${row.code}`;
  const words = plainOf(t(lang, 'gift.chain_share_text', { gift: itemLabel(lang, row.item) }));
  const lines = [t(lang, 'gift.chain_ready', { gift: itemLabel(lang, row.item) }), '', `<code>${esc(url)}</code>`, '', t(lang, 'gift.chain_how')];
  const kb = [[urlBtn(t(lang, 'gift.btn_chain_send'), `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(words)}`)],
    [btn(t(lang, 'gift.btn_chain_more'), 'gf:pf'), btn(t(lang, 'gift.btn_menu'), 'gf')]];
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-chain-link');
}

/* /start pf<code>: someone opened a link. They receive the gift and may pass one on; the one who sent it hears it arrived. */
export async function chainOpen(ctx, user, code, place = null) {
  const lang = user.lang;
  const now = nowSec();
  const cfg = await gifts.config(ctx);
  const r = await gifts.openLink(code, user.user_id, now);
  if (r.error === 'own') return chainShare(ctx, user, r.row, place);
  if (r.error && r.error !== 'again') {
    return screen(ctx, user.user_id, place, t(lang, `gift.chain_open_${r.error}`), [[btn(t(lang, 'gift.btn_chain'), 'gf:pf')], [btn(t(lang, 'gift.btn_menu'), 'gf')]], 'gift-chain-gone');
  }
  const row = r.row;
  const root = r.root || (await gifts.linkById(Number(row.root) || Number(row.id)));
  const from = await users.get(Number(row.from_id));
  const who = from && from.first_name ? iso(from.first_name, 32) : t(lang, 'gift.anon_friend');
  const lines = [t(lang, 'gift.chain_got', { who, gift: itemLabel(lang, row.item) }), meaningOf(lang, row.item), '',
    t(lang, 'gift.chain_got_more', { owner: gName(cfg, lang), n: Number(root ? root.size : 1) })];
  const kb = [[btn(t(lang, 'gift.btn_chain_pass'), 'gf:pf')], [btn(t(lang, 'gift.btn_give_owner'), 'gf')]];
  if (!r.error) {
    await audit.log(user.user_id, 'system.gifts_chain_open', { details: { link: Number(row.id), depth: Number(row.depth) } });
    const u = from && Number(from.started) && !Number(from.blocked) ? from : null;
    if (u) {
      const l = u.lang || 'en';
      await send(ctx, Number(row.from_id), t(l, 'gift.chain_arrived', { gift: itemLabel(l, row.item), n: Number(root ? root.size : 1) }), [[btn(t(l, 'gift.btn_chain_more'), 'gf:pf')]], 'gift-chain-arrived');
    }
  }
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'gift-chain-got');
}

/*
 * /gift, /gifts in a group: a line and a button to the private chat, and (/gift) a 💌 thank-you card the group signs
 * together. /gift as a reply to an admin: a 💐 symbolic gift for that admin (the group's agift_on). Nothing when closed.
 * Group buttons: gc:n (an admin opens a card) · gc:s:<id> (sign) · gc:x:<id> (send it: who opened it, or an admin) ·
 * gc:c:<id> (close it) · ga:<from>:<to>:<code> (the member's gift for that admin; x = never mind).
 */
const isAdminRow = (r) => !!r && (r.status === 'creator' || r.status === 'administrator');
export async function giftInGroup(ctx, message, cmd) {
  const chat = await chats.get(message.chat.id);
  const lang = (chat && chat.lang) || 'en';
  const reply = message.reply_to_message;
  const to = reply && reply.from;
  if (cmd === 'gift' && to && !to.is_bot && message.from && to.id !== message.from.id && !ctx.shutdown) {
    const row = await admins.getRow(message.chat.id, to.id);
    const s = await settings.all(ctx, message.chat.id);
    if (isAdminRow(row) && s.agift_on === '1') {
      const kb = [];
      const items = gifts.ADMIN_ITEMS;
      for (let k = 0; k < items.length; k += 4) kb.push(items.slice(k, k + 4).map((code) => btn(gifts.emojiOf(code), `ga:${message.from.id}:${to.id}:${code}`)));
      kb.push([btn(t(lang, 'common.cancel'), `ga:${message.from.id}:${to.id}:x`)]);
      await send(ctx, message.chat.id, t(lang, 'gift.ag_pick', { from: iso(message.from.first_name || '', 32), admin: iso(to.first_name || '', 32) }), kb, 'gift-admin-pick',
        { reply_parameters: { message_id: reply.message_id, allow_sending_without_reply: true } });
      return true;
    }
  }
  if (!(await giftOpen(ctx))) return false;
  const cfg = await gifts.config(ctx);
  const bot = (await me(ctx)).username;
  const kb = [[urlBtn(t(lang, 'gift.btn_open'), `https://t.me/${bot}?start=${cmd === 'gifts' ? 'gifts' : 'gift'}`)]];
  if (cmd === 'gift' && cfg.on) kb.push([btn(t(lang, 'gift.btn_card_new'), 'gc:n')]);
  await send(ctx, message.chat.id, t(lang, cmd === 'gifts' ? 'gift.group_wall' : 'gift.group_text', { owner: gName(cfg, lang) }), kb, 'gift-group',
    { reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true } });
  return true;
}

/* The card's message in the group: who signed (the first 30), then the buttons while it is open. */
async function cardMessage(ctx, lang, c) {
  const cfg = await gifts.config(ctx);
  const names = (await gifts.signers(c.id, 30)).map((x) => iso(x.name || '', 20));
  const lines = [t(lang, 'gift.gc_title', { owner: gName(cfg, lang) }), '', t(lang, 'gift.gc_text', { owner: gName(cfg, lang) }), ''];
  if (names.length) lines.push(t(lang, 'gift.gc_signed', { n: Number(c.signs), list: names.join(t(lang, 'common.sep')) }));
  else lines.push(t(lang, 'gift.gc_none'));
  if (Number(c.signs) > names.length) lines.push(t(lang, 'gift.gc_more', { n: Number(c.signs) - names.length }));
  if (c.status === 'sent') lines.push('', t(lang, 'gift.gc_sent', { owner: gName(cfg, lang) }));
  if (c.status === 'closed' || c.status === 'lapsed') lines.push('', t(lang, 'gift.gc_closed'));
  const kb = c.status === 'open' ? [[btn(t(lang, 'gift.btn_card_sign', { n: Number(c.signs) }), `gc:s:${c.id}`)],
    [btn(t(lang, 'gift.btn_card_send'), `gc:x:${c.id}`), btn(t(lang, 'gift.btn_card_close'), `gc:c:${c.id}`)]] : [];
  return { text: lines.join('\n'), kb };
}

/* gc… and ga… pressed in a group (router.js GROUP_HEADS). */
export async function giftGroupCallback(ctx, cq, parts) {
  const msg = cq.message;
  const c = msg.chat.id;
  const from = cq.from;
  const chat = await chats.get(c);
  const lang = (chat && chat.lang) || 'en';
  const u = await users.get(from.id);
  const ul = u && Number(u.lang_set) ? u.lang : pickLang(from.language_code);
  const now = nowSec();
  const place = { chat_id: c, message_id: msg.message_id };
  if (parts[0] === 'ga') {
    const giver = toInt(parts[1]) || 0;
    const to = toInt(parts[2]) || 0;
    const code = parts[3] || '';
    if (from.id !== giver) return answer(ctx, t(ul, 'gift.ag_not_yours'), true);
    if (code === 'x') {
      await tryCall(ctx, 'deleteMessage', { chat_id: c, message_id: msg.message_id }, 'gift-admin-cancel');
      return answer(ctx);
    }
    const row = await admins.getRow(c, to);
    if ((await settings.all(ctx, c)).agift_on !== '1' || !isAdminRow(row)) return answer(ctx, t(ul, 'gift.ag_off'), true);
    const why = await gifts.adminGive(c, from.id, to, code, now);
    if (why) return answer(ctx, t(ul, `gift.ag_err_${why}`, { n: gifts.ADMIN_DAY }), true);
    await audit.log(from.id, 'system.gifts_admin', { chatId: c, target: String(to), details: { item: code } });
    const admin = iso(row.first_name || (await users.displayName(to)), 32);
    await edit(ctx, place, t(lang, 'gift.ag_given', { from: iso(from.first_name || '', 32), admin, gift: itemLabel(lang, code) }), [], 'gift-admin-given');
    const au = await users.get(to);
    if (au && Number(au.started) && !Number(au.blocked)) {
      const l = au.lang || 'en';
      await send(ctx, to, t(l, 'gift.ag_dm', { from: iso(from.first_name || '', 32), gift: itemLabel(l, code), group: iso((chat && chat.title) || msg.chat.title || '', 40) }), null, 'gift-admin-dm');
    }
    return answer(ctx, t(ul, 'gift.ag_done'));
  }
  const a = parts[1] || '';
  const cfg = await gifts.config(ctx);
  if (a === 'n') {
    if (!cfg.on) return answer(ctx, t(ul, 'gift.closed_toast'), true);
    if (!isAdminRow(await admins.getRow(c, from.id))) return answer(ctx, t(ul, 'gift.gc_admins'), true);
    const r = await gifts.newCard(c, from.id, (chat && chat.title) || msg.chat.title || '', now);
    if (r.error) return answer(ctx, t(ul, `gift.gc_err_${r.error}`), true);
    const m = await cardMessage(ctx, lang, r.row);
    const sent = await send(ctx, c, m.text, m.kb, 'gift-card-group');
    if (sent) await gifts.setCardMsg(r.row.id, sent.message_id);
    return answer(ctx, t(ul, 'gift.gc_opened'));
  }
  const card = await gifts.card(toInt(parts[2]) || 0);
  if (!card || Number(card.chat_id) !== c) return answer(ctx, t(ul, 'gift.gc_gone'), true);
  if (a === 's') {
    if (from.id === OWNER_ID) return answer(ctx, t(ul, 'gift.self'), true);
    const why = card.status === 'open' && !cfg.on ? 'gone' : await gifts.sign(card.id, from.id, from.first_name || '', now);
    if (why) return answer(ctx, t(ul, `gift.gc_sign_${why}`), true);
    const m = await cardMessage(ctx, lang, await gifts.card(card.id));
    await edit(ctx, place, m.text, m.kb, 'gift-card-group');
    return answer(ctx, t(ul, 'gift.gc_signed_toast'));
  }
  if (a === 'x' || a === 'c') {
    if (from.id !== Number(card.by_id) && !isAdminRow(await admins.getRow(c, from.id))) return answer(ctx, t(ul, 'gift.gc_admins'), true);
    if (a === 'x') {
      if (!Number(card.signs)) return answer(ctx, t(ul, 'gift.gc_empty'), true);
      const row = await gifts.sendCard(card.id, from.id, now);
      if (!row) return answer(ctx, t(ul, 'gift.gc_gone'), true);
      await tellOwner(ctx, row);
    } else if (!(await gifts.closeCard(card.id, from.id))) return answer(ctx, t(ul, 'gift.gc_gone'), true);
    const m = await cardMessage(ctx, lang, await gifts.card(card.id));
    await edit(ctx, place, m.text, m.kb, 'gift-card-group');
    return answer(ctx, t(ul, a === 'x' ? 'gift.gc_sent_toast' : 'gift.gc_closed_toast'));
  }
  return answer(ctx);
}

/* ----- payments: before Telegram takes the Stars, and after ----- */

const PAY_RE = /^(gft|gol):(\d{1,12})$/;
export const isGiftPayload = (payload) => PAY_RE.test(String(payload || ''));

export async function giftPreCheckout(ctx, q) {
  const u = await users.get(q.from.id);
  const lang = (u && u.lang) || 'en';
  const m = PAY_RE.exec(String(q.invoice_payload || ''));
  let why = null;
  const row = m ? await gifts.mine(q.from.id, toInt(m[2]) || 0) : null;
  if (ctx.shutdown) why = 'off';
  else if (!row || q.currency !== 'XTR' || row.status !== 'draft' || row.kind !== (m[1] === 'gft' ? 't' : 'g') || gifts.total(row) !== Number(q.total_amount)) why = 'bad';
  else if (row.kind === 't') {
    const cfg = await gifts.config(ctx);
    const g = await gifts.giver(q.from.id);
    if (!cfg.tg) why = 'closed';
    else if (g && Number(g.blocked)) why = 'blocked';
    else {
      const now = await gifts.findGift(ctx, row.item);
      if (!now) why = 'soldout';
      else if (now.stars !== Number(row.stars) || (Number(row.up) && now.up !== Number(row.up_stars))) why = 'changed';
    }
  } else {
    const g = await gifts.goal(toInt(row.item) || 0);
    if (!g || g.status !== 'open') why = 'goal';
  }
  await call(ctx, 'answerPreCheckoutQuery', why
    ? { pre_checkout_query_id: q.id, ok: false, error_message: t(lang, `gift.pre_${why}`).replace(/\u200F/g, '') }
    : { pre_checkout_query_id: q.id, ok: true }, 'gift-pre-checkout');
}

/* A Telegram gift paid or due again: sent to the owner now; else tried later, and refunded when Telegram keeps refusing. */
async function deliverTg(ctx, row, first) {
  const now = nowSec();
  const why = await gifts.sendTg(ctx, row, await tgWords(ctx, row));
  if (!why) {
    await gifts.delivered(row, now);
    await tellGiver(ctx, row.user_id, first ? 'gift.tg_sent' : 'gift.tg_sent_late', (l) => ({ gift: giftLabel(l, row) }));
    await tellOwner(ctx, await gifts.get(row.id), true);
    return;
  }
  if (await gifts.failed(row, why, now)) {
    if (first) await tellGiver(ctx, row.user_id, 'gift.tg_wait', { error: esc(why) });
    if (first) await tellOwner(ctx, await gifts.get(row.id), true);
    return;
  }
  const problem = await gifts.refund(ctx, 0, row);
  if (problem) await gifts.stuck(row, problem);
  await tellGiver(ctx, row.user_id, problem ? 'gift.tg_refund_bad' : 'gift.tg_refunded', (l) => ({ gift: giftLabel(l, row), error: esc(problem || why) }), true);
  await tellOwner(ctx, await gifts.get(row.id), true);
}

/* A goal reached: Premium or the gift goes to the owner; Telegram refusing → tried again by the sweep, then the owner decides. */
async function deliverGoal(ctx, g) {
  const now = nowSec();
  const o = await users.get(OWNER_ID);
  const ol = (o && o.lang) || 'en';
  const why = await gifts.sendGoal(ctx, g, t(ol, 'gift.goal_words', { n: Number(g.givers) }));
  if (!why) {
    await gifts.goalDone(g, now);
    await send(ctx, OWNER_ID, t(ol, 'gift.owner_goal_done', { goal: goalLabel(ol, g), n: Number(g.givers), raised: Number(g.raised) }), [[btn(t(ol, 'gift.btn_owner_home'), 'og')]], 'gift-goal-done');
    return;
  }
  const more = await gifts.goalFailed(g, why, now);
  if (!more || Number(g.tries) === 0) {
    await send(ctx, OWNER_ID, t(ol, more ? 'gift.owner_goal_wait' : 'gift.owner_goal_failed', { goal: goalLabel(ol, g), error: esc(why) }), [[btn(t(ol, 'gift.btn_goal_owner'), 'og:g')]], 'gift-goal-wait');
  }
}

export async function giftPaid(ctx, user, message) {
  const p = message.successful_payment;
  if (!p || p.currency !== 'XTR') return;
  const payId = await stars.record(ctx, user.user_id, p);
  if (!payId) return;
  const now = nowSec();
  await audit.log(user.user_id, 'system.gifts_paid', { details: { id: payId, amount: Number(p.total_amount) } });
  const m = PAY_RE.exec(String(p.invoice_payload || ''));
  const row = m ? await gifts.markPaid(toInt(m[2]) || 0, user.user_id, p.telegram_payment_charge_id, now) : null;
  if (!row) {
    /* the draft went away between the check and the payment: the Stars go back */
    const pay = await stars.get(payId);
    const problem = pay ? await stars.refund(ctx, 0, pay) : 'no payment';
    await send(ctx, user.user_id, t(user.lang, problem ? 'gift.paid_lost_bad' : 'gift.paid_lost'), [[btn(t(user.lang, 'gift.btn_help'), 'gf:h')]], 'gift-lost');
    return;
  }
  if (row.kind === 't') {
    await deliverTg(ctx, row, true);
    return;
  }
  const { g, reached } = await gifts.addShare(row, now);
  await tellGiver(ctx, user.user_id, 'gift.share_thanks', { n: Number(row.stars), raised: Number(g.raised), target: Number(g.target), p: pct(g) });
  await tellOwner(ctx, await gifts.get(row.id), true);
  if (reached) await deliverGoal(ctx, g);
}

/* The minute's sweep (lib/jobs.js): Telegram gifts due again, a goal to deliver, a canceled goal's refunds, the givers of a delivered goal. */
export async function giftSweep(ctx) {
  const now = nowSec();
  await jarSweep(ctx, now);
  await capsuleSweep(ctx, now);
  await recapSweep(ctx, now);
  for (const row of await gifts.dueRetries(now, 3)) await deliverTg(ctx, row, false);
  const due = await gifts.dueGoal(now);
  if (due) await deliverGoal(ctx, due);
  const c = await gifts.canceling();
  if (c) {
    const shares = await gifts.toRefund(c, 5);
    for (const row of shares) {
      const problem = await gifts.refund(ctx, 0, row);
      if (problem) await gifts.stuck(row, problem);
      await tellGiver(ctx, row.user_id, problem ? 'gift.share_refund_bad' : 'gift.share_refunded', (l) => ({ n: Number(row.stars), goal: goalLabel(l, c), error: esc(problem || '') }), !!problem);
    }
    if (shares.length < 5 && (await gifts.ended(c)).rowsAffected) {
      const o = await users.get(OWNER_ID);
      const ol = (o && o.lang) || 'en';
      await send(ctx, OWNER_ID, t(ol, 'gift.owner_goal_ended', { goal: goalLabel(ol, c) }), [[btn(t(ol, 'gift.btn_goal_owner'), 'og:g')]], 'gift-goal-ended');
    }
  }
  const d = await gifts.tellDue();
  if (d) {
    const rows = await gifts.toTell(d, 10);
    const seen = new Set();
    for (const row of rows) {
      if (seen.has(Number(row.user_id))) continue;
      seen.add(Number(row.user_id));
      await tellGiver(ctx, row.user_id, 'gift.goal_reached', (l) => ({ goal: goalLabel(l, d), n: Number(d.givers) }));
    }
    if (rows.length) await gifts.told(d, Number(rows[rows.length - 1].id));
  }
}

/* ----- the owner ----- */

export async function giftOwnerHome(ctx, lang, place = null, notice = '') {
  await state.clear(OWNER_ID);
  const cfg = await gifts.config(ctx);
  const now = nowSec();
  const tot = await gifts.totals(now);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.oh_title'), '');
  lines.push(t(lang, 'gift.oh_counts', { day: tot.day, week: tot.week, all: tot.all, people: tot.people }));
  const kinds = await gifts.byItem(8);
  if (kinds.length) lines.push(mark(lang) + kinds.map((k) => `${gifts.emojiOf(k.item)} ${num(lang, Number(k.n))}`).join('  '));
  lines.push(t(lang, 'gift.oh_tg', { n: tot.tg, s: tot.tgStars }));
  const goal = await gifts.current();
  if (goal) lines.push(t(lang, `gift.oh_goal_${goal.status}`, { goal: goalLabel(lang, goal), raised: Number(goal.raised), target: Number(goal.target), p: pct(goal) }));
  const fresh = await gifts.unseen(cfg.seen);
  lines.push(t(lang, 'gift.oh_new', { n: fresh }), '');
  lines.push(t(lang, cfg.on ? 'gift.oh_on' : 'gift.oh_off', { n: cfg.limit }));
  lines.push(t(lang, 'gift.oh_notes', { notes: t(lang, cfg.notes ? 'common.on' : 'common.off'), wall: t(lang, cfg.wall ? 'common.on' : 'common.off') }));
  lines.push(t(lang, `gift.oh_notify_${cfg.notify}`));
  lines.push(t(lang, 'gift.oh_name', { owner: gName(cfg, lang) }));
  lines.push(cfg.bday ? t(lang, 'gift.oh_bday', { d: bdayText(lang, cfg.bday) }) : t(lang, 'gift.oh_no_bday'));
  lines.push(t(lang, cfg.tg ? 'gift.oh_tg_on' : 'gift.oh_tg_off', { n: cfg.wish.length }));
  lines.push(t(lang, cfg.direct && cfg.user ? 'gift.oh_direct_on' : 'gift.oh_direct_off', { user: esc(cfg.user) }));
  const blocked = await gifts.blockedCount();
  if (blocked) lines.push(t(lang, 'gift.oh_blocked', { n: blocked }));
  const ch = await gifts.chainTotals();
  if (ch.people || tot.cards) lines.push(t(lang, 'gift.oh_more', { chain: ch.people, d: ch.longest, cards: tot.cards }));
  lines.push(t(lang, cfg.digest ? 'gift.oh_jar_on' : 'gift.oh_jar_off'));
  lines.push(t(lang, 'gift.oh_custom', { n: cfg.custom.filter((x) => !x.off).length, max: gifts.CUSTOM_ON }));
  lines.push(t(lang, cfg.capsule ? 'gift.oh_cap_on' : 'gift.oh_cap_off'));
  for (const c of await gifts.sealedList()) {
    if (gifts.CAPSULES.includes(c.opens)) lines.push(t(lang, `gift.oh_sealed_${c.opens}`, { n: Number(c.n), people: Number(c.people), d: daysTo(c.at, now) }));
  }
  const opened = (await gifts.openings(1))[0];
  lines.push('', t(lang, 'gift.oh_share', { link: `<code>https://t.me/${esc((await me(ctx)).username)}?start=gift</code>` }));
  const oo = (on) => t(lang, on ? 'common.on' : 'common.off');
  const kb = [
    [btn(t(lang, 'gift.btn_inbox_n', { n: fresh }), 'og:i:0')],
    [btn(t(lang, cfg.on ? 'gift.btn_close' : 'gift.btn_open_sym'), 'og:o'), btn(t(lang, 'gift.btn_limit', { n: cfg.limit }), 'og:l')],
    [btn(t(lang, 'gift.btn_notes', { s: oo(cfg.notes) }), 'og:n'), btn(t(lang, 'gift.btn_wall_set', { s: oo(cfg.wall) }), 'og:w')],
    [btn(t(lang, `gift.btn_notify_${cfg.notify}`), 'og:f')],
    [btn(t(lang, 'gift.btn_name'), 'og:nm'), btn(t(lang, 'gift.btn_bday'), 'og:bd')],
    [btn(t(lang, 'gift.btn_tg_set', { s: oo(cfg.tg) }), 'og:tg'), btn(t(lang, 'gift.btn_wish', { n: cfg.wish.length }), 'og:ws')],
    [btn(t(lang, 'gift.btn_goal_owner'), 'og:g'), btn(t(lang, 'gift.btn_direct_set', { s: oo(cfg.direct && !!cfg.user) }), 'og:d')],
    [btn(t(lang, 'gift.btn_jar'), 'og:j'), btn(t(lang, 'gift.btn_jar_set', { s: oo(cfg.digest) }), 'og:jd')],
    [btn(t(lang, 'gift.btn_custom'), 'og:cu'), btn(t(lang, 'gift.btn_cap_set', { s: oo(cfg.capsule) }), 'og:cp')],
    ...(opened ? [[btn(t(lang, 'gift.btn_capsule_last', { n: Number(opened.n) }), `og:co:${opened.at}`)]] : []),
    [btn(t(lang, 'gift.btn_year'), 'og:yr'), btn(t(lang, 'gift.btn_thank_all'), 'ob:a:v')],
    [btn(t(lang, 'gift.btn_blocked', { n: blocked }), 'og:b'), btn(t(lang, 'gift.btn_preview'), 'gf')],
    [btn(t(lang, 'common.back'), 'mm')],
  ];
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-owner');
}

function bdayText(lang, bday) {
  const m = /^([jg]):(\d{2})-(\d{2})$/.exec(bday);
  if (!m) return '—';
  return t(lang, m[1] === 'j' ? 'gift.bday_j' : 'gift.bday_g', { d: Number(m[3]), m: Number(m[2]) });
}

async function inboxScreen(ctx, lang, offset, place) {
  await gifts.config(ctx);
  const list = await gifts.inbox(INBOX_PAGE + 1, offset);
  const shown = list.slice(0, INBOX_PAGE);
  if (!offset) await gifts.markSeen(ctx, await gifts.latestId());
  const lines = [t(lang, 'gift.inbox_title'), ''];
  if (!shown.length) lines.push(t(lang, 'gift.inbox_none'));
  for (let k = 0; k < shown.length; k += 1) {
    const r = shown[k];
    const who = r.kind === 'c' ? iso(r.note || '', 24) : Number(r.anon) ? t(lang, 'gift.anon_friend') : iso(await users.displayName(Number(r.user_id)), 24);
    const flags = `${r.note ? ' ✍️' : ''}${Number(r.thanked) ? ' ❤️' : ''}${Number(r.pinned) ? ' 📌' : ''}${r.status === 'refunded' ? ' ↩️' : ''}${r.status === 'retry' ? ' ⏳' : ''}`;
    lines.push(t(lang, 'gift.inbox_item', { i: offset + k + 1, gift: giftLabel(lang, r), who, when: gAgo(lang, r.at), flags }));
  }
  const kb = [];
  for (let k = 0; k < shown.length; k += 4) kb.push(shown.slice(k, k + 4).map((r, j) => btn(num(lang, offset + k + j + 1), `og:c:${r.id}`)));
  const nav = [];
  if (offset > 0) nav.push(btn(t(lang, 'sa.btn_newest'), 'og:i:0'));
  if (list.length > INBOX_PAGE) nav.push(btn(t(lang, 'sa.btn_older'), `og:i:${offset + INBOX_PAGE}`));
  if (nav.length) kb.push(nav);
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-inbox');
}

async function cardScreen(ctx, lang, row, place, notice = '') {
  const text = (notice ? `${notice}\n\n` : '') + (await cardText(ctx, lang, row));
  return screen(ctx, OWNER_ID, place, text, await cardRows(lang, row), 'gift-card');
}

async function wishScreen(ctx, lang, place) {
  const cfg = await gifts.config(ctx);
  const list = await gifts.catalog(ctx, cfg.wish, 24);
  const lines = [t(lang, 'gift.wish_title'), '', t(lang, 'gift.wish_text', { n: gifts.WISH_MAX })];
  if (!list.length) lines.push('', t(lang, 'gift.tg_none'));
  const kb = [];
  const b = (g) => btn(`${cfg.wish.includes(g.id) ? '✅ ' : ''}${g.emoji} ${num(lang, g.stars)}`, `og:wt:${g.id}`);
  for (let k = 0; k < list.length; k += 3) kb.push(list.slice(k, k + 3).map(b));
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-wish');
}

async function goalOwner(ctx, lang, place, notice = '') {
  const g = await gifts.current();
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.og_title'), '');
  const kb = [];
  if (g) {
    lines.push(t(lang, 'gift.goal_what', { goal: goalLabel(lang, g) }), `${mark(lang)}${bar(pct(g))} ${pctOf(lang, g)}`);
    lines.push(t(lang, 'gift.goal_progress', { raised: Number(g.raised), target: Number(g.target), n: Number(g.givers) }));
    lines.push('', t(lang, `gift.og_${g.status}`, { error: esc(g.error || '') }));
    if (g.status === 'failed') kb.push([btn(t(lang, 'gift.btn_goal_retry'), 'og:gr')]);
    if (g.status === 'open' || g.status === 'failed') kb.push([btn(t(lang, 'gift.btn_goal_cancel'), 'og:gx')]);
  } else {
    const done = await gifts.lastDone();
    if (done) lines.push(t(lang, 'gift.og_last', { goal: goalLabel(lang, done), n: Number(done.givers), when: gAgo(lang, done.done_at) }), '');
    lines.push(t(lang, 'gift.og_none'));
    for (const m of [3, 6, 12]) kb.push([btn(t(lang, 'gift.btn_goal_premium', { m, n: gifts.PREMIUM[m] }), `og:gn:${m}`)]);
    kb.push([btn(t(lang, 'gift.btn_goal_gift'), 'og:gp')]);
  }
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-goal-owner');
}

/* 🫙 The gratitude jar: a month's gifts, for the owner (back = 0 this month so far, 1 the month before). */
const ownerTz = (lang, now) => tzOf('auto', lang, now);
/* the jar's months follow the owner's own calendar, like the birthday: Persian for fa */
const ownerCal = (lang) => (lang === 'fa' ? 'j' : 'g');
async function jarText(ctx, lang, mo, j) {
  const cfg = await gifts.config(ctx);
  const lines = [t(lang, 'gift.jar_title', { month: t(lang, `fun.month_${mo.cal}_${mo.m}`), y: mo.y }), ''];
  if (!j.n && !j.tg && !j.cards && !j.passed) {
    lines.push(t(lang, 'gift.jar_empty'));
    return lines.join('\n');
  }
  lines.push(t(lang, 'gift.jar_counts', { n: j.n, people: j.people, notes: j.notes }));
  if (j.top.length) lines.push(t(lang, 'gift.jar_top', { list: j.top.map((k) => `${itemLabel(lang, k.item)} (${num(lang, Number(k.n))})`).join(t(lang, 'common.sep')) }));
  if (j.tg) lines.push(t(lang, 'gift.jar_tg', { n: j.tg }));
  if (j.cards) lines.push(t(lang, 'gift.jar_cards', { n: j.cards }));
  if (j.passed) lines.push(t(lang, 'gift.jar_chain', { n: j.passed }));
  if (j.quotes.length) {
    lines.push('', t(lang, 'gift.jar_quotes'));
    for (const p of j.quotes) {
      const who = Number(p.anon) ? t(lang, 'gift.anon_friend') : iso(await users.displayName(Number(p.user_id)), 24);
      lines.push(t(lang, 'gift.wall_note', { e: gifts.emojiOf(p.item), note: esc(short(p.note, 200)), who }));
    }
  }
  lines.push('', t(lang, 'gift.jar_end', { owner: gName(cfg, lang) }));
  return lines.join('\n');
}
async function jarScreen(ctx, lang, back, place) {
  const now = nowSec();
  const mo = gifts.monthOf(now, ownerTz(lang, now), back, ownerCal(lang));
  const text = await jarText(ctx, lang, mo, await gifts.jar(mo.start, mo.end));
  const kb = [[btn(t(lang, back ? 'gift.btn_jar_now' : 'gift.btn_jar_last'), back ? 'og:j' : 'og:j:1')], [btn(t(lang, 'common.back'), 'og')]];
  return screen(ctx, OWNER_ID, place, back ? text : `${text}\n\n${t(lang, 'gift.jar_so_far')}`, kb, 'gift-jar');
}
/* At the start of a month (the owner's own clock), the jar of the month before goes to the owner — unless it is empty or off. */
async function jarSweep(ctx, now) {
  const o = await users.get(OWNER_ID);
  const ol = (o && o.lang) || 'en';
  const tz = ownerTz(ol, now);
  const cur = gifts.monthOf(now, tz, 0, ownerCal(ol));
  const was = (await kv.all(ctx)).gv_jar; /* read before set(): set() updates the same cached object */
  if (was === cur.key) return;
  await kv.set(ctx, 'gv_jar', cur.key);
  const cfg = await gifts.config(ctx);
  /* the first look, or the owner's calendar changed with the language: only remember the month */
  if (!was || /^j/.test(was) !== /^j/.test(cur.key) || !cfg.digest) return;
  const prev = gifts.monthOf(now, tz, 1, cur.cal);
  const j = await gifts.jar(prev.start, prev.end);
  if (!j.n && !j.tg && !j.cards && !j.passed) return;
  await send(ctx, OWNER_ID, await jarText(ctx, ol, prev, j), [[btn(t(ol, 'gift.btn_inbox'), 'og:i:0'), btn(t(ol, 'gift.btn_owner_home'), 'og')]], 'gift-jar-monthly');
}

/* ----- 🔒 time capsules (the owner's side) ----- */

/* The gifts of one opened capsule, eight at a time, each opening its card. */
async function capsuleScreen(ctx, lang, at, offset, place) {
  const c = await gifts.capsuleCount(at);
  const list = await gifts.capsule(at, INBOX_PAGE + 1, offset);
  const shown = list.slice(0, INBOX_PAGE);
  const opens = shown[0] && gifts.CAPSULES.includes(shown[0].opens) ? shown[0].opens : 'nowruz';
  const lines = [t(lang, `gift.co_title_${opens}`, { n: c.n, people: c.people, when: gAgo(lang, at) }), ''];
  if (!shown.length) lines.push(t(lang, 'gift.inbox_none'));
  for (let k = 0; k < shown.length; k += 1) {
    const r = shown[k];
    const who = Number(r.anon) ? t(lang, 'gift.anon_friend') : iso(await users.displayName(Number(r.user_id)), 24);
    const flags = `${r.note ? ' ✍️' : ''}${Number(r.thanked) ? ' ❤️' : ''}${Number(r.pinned) ? ' 📌' : ''}`;
    lines.push(t(lang, 'gift.inbox_item', { i: offset + k + 1, gift: giftLabel(lang, r), who, when: t(lang, 'gift.co_sealed_ago', { d: dur(lang, Math.max(60, Number(at) - Number(r.at))) }), flags }));
  }
  const kb = [];
  for (let k = 0; k < shown.length; k += 4) kb.push(shown.slice(k, k + 4).map((r, j) => btn(num(lang, offset + k + j + 1), `og:c:${r.id}`)));
  const nav = [];
  if (offset > 0) nav.push(btn(t(lang, 'sa.btn_newest'), `og:co:${at}`));
  if (list.length > INBOX_PAGE) nav.push(btn(t(lang, 'sa.btn_older'), `og:co:${at}:${offset + INBOX_PAGE}`));
  if (nav.length) kb.push(nav);
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-capsule');
}

const CAP_BATCH = 20;
/* The minute's sweep: capsules whose day came are opened; each giver hears once; the owner hears once all of an opening are open. */
async function capsuleSweep(ctx, now) {
  const due = await gifts.dueCapsules(now, CAP_BATCH);
  const told = new Set();
  for (const row of due) {
    if (!(await gifts.openCapsule(row))) continue;
    const uid = Number(row.user_id);
    if (told.has(uid)) continue;
    told.add(uid);
    await tellGiver(ctx, uid, 'gift.cap_opened_giver', (l) => ({ gift: itemLabel(l, row.item) }));
  }
  if (due.length >= CAP_BATCH) return; /* more next minute */
  const last = toInt((await kv.all(ctx)).gv_cap) || 0;
  const fresh = (await gifts.openings(3)).filter((o) => Number(o.at) > last && Number(o.at) <= now).reverse();
  if (!fresh.length) return;
  await kv.set(ctx, 'gv_cap', String(fresh[fresh.length - 1].at));
  const o = await users.get(OWNER_ID);
  const ol = (o && o.lang) || 'en';
  for (const x of fresh) {
    const c = await gifts.capsuleCount(Number(x.at));
    const first = (await gifts.capsule(Number(x.at), 1))[0];
    const opens = first && gifts.CAPSULES.includes(first.opens) ? first.opens : 'nowruz';
    await send(ctx, OWNER_ID, t(ol, `gift.cap_opened_owner_${opens}`, { n: c.n, people: c.people }),
      [[btn(t(ol, 'gift.btn_capsule_open'), `og:co:${x.at}`)], [btn(t(ol, 'gift.btn_owner_home'), 'og')]], 'gift-capsule-opened');
  }
}

/* ----- 🎆 the year with gifts (the owner's side) ----- */

function yearText(lang, y, r, cfg) {
  const lines = [t(lang, 'gift.yr_title', { year: yearName(lang, y), owner: gName(cfg, lang) }), ''];
  if (!r.n && !r.tg && !r.cards && !r.passed) {
    lines.push(t(lang, 'gift.yr_none'));
    return lines.join('\n');
  }
  lines.push(t(lang, 'gift.yr_n', { n: r.n, people: r.people }));
  if (r.newPeople) lines.push(t(lang, 'gift.yr_new', { n: r.newPeople }));
  if (r.notes) lines.push(t(lang, 'gift.yr_notes', { n: r.notes }));
  if (r.top.length) lines.push(t(lang, 'gift.yr_top', { list: r.top.map((x) => `${gifts.emojiOf(x.item)} ${num(lang, Number(x.n))}`).join('  ') }));
  if (r.tg) lines.push(t(lang, 'gift.yr_tg', { n: r.tg, s: r.stars }));
  if (r.cards) lines.push(t(lang, 'gift.yr_cards', { n: r.cards }));
  if (r.passed) lines.push(t(lang, 'gift.yr_chain', { n: r.passed, d: r.longest }));
  if (r.capsules) lines.push(t(lang, 'gift.yr_capsules', { n: r.capsules }));
  return lines.join('\n');
}
async function yearScreen(ctx, lang, back, place) {
  const cfg = await gifts.config(ctx);
  const now = nowSec();
  const y = gifts.yearOf(now, await ownerZone(now), back);
  const r = await gifts.recap(y.start, y.end);
  const lines = [yearText(lang, y, r, cfg)];
  if (!back) lines.push('', t(lang, 'gift.yr_so_far'));
  lines.push('', t(lang, cfg.recap ? 'gift.yr_auto_on' : 'gift.yr_auto_off'), t(lang, 'gift.yr_thank_hint', { n: await bc.countAudience('givers') }));
  const kb = [];
  if (r.n || r.tg || r.cards) kb.push([appBtn(t(lang, 'gift.btn_year_pic'), `${await appUrl(ctx)}wall?m=yr&b=${back}`)]);
  kb.push([btn(t(lang, back ? 'gift.btn_year_now' : 'gift.btn_year_last'), back ? 'og:yr' : 'og:yr:1'), btn(t(lang, 'gift.btn_thank_all'), 'ob:a:v')]);
  kb.push([btn(t(lang, 'gift.btn_recap_set', { s: t(lang, cfg.recap ? 'common.on' : 'common.off') }), 'og:yd')]);
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-year');
}
/* At Nowruz (the owner's own clock), last year's recap goes to the owner — unless it was empty or the owner turned it off. */
async function recapSweep(ctx, now) {
  const o = await users.get(OWNER_ID);
  const ol = (o && o.lang) || 'en';
  const tz = ownerTz(ol, now);
  const cur = gifts.yearOf(now, tz);
  const was = (await kv.all(ctx)).gv_year; /* read before set(): set() updates the same cached object */
  if (was === cur.key) return;
  await kv.set(ctx, 'gv_year', cur.key);
  const cfg = await gifts.config(ctx);
  if (!was || !cfg.recap) return; /* the first look only remembers the year */
  const prev = gifts.yearOf(now, tz, 1);
  const r = await gifts.recap(prev.start, prev.end);
  if (!r.n && !r.tg && !r.cards) return;
  await send(ctx, OWNER_ID, `${t(ol, 'gift.yr_nowruz', { owner: gName(cfg, ol) })}\n\n${yearText(ol, prev, r, cfg)}`,
    [[appBtn(t(ol, 'gift.btn_year_pic'), `${await appUrl(ctx)}wall?m=yr&b=1`)], [btn(t(ol, 'gift.btn_thank_all'), 'ob:a:v'), btn(t(ol, 'gift.btn_owner_home'), 'og')]], 'gift-year-nowruz');
}

/* 🎨 The owner's own gifts: what givers can choose besides the everyday ones. */
async function customScreen(ctx, lang, place, notice = '') {
  const cfg = await gifts.config(ctx);
  const own = cfg.custom.filter((x) => !x.off);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.cu_title'), '', t(lang, 'gift.cu_text', { max: gifts.CUSTOM_ON }), '');
  if (!own.length) lines.push(t(lang, 'gift.cu_none'));
  for (const x of own) lines.push(`${mark(lang)}${x.e} <b>${esc(x.n)}</b>${x.m ? ` — ${esc(x.m)}` : ''}`);
  const kb = own.map((x) => [btn(t(lang, 'gift.btn_cu_remove', { gift: `${x.e} ${short(x.n, 20)}` }), `og:cx:${x.c}`)]);
  if (own.length < gifts.CUSTOM_ON) kb.push([btn(t(lang, 'gift.btn_cu_add'), 'og:ca')]);
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-custom');
}

async function blockedScreen(ctx, lang, place, notice = '') {
  const list = await gifts.blockedList(20);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'gift.bl_title'), '');
  if (!list.length) lines.push(t(lang, 'gift.bl_none'));
  const kb = [];
  for (const [i, g] of list.entries()) {
    const who = (await gifts.everNamed(Number(g.user_id))) ? iso(await users.displayName(Number(g.user_id)), 24) : t(lang, 'gift.bl_hidden', { i: i + 1 });
    lines.push(`${mark(lang)}${num(lang, i + 1)}. ${who}`);
    kb.push([btn(t(lang, 'gift.btn_unblock_n', { i: i + 1 }), `og:u:${g.user_id}`)]);
  }
  kb.push([btn(t(lang, 'common.back'), 'og')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), kb, 'gift-blocked');
}

export async function giftOwnerCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const a = parts[1] || '';
  const now = nowSec();
  const cfg = await gifts.config(ctx);
  const set = async (patch, action, key) => {
    await gifts.setConfig(ctx, OWNER_ID, patch, action);
    return giftOwnerHome(ctx, lang, place, key ? t(lang, key) : '');
  };
  if (!a) return giftOwnerHome(ctx, lang, place);
  if (a === 'i') return inboxScreen(ctx, lang, Math.max(0, toInt(parts[2]) || 0), place);
  if (a === 'o') return set({ on: !cfg.on }, 'symbolic', cfg.on ? 'gift.closed_now' : 'gift.opened_now');
  if (a === 'l') return set({ limit: gifts.nextLimit(cfg.limit) }, 'limit');
  if (a === 'n') return set({ notes: !cfg.notes }, 'notes');
  if (a === 'w') return set({ wall: !cfg.wall }, 'wall');
  if (a === 'f') return set({ notify: gifts.nextNotify(cfg.notify) }, 'notify');
  if (a === 'tg') return set({ tg: !cfg.tg }, 'telegram', cfg.tg ? 'gift.tg_closed_now' : 'gift.tg_opened_now');
  if (a === 'd') {
    if (cfg.direct) return set({ direct: false }, 'direct');
    const o = await tryCall(ctx, 'getChat', { chat_id: OWNER_ID }, 'owner-username');
    const name = o && o.username ? String(o.username) : '';
    if (!name) {
      await answer(ctx, t(lang, 'gift.direct_no_user'), true);
      return giftOwnerHome(ctx, lang, place);
    }
    return set({ direct: true, user: name }, 'direct', 'gift.direct_on_now');
  }
  if (a === 'nm' || a === 'bd') {
    await state.set(OWNER_ID, a === 'nm' ? 'gf_name' : 'gf_bday', {});
    const clear = a === 'nm' ? (cfg.name ? 'og:nmx' : '') : (cfg.bday ? 'og:bdx' : '');
    const kb = clear ? [[btn(t(lang, a === 'nm' ? 'gift.btn_name_reset' : 'gift.btn_bday_clear'), clear)], [btn(t(lang, 'common.cancel'), 'og')]] : [[btn(t(lang, 'common.cancel'), 'og')]];
    return screen(ctx, OWNER_ID, place, t(lang, a === 'nm' ? 'gift.name_ask' : 'gift.bday_ask', { max: gifts.NAME_MAX }), kb, 'gift-owner?');
  }
  if (a === 'nmx') return set({ name: '' }, 'name');
  if (a === 'bdx') return set({ bday: '' }, 'birthday');
  if (a === 'ws') return wishScreen(ctx, lang, place);
  if (a === 'wt') {
    const id = String(parts[2] || '');
    let wish = cfg.wish.filter((x) => x !== id);
    if (wish.length === cfg.wish.length) {
      if (wish.length >= gifts.WISH_MAX) {
        await answer(ctx, t(lang, 'gift.wish_full', { n: gifts.WISH_MAX }), true);
        return wishScreen(ctx, lang, place);
      }
      if (await gifts.findGift(ctx, id)) wish = [...wish, id];
    }
    await gifts.setConfig(ctx, OWNER_ID, { wish }, 'wishes');
    return wishScreen(ctx, lang, place);
  }
  if (a === 'g') return goalOwner(ctx, lang, place);
  if (a === 'gn') {
    const m = toInt(parts[2]) || 0;
    if (!gifts.PREMIUM[m]) return goalOwner(ctx, lang, place);
    const id = await gifts.newGoal(ctx, OWNER_ID, { kind: 'premium', months: m, emoji: '💎', target: gifts.PREMIUM[m] }, now);
    return goalOwner(ctx, lang, place, t(lang, id ? 'gift.goal_made' : 'gift.goal_busy'));
  }
  if (a === 'gp') {
    const list = (await gifts.catalog(ctx, [], 40, 'desc')).filter((g) => g.stars <= GOAL_GIFT_MAX).slice(0, 12);
    const kb = [];
    const b = (g) => btn(`${g.emoji} ${num(lang, g.stars)}`, `og:gg:${g.id}`);
    for (let k = 0; k < list.length; k += 3) kb.push(list.slice(k, k + 3).map(b));
    kb.push([btn(t(lang, 'common.back'), 'og:g')]);
    return screen(ctx, OWNER_ID, place, [t(lang, 'gift.og_pick'), ...(list.length ? [] : ['', t(lang, 'gift.tg_none')])].join('\n'), kb, 'gift-goal-pick');
  }
  if (a === 'gg') {
    const g = await gifts.findGift(ctx, parts[2] || '');
    if (!g || g.stars > GOAL_GIFT_MAX) return goalOwner(ctx, lang, place, t(lang, 'gift.err_soldout'));
    const id = await gifts.newGoal(ctx, OWNER_ID, { kind: 'gift', giftId: g.id, emoji: g.emoji, target: g.stars }, now);
    return goalOwner(ctx, lang, place, t(lang, id ? 'gift.goal_made' : 'gift.goal_busy'));
  }
  if (a === 'gx' || a === 'gxy' || a === 'gr') {
    const g = await gifts.current();
    if (!g) return goalOwner(ctx, lang, place);
    if (a === 'gx') {
      return screen(ctx, OWNER_ID, place, t(lang, 'gift.goal_cancel_q', { goal: goalLabel(lang, g), raised: Number(g.raised), n: Number(g.givers) }),
        [[btn(t(lang, 'gift.btn_goal_cancel_yes'), 'og:gxy'), btn(t(lang, 'common.cancel'), 'og:g')]], 'gift-goal-cancel?');
    }
    if (a === 'gxy') {
      const ok = await gifts.goalCancel(OWNER_ID, g.id);
      if (ok) await giftSweep(ctx);
      return goalOwner(ctx, lang, place, t(lang, ok ? 'gift.goal_canceled' : 'gift.goal_busy'));
    }
    await gifts.goalRetry(g.id);
    const again = await gifts.goal(g.id);
    if (again && again.status === 'reached') await deliverGoal(ctx, again);
    return goalOwner(ctx, lang, place);
  }
  if (a === 'j') return jarScreen(ctx, lang, toInt(parts[2]) === 1 ? 1 : 0, place);
  if (a === 'jd') return set({ digest: !cfg.digest }, 'jar');
  if (a === 'cp') return set({ capsule: !cfg.capsule }, 'capsule');
  if (a === 'co') return capsuleScreen(ctx, lang, toInt(parts[2]) || 0, Math.max(0, toInt(parts[3]) || 0), place);
  if (a === 'yr') return yearScreen(ctx, lang, toInt(parts[2]) === 1 ? 1 : 0, place);
  if (a === 'yd') {
    await gifts.setConfig(ctx, OWNER_ID, { recap: !cfg.recap }, 'recap');
    return yearScreen(ctx, lang, 0, place);
  }
  if (a === 'cu') return customScreen(ctx, lang, place);
  if (a === 'ca') {
    await state.set(OWNER_ID, 'gf_custom', {});
    return screen(ctx, OWNER_ID, place, t(lang, 'gift.cu_ask'), [[btn(t(lang, 'common.cancel'), 'og:cu')]], 'gift-custom?');
  }
  if (a === 'cx') {
    const ok = await gifts.offCustom(ctx, OWNER_ID, String(parts[2] || ''));
    return customScreen(ctx, lang, place, ok ? t(lang, 'gift.cu_removed') : '');
  }
  if (a === 'b') return blockedScreen(ctx, lang, place);
  if (a === 'u') {
    const uid = toInt(parts[2]) || 0;
    if (uid) await gifts.setBlocked(OWNER_ID, uid, false, now);
    return blockedScreen(ctx, lang, place, t(lang, 'gift.unblocked'));
  }
  if (a === 'sr') {
    const uid = toInt(parts[2]) || 0;
    if (!uid) return giftOwnerHome(ctx, lang, place);
    await state.set(OWNER_ID, 'gf_sreply', { uid });
    return screen(ctx, OWNER_ID, place, t(lang, 'gift.sreply_ask', { user: iso(await users.displayName(uid), 32) }), [[btn(t(lang, 'common.cancel'), 'og')]], 'gift-sreply?');
  }
  /* the rest act on one gift */
  const row = await gifts.get(toInt(parts[2]) || 0);
  if (!row || row.status === 'draft') return inboxScreen(ctx, lang, 0, place);
  if (a === 'c') return cardScreen(ctx, lang, row, place);
  if (a === 'th') {
    const m = row.kind === 'c' ? await tellGroup(ctx, row, 'gift.card_thanked_group', {}) : await tellGiver(ctx, row.user_id, 'gift.thanked_giver', (l) => ({ gift: giftLabel(l, row) }));
    if (m) await gifts.setThanked(row.id, Math.max(1, Number(row.thanked)));
    await answer(ctx, t(lang, m ? 'gift.thank_sent' : 'gift.unreachable'), !m);
    return cardScreen(ctx, lang, await gifts.get(row.id), place);
  }
  if (a === 'rp') {
    await state.set(OWNER_ID, 'gf_reply', { id: Number(row.id) });
    return screen(ctx, OWNER_ID, place, t(lang, 'gift.reply_ask', { gift: giftLabel(lang, row) }), [[btn(t(lang, 'common.cancel'), `og:c:${row.id}`)]], 'gift-reply?');
  }
  if (a === 'pn') {
    if (row.note && row.kind === 's') await gifts.setPinned(row.id, !Number(row.pinned));
    return cardScreen(ctx, lang, await gifts.get(row.id), place, t(lang, Number(row.pinned) ? 'gift.unpinned' : 'gift.pinned_now'));
  }
  if (a === 'bl') {
    const g = await gifts.giver(Number(row.user_id));
    const on = !(g && Number(g.blocked));
    if (Number(row.user_id) !== OWNER_ID) await gifts.setBlocked(OWNER_ID, Number(row.user_id), on, now);
    return cardScreen(ctx, lang, await gifts.get(row.id), place, t(lang, on ? 'gift.blocked_now' : 'gift.unblocked'));
  }
  return cardScreen(ctx, lang, row, place);
}

/* A message while one of the gift inputs is pending (givers' and the owner's). */
export async function giftInput(ctx, user, message, pending) {
  const lang = user.lang;
  const text = String(message.text || message.caption || '');
  const data = pending.data || {};
  if (pending.kind === 'gf_note') {
    const row = await gifts.mine(user.user_id, Number(data.id) || 0);
    if (!row || row.status !== 'draft') {
      await state.clear(user.user_id);
      return giftMenu(ctx, user, null, t(lang, 'gift.err_gone'));
    }
    const c = gifts.cleanNote(text, row.kind === 't' ? gifts.WORDS_MAX : gifts.NOTE_MAX);
    if (c.error) return noteAsk(ctx, user, row, null, t(lang, `gift.note_${c.error}`, { max: row.kind === 't' ? gifts.WORDS_MAX : gifts.NOTE_MAX }));
    await gifts.setNote(row.id, c.note);
    await state.clear(user.user_id);
    return giftDraft(ctx, user, await gifts.get(row.id), null);
  }
  if (pending.kind === 'gf_support') {
    const said = text.trim();
    if (!said || [...said].length > 1000) return screen(ctx, user.user_id, null, t(lang, said ? 'gift.note_long' : 'gift.note_empty', { max: 1000 }), [[btn(t(lang, 'common.back'), 'gf:h')]], 'pay-help?');
    const c = { note: said };
    await state.clear(user.user_id);
    const o = await users.get(OWNER_ID);
    const ol = (o && o.lang) || 'en';
    await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      text: t(ol, 'gift.support_owner', { user: iso(fullName(message.from), 40), id: String(user.user_id), text: esc(c.note) }),
      reply_markup: { inline_keyboard: [[btn(t(ol, 'gift.btn_answer'), `og:sr:${user.user_id}`), btn(t(ol, 'stars.btn'), 'sa:p')]] } }, 'pay-help-owner');
    await audit.log(user.user_id, 'system.paysupport', { details: { length: [...c.note].length } });
    return payHelp(ctx, user, null, t(lang, 'gift.write_sent'));
  }
  if (user.user_id !== OWNER_ID) {
    await state.clear(user.user_id);
    return null;
  }
  if (pending.kind === 'gf_name') {
    const name = gifts.cleanName(text);
    if (!name) return send(ctx, OWNER_ID, t(lang, 'gift.name_bad', { max: gifts.NAME_MAX }), [[btn(t(lang, 'common.cancel'), 'og')]], 'gift-owner?');
    await gifts.setConfig(ctx, OWNER_ID, { name }, 'name');
    return giftOwnerHome(ctx, lang, null, t(lang, 'gift.name_saved'));
  }
  if (pending.kind === 'gf_custom') {
    const x = gifts.parseCustom(text);
    if (x.error) return send(ctx, OWNER_ID, t(lang, `gift.cu_bad_${x.error}`, { name: 24, meaning: 100 }), [[btn(t(lang, 'common.cancel'), 'og:cu')]], 'gift-custom?');
    const why = await gifts.addCustom(ctx, OWNER_ID, x);
    await state.clear(OWNER_ID);
    return customScreen(ctx, lang, null, why ? t(lang, `gift.cu_err_${why}`, { max: gifts.CUSTOM_ON }) : t(lang, 'gift.cu_added', { gift: `${x.e} ${iso(x.n, 24)}` }));
  }
  if (pending.kind === 'gf_bday') {
    const bday = gifts.parseBirthday(text, lang);
    if (!bday) return send(ctx, OWNER_ID, t(lang, 'gift.bday_bad'), [[btn(t(lang, 'common.cancel'), 'og')]], 'gift-owner?');
    await gifts.setConfig(ctx, OWNER_ID, { bday }, 'birthday');
    return giftOwnerHome(ctx, lang, null, t(lang, 'gift.bday_saved', { d: bdayText(lang, bday) }));
  }
  const words = text.trim();
  if (!words || [...words].length > 1000) return send(ctx, OWNER_ID, t(lang, words ? 'gift.note_long' : 'gift.note_empty', { max: 1000 }), [[btn(t(lang, 'common.cancel'), 'og')]], 'gift-owner?');
  await state.clear(OWNER_ID);
  if (pending.kind === 'gf_sreply') {
    const uid = Number(data.uid) || 0;
    const u = await users.get(uid);
    const m = await send(ctx, uid, t((u && u.lang) || 'en', 'gift.support_answer', { text: esc(words) }), [[btn(t((u && u.lang) || 'en', 'gift.btn_help'), 'gf:h')]], 'pay-help-answer');
    return giftOwnerHome(ctx, lang, null, t(lang, m ? 'gift.answer_sent' : 'gift.unreachable'));
  }
  const row = await gifts.get(Number(data.id) || 0);
  if (!row) return giftOwnerHome(ctx, lang);
  const m = row.kind === 'c' ? await tellGroup(ctx, row, 'gift.card_answered_group', { text: esc(words) })
    : await tellGiver(ctx, row.user_id, 'gift.answered_giver', (l) => ({ gift: giftLabel(l, row), text: esc(words) }));
  if (m) await gifts.setThanked(row.id, 2);
  return cardScreen(ctx, lang, await gifts.get(row.id), null, t(lang, m ? 'gift.answer_sent' : 'gift.unreachable'));
}
