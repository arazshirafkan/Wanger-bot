/*
 * The Super Admin panel's management sections (Phase 10) and the global switch — the owner's private
 * chat; the same sections, limited by level, are the bot team's own panel (/staff, «ستاد»). The owner
 * panel itself (ui/owner.js), broadcasts and /status /shutdown /activate stay OWNER_ID only.
 * Who may do what is read from aegis_staff on every press and every input (engines/system.js
 * staff.levelOf) — a member who was removed or lowered loses the access at once:
 *   viewer   chats (list, search, details), version, health, errors, queues
 *   support  + refresh a chat, an error's details, the audit log, its seals (verify)
 *   manager  + suspend / resume / leave a chat, a chat's backup, message a chat, the log as CSV,
 *              seal now, pause / resume timed work, run the sweeps now, release stuck locks
 *   owner    + the team, system settings, the global backup and restore, the global switch
 *
 * callback_data — sa: home · sa:x (cancel an input)
 *   sa:c:f:<filter>:<offset> chats (a all · g groups · c channels · n bot not admin / missing rights · l left · s suspended) ·
 *   sa:c:q search · sa:c:i:<id> details · sa:c:r:<id> refresh · sa:c:s:<id> suspend? · sa:c:sy:<id> suspend! ·
 *   sa:c:u:<id> resume · sa:c:l:<id> leave? · sa:c:ly:<id> leave! · sa:c:b:<id> backup file · sa:c:m:<id> message it
 *   sa:s team · sa:s:a add · sa:s:i:<user> member · sa:s:v:<user>:<level> · sa:s:r:<user> remove? · sa:s:ry:<user> remove!
 *   sa:l:<a|p|s>:<before id> audit log (all · people · system) · sa:l:x CSV · sa:k seals · sa:k:v:<from> verify · sa:k:n seal now
 *   sa:g settings · sa:g:t:<key> toggle · sa:g:lc set the global log channel · sa:g:lx clear it
 *   sa:v version · sa:h health · sa:e:<before id> errors · sa:e:i:<id> one error · sa:u:<7|30|90> usage (the most used commands and fun features)
 *   sa:b backups · sa:b:g the global file · sa:b:c:<offset> a part of the chats · sa:b:r restore · sa:b:y apply · sa:b:n:<offset> next chats
 *   sa:q queues · sa:q:p pause / resume timed work · sa:q:s run the sweeps now · sa:q:u release stuck locks
 *   sy:st status · sy:off shut down? · sy:offy shut down! · sy:on activate     (owner only — lib/router.js)
 *   sa:m mother bot · sa:m:u link · sa:m:g make the secret · sa:m:t test · sa:m:x remove? · sa:m:x:y remove! · sa:m:h how commands work ·
 *   sa:m:c:<0|r|a> commands off / questions / questions and control (a asks: sa:m:c:a:y)
 *   sa:p ⭐ Stars (owner) · sa:p:o:<offset> older payments · sa:p:t support button on / off · sa:p:a amounts · sa:p:m monthly ·
 *   sa:p:i:<id> a payment · sa:p:r:<id> refund? · sa:p:ry:<id> refund! · sa:p:c:<id> stop its renewal · sa:p:u:<id> renew again
 *   dn «support Aegis» (anyone) · dn:o:<stars> an invoice · dn:m the monthly link     (lib/router.js; /start support opens it too)
 * Pending inputs (aegis_states): sa_find, sa_say {chat}, sa_staff, sa_restore, sa_logchat. A checked
 * restore file waits in aegis_kv restore_file ({ file, part, at }) until applied (30 min).
 */
import { db, InputFile } from 'sdk';
import { sql } from 'sdk/db';
import { ADMIN_PAGE, AI_DAILY_MAX, APP_URL, AUDIT_PAGE, AUTO_BACKUP_EVERY_SEC, EXPORT_MAX_ROWS, GLOBAL_BACKUP_CHATS, GLOBAL_BACKUP_MAX, LANGS, OWNER_ID, PHASE, RELEASED, STAFF_MAX, VERSION } from '../config.js';
import * as audit from '../core/audit.js';
import { COMMANDS_REV, syncStaffCommands } from '../core/commands.js';
import { LATEST } from '../core/migrations.js';
import * as kv from '../core/kv.js';
import * as state from '../core/state.js';
import { answer, btn, call, describeError, me, screen, send, setWakeChat, tryCall, urlBtn, wakeSoon, wakeStatus } from '../core/tg.js';
import { csv, esc, fullName, iso, isoMinute, nowSec, parseJson, RLM, short, toInt, utf8Bytes, utf8Text } from '../core/util.js';
import * as backup from '../engines/backup.js';
import * as chats from '../engines/chats.js';
import * as fun from '../engines/fun.js';
import * as system from '../engines/system.js';
import { allChats, globalBackup, globals, mother, seals, staff, stars, usage } from '../engines/system.js';
import * as users from '../engines/users.js';
import { dur, isRtl, num, t } from '../i18n/index.js';

export const INPUTS = new Set(['sa_find', 'sa_say', 'sa_staff', 'sa_restore', 'sa_logchat', 'sa_gemini', 'sa_wakechat', 'sa_mother_url', 'sa_mother_secret']);
const RESTORE_TTL = 30 * 60;

/* The level each action needs: "<section>:<action>" first, then "<section>". */
const NEED = {
  '': 'viewer', x: 'viewer', c: 'viewer', 'c:f': 'viewer', 'c:q': 'viewer', 'c:i': 'viewer', 'c:r': 'support',
  'c:s': 'manager', 'c:sy': 'manager', 'c:u': 'manager', 'c:l': 'manager', 'c:ly': 'manager', 'c:b': 'manager', 'c:m': 'manager',
  s: 'owner', l: 'support', 'l:x': 'manager', k: 'support', 'k:v': 'support', 'k:n': 'manager', g: 'owner',
  v: 'viewer', h: 'viewer', u: 'viewer', e: 'viewer', 'e:i': 'support', f: 'viewer', 'f:x': 'manager', b: 'owner', q: 'viewer', 'q:p': 'manager', 'q:s': 'manager', 'q:u': 'manager',
};
const needOf = (parts) => NEED[`${parts[1] || ''}:${parts[2] || ''}`] || NEED[parts[1] || ''] || 'owner';
const INPUT_NEED = { sa_find: 'viewer', sa_say: 'manager', sa_staff: 'owner', sa_restore: 'owner', sa_logchat: 'owner', sa_gemini: 'owner', sa_wakechat: 'owner', sa_mother_url: 'owner', sa_mother_secret: 'owner' };

const home = (lang) => [btn(t(lang, 'sa.btn_home'), 'sa')];
const lvl = (lang, level) => t(lang, `sa.level_${level}`);
const onOff = (lang, on) => t(lang, on ? 'common.on' : 'common.off');
const ago = (lang, at) => (Number(at) ? t(lang, 'sa.ago', { d: dur(lang, nowSec() - Number(at)) }) : '—');
const idText = (id) => `<code>${String(id)}</code>`;
const mark = (lang) => (isRtl(lang) ? RLM : ''); /* a line not made by t() still starts right-to-left in Persian */

/* ---------- home ---------- */

export async function homeScreen(ctx, user, level, place = null, notice = '') {
  const lang = user.lang;
  await state.clear(user.user_id);
  const s = await kv.all(ctx);
  const c = await chats.counts();
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, level === 'owner' ? 'sa.title_owner' : 'sa.title_staff'), t(lang, 'sa.your_level', { level: lvl(lang, level) }), '');
  lines.push(t(lang, 'sa.home_version', { version: VERSION, phase: PHASE }));
  lines.push(t(lang, 'sa.home_chats', { groups: c.groups, channels: c.channels, suspended: Object.keys(globals.suspended(s)).length }));
  lines.push(t(lang, 'sa.home_errors', { n: Number((await db.get(sql`SELECT count(*) AS n FROM aegis_errors WHERE at >= ${nowSec() - 86400}`)).n) }));
  if (system.isShutdown(s)) lines.push(t(lang, 'sa.home_shutdown'));
  if (!globals.on(s, 'g_jobs')) lines.push(t(lang, 'sa.home_jobs_paused'));
  const rows = [
    [btn(t(lang, 'sa.btn_chats'), 'sa:c:f:a:0'), btn(t(lang, 'sa.btn_health'), 'sa:h')],
    [btn(t(lang, 'sa.btn_errors'), 'sa:e'), btn(t(lang, 'sa.btn_queues'), 'sa:q')],
  ];
  rows.push([btn(t(lang, 'sa.btn_usage'), 'sa:u:7')]);
  const r3 = [btn(t(lang, 'sa.btn_version'), 'sa:v')];
  if (staff.can(level, 'support')) r3.push(btn(t(lang, 'sa.btn_log'), 'sa:l:a:0'));
  rows.push(r3);
  if (level === 'owner') {
    rows.push([btn(t(lang, 'sa.btn_staff'), 'sa:s'), btn(t(lang, 'sa.btn_settings'), 'sa:g')]);
    rows.push([btn(t(lang, 'sa.btn_backups'), 'sa:b'), btn(t(lang, 'sa.btn_switch'), 'sy:st')]);
    rows.push([btn(t(lang, 'sa.btn_ai'), 'sa:ai'), btn(t(lang, 'sa.btn_wake'), 'sa:w')]);
    rows.push([btn(t(lang, 'sa.btn_mother'), 'sa:m'), btn(t(lang, 'stars.btn'), 'sa:p')]);
    rows.push([btn(t(lang, 'owner.title_short'), 'op')]);
  } else rows.push([btn(t(lang, 'owner.btn_main'), 'mm')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), rows, 'sa-home');
}

/* /staff in private: the panel for the owner and the team; anyone else gets nothing from here. */
export async function command(ctx, user) {
  const level = await staff.levelOf(user.user_id);
  if (!level) return false;
  await homeScreen(ctx, user, level);
  return true;
}

/* ---------- chats ---------- */

const chatIcon = (c) => (c.type === 'channel' ? '📢' : '👥');
const chatTitle = (c) => c.title || (c.username ? `@${c.username}` : String(c.chat_id));

async function chatsScreen(ctx, user, filter, offset, place) {
  const lang = user.lang;
  const f = allChats.FILTERS.includes(filter) ? filter : 'a';
  const off = Math.max(0, offset || 0);
  const { rows, total } = await allChats.page(ctx, f, off, ADMIN_PAGE);
  const susp = globals.suspendedSet(await kv.all(ctx));
  const lines = [t(lang, 'sa.chats_title', { filter: t(lang, `sa.filter_${f}`), n: total }), ''];
  if (!rows.length) lines.push(t(lang, 'sa.chats_empty'));
  rows.forEach((c, i) => {
    const flags = `${Number(c.active) ? '' : ' 🚪'}${susp.has(Number(c.chat_id)) ? ' ⏸' : ''}${c.bot_status && c.bot_status !== 'administrator' && Number(c.active) ? ' ⚠️' : ''}`;
    lines.push(t(lang, 'sa.chats_item', { i: off + i + 1, icon: chatIcon(c), title: iso(chatTitle(c), 36), n: Number(c.member_count) || 0, flags }));
  });
  lines.push('', t(lang, 'sa.chats_hint'));
  const kb = [];
  for (let i = 0; i < rows.length; i += 4) kb.push(rows.slice(i, i + 4).map((c, j) => btn(String(off + i + j + 1), `sa:c:i:${c.chat_id}`)));
  const nav = [];
  if (off > 0) nav.push(btn('◀️', `sa:c:f:${f}:${Math.max(0, off - ADMIN_PAGE)}`));
  if (off + ADMIN_PAGE < total) nav.push(btn('▶️', `sa:c:f:${f}:${off + ADMIN_PAGE}`));
  if (nav.length) kb.push(nav);
  const fl = allChats.FILTERS.filter((x) => x !== f).map((x) => btn(t(lang, `sa.filter_${x}`), `sa:c:f:${x}:0`));
  kb.push(fl.slice(0, 3), fl.slice(3));
  kb.push([btn(t(lang, 'sa.btn_search'), 'sa:c:q')], home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-chats');
}

async function chatScreen(ctx, user, level, chatId, place, notice = '') {
  const lang = user.lang;
  const info = await allChats.info(chatId);
  if (!info) return chatsScreen(ctx, user, 'a', 0, place);
  const c = info.chat;
  const susp = globals.suspended(await kv.all(ctx))[String(chatId)];
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.chat_title', { icon: chatIcon(c), title: iso(chatTitle(c), 64) }));
  lines.push(t(lang, 'sa.chat_id', { id: idText(c.chat_id), type: esc(c.type), uname: c.username ? `@${esc(c.username)}` : '—' }));
  lines.push(t(lang, 'sa.chat_bot', { status: esc(c.bot_status || '—'), active: onOff(lang, !!Number(c.active)), setup: t(lang, Number(c.registered) ? 'sa.setup_yes' : 'sa.setup_no') }));
  lines.push(t(lang, 'sa.chat_members', { n: Number(c.member_count) || 0, admins: info.admins, lang: esc(c.lang || '') }));
  lines.push(t(lang, 'sa.chat_added', { ago: ago(lang, c.joined_at), by: idText(Number(c.added_by) || 0) }));
  lines.push(t(lang, 'sa.chat_data', { settings: info.settings, punishments: info.punishments, lockdown: info.lockdown, events: info.events }));
  const missing = parseJson(c.missing, []);
  if (missing.length) lines.push(t(lang, 'sa.chat_missing', { n: missing.length }));
  if (susp) lines.push('', t(lang, 'sa.chat_suspended', { ago: ago(lang, susp[0]), by: idText(susp[1]) }));
  const kb = [];
  const id = c.chat_id;
  if (staff.can(level, 'support')) kb.push([btn(t(lang, 'sa.btn_refresh_chat'), `sa:c:r:${id}`)]);
  if (staff.can(level, 'manager')) {
    kb.push([susp ? btn(t(lang, 'sa.btn_resume'), `sa:c:u:${id}`) : btn(t(lang, 'sa.btn_suspend'), `sa:c:s:${id}`)]);
    if (Number(c.active)) {
      kb.push([btn(t(lang, 'sa.btn_backup_chat'), `sa:c:b:${id}`), btn(t(lang, 'sa.btn_message'), `sa:c:m:${id}`)]);
      kb.push([btn(t(lang, 'sa.btn_leave'), `sa:c:l:${id}`)]);
    }
  }
  kb.push([btn(t(lang, 'sa.btn_chats'), 'sa:c:f:a:0')], home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-chat');
}

async function chatsCallback(ctx, user, level, parts, place) {
  const lang = user.lang;
  const [, , action, arg, arg2] = parts;
  if (!action || action === 'f') return chatsScreen(ctx, user, arg || 'a', toInt(arg2) || 0, place);
  if (action === 'q') {
    await state.set(user.user_id, 'sa_find');
    return screen(ctx, user.user_id, place, t(lang, 'sa.search_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:x')]], 'sa-search');
  }
  const id = toInt(arg);
  const chat = id === null ? null : await chats.get(id);
  if (!chat) return chatsScreen(ctx, user, 'a', 0, place);
  if (action === 'i') return chatScreen(ctx, user, level, id, place);
  if (action === 'r') {
    const r = await allChats.refresh(ctx, chat);
    await audit.log(user.user_id, 'chat.refresh', { chatId: id, details: { result: short(r, 80) } });
    const notice = r === 'ok' ? t(lang, 'sa.refreshed') : (r === 'gone' ? t(lang, 'sa.refresh_gone') : t(lang, 'sa.refresh_failed', { error: esc(r) }));
    return chatScreen(ctx, user, level, id, place, notice);
  }
  if (action === 's') {
    const rows = [[btn(t(lang, 'sa.btn_suspend_yes'), `sa:c:sy:${id}`), btn(t(lang, 'common.cancel'), `sa:c:i:${id}`)]];
    return screen(ctx, user.user_id, place, t(lang, 'sa.suspend_q', { title: iso(chatTitle(chat), 48) }), rows, 'sa-suspend?');
  }
  if (action === 'sy' || action === 'u') {
    const r = await globals.suspend(ctx, user.user_id, id, action === 'sy');
    const notice = r === 'full' ? t(lang, 'sa.suspend_full') : t(lang, action === 'sy' ? 'sa.suspended' : 'sa.resumed');
    return chatScreen(ctx, user, level, id, place, notice);
  }
  if (action === 'l') {
    const rows = [[btn(t(lang, 'sa.btn_leave_yes'), `sa:c:ly:${id}`), btn(t(lang, 'common.cancel'), `sa:c:i:${id}`)]];
    return screen(ctx, user.user_id, place, t(lang, 'sa.leave_q', { title: iso(chatTitle(chat), 48) }), rows, 'sa-leave?');
  }
  if (action === 'ly') {
    const ok = await allChats.leave(ctx, user.user_id, chat);
    return chatScreen(ctx, user, level, id, place, t(lang, ok ? 'sa.left' : 'sa.left_failed'));
  }
  if (action === 'b') {
    const data = await backup.make(chat);
    const name = `aegis-${chat.type === 'channel' ? 'channel' : 'group'}-${String(id).replace('-', '')}.json`;
    const ok = await tryCall(ctx, 'sendDocument', { chat_id: user.user_id, document: new InputFile(utf8Bytes(JSON.stringify(data, null, 1)), name, { type: 'application/json' }),
      caption: t(lang, 'sa.backup_chat_caption', { title: iso(chatTitle(chat), 48) }), parse_mode: 'HTML' }, 'sa-chat-backup');
    await audit.log(user.user_id, 'chat.backup', { chatId: id, details: { by: 'team' } });
    await answer(ctx, t(lang, ok ? 'sa.file_sent' : 'sa.file_failed'));
    return null;
  }
  if (action === 'm') {
    await state.set(user.user_id, 'sa_say', { chat: id });
    return screen(ctx, user.user_id, place, t(lang, 'sa.say_prompt', { title: iso(chatTitle(chat), 48) }), [[btn(t(lang, 'common.cancel'), `sa:c:i:${id}`)]], 'sa-say');
  }
  return chatScreen(ctx, user, level, id, place);
}

/* ---------- the team ---------- */

async function staffScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const list = await staff.list();
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.staff_title', { n: list.length }), '', t(lang, 'sa.staff_levels'), '');
  if (!list.length) lines.push(t(lang, 'sa.staff_empty'));
  list.forEach((r, i) => lines.push(t(lang, 'sa.staff_item', { i: i + 1, name: iso(r.name || String(r.user_id), 32), id: idText(r.user_id), level: lvl(lang, r.level) })));
  const kb = [];
  for (let i = 0; i < list.length; i += 4) kb.push(list.slice(i, i + 4).map((r, j) => btn(String(i + j + 1), `sa:s:i:${r.user_id}`)));
  kb.push([btn(t(lang, 'sa.btn_staff_add'), 'sa:s:a')], home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-staff');
}

async function memberScreen(ctx, user, uid, place, notice = '') {
  const lang = user.lang;
  const r = await staff.get(uid);
  if (!r) return staffScreen(ctx, user, place, t(lang, 'sa.staff_gone'));
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.member_title', { name: iso(r.name || String(uid), 48), id: idText(uid) }));
  lines.push(t(lang, 'sa.member_level', { level: lvl(lang, r.level), ago: ago(lang, r.added_at) }));
  lines.push('', t(lang, `sa.level_${r.level}_can`));
  const kb = [staff.LEVELS.map((l) => btn(`${l === r.level ? '✅ ' : ''}${lvl(lang, l)}`, `sa:s:v:${uid}:${l}`))];
  kb.push([btn(t(lang, 'sa.btn_staff_remove'), `sa:s:r:${uid}`)], [btn(t(lang, 'sa.btn_staff'), 'sa:s')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-member');
}

/* Tells the member (if they opened the bot) and sets their command menu. */
async function tellMember(ctx, uid, level) {
  const u = await users.get(uid);
  if (!u || !Number(u.started) || Number(u.blocked)) return;
  await syncStaffCommands(ctx, uid, u.lang, !!level);
  const text = level ? t(u.lang, 'sa.member_notice', { level: lvl(u.lang, level) }) : t(u.lang, 'sa.member_removed_notice');
  await send(ctx, uid, text, level ? [[btn(t(u.lang, 'sa.btn_open_staff'), 'sa')]] : null, 'sa-member-notice');
}

async function staffCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const [, , action, arg, arg2] = parts;
  if (action === 'a') {
    if ((await staff.total()) >= STAFF_MAX) return staffScreen(ctx, user, place, t(lang, 'sa.staff_full'));
    await state.set(user.user_id, 'sa_staff');
    return screen(ctx, user.user_id, place, t(lang, 'sa.staff_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:s')]], 'sa-staff-add');
  }
  const uid = toInt(arg);
  if (!action || uid === null) return staffScreen(ctx, user, place);
  if (action === 'i') return memberScreen(ctx, user, uid, place);
  if (action === 'v') {
    const r = await staff.set(user.user_id, uid, arg2, null);
    if (r === 'changed') await tellMember(ctx, uid, arg2);
    return memberScreen(ctx, user, uid, place, r === 'changed' ? t(lang, 'sa.level_set', { level: lvl(lang, arg2) }) : '');
  }
  if (action === 'r') {
    const r = await staff.get(uid);
    if (!r) return staffScreen(ctx, user, place, t(lang, 'sa.staff_gone'));
    const rows = [[btn(t(lang, 'common.yes_remove'), `sa:s:ry:${uid}`), btn(t(lang, 'common.no'), `sa:s:i:${uid}`)]];
    return screen(ctx, user.user_id, place, t(lang, 'sa.staff_remove_q', { name: iso(r.name || String(uid), 48) }), rows, 'sa-staff-remove?');
  }
  if (action === 'ry') {
    const done = await staff.remove(user.user_id, uid);
    if (done) await tellMember(ctx, uid, null);
    return staffScreen(ctx, user, place, done ? t(lang, 'sa.staff_removed') : t(lang, 'sa.staff_gone'));
  }
  return staffScreen(ctx, user, place);
}

/* The owner's message while sa_staff is pending: a numeric id, @username (someone who opened the bot) or a forwarded message. */
async function staffInput(ctx, user, message) {
  const lang = user.lang;
  let uid = null;
  let name = null;
  const o = message.forward_origin;
  if (o && o.type === 'user' && o.sender_user) {
    uid = o.sender_user.id;
    name = fullName(o.sender_user);
  } else if (o) {
    return send(ctx, user.user_id, t(lang, 'sa.staff_hidden'), [[btn(t(lang, 'common.cancel'), 'sa:s')]], 'sa-staff-bad');
  } else {
    const s = String(message.text || '').trim();
    if (/^\d{4,16}$/.test(s)) uid = toInt(s);
    else if (/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s)) {
      const u = await users.byUsername(s.replace(/^@/, ''));
      if (u) uid = Number(u.user_id);
    }
  }
  if (!uid || uid === OWNER_ID) return send(ctx, user.user_id, t(lang, 'sa.staff_bad'), [[btn(t(lang, 'common.cancel'), 'sa:s')]], 'sa-staff-bad');
  const known = await users.get(uid);
  if (!name && known) name = [known.first_name, known.last_name].filter(Boolean).join(' ') || (known.username ? `@${known.username}` : null);
  const r = await staff.set(user.user_id, uid, 'viewer', name);
  await state.clear(user.user_id);
  if (r === 'full') return staffScreen(ctx, user, null, t(lang, 'sa.staff_full'));
  if (r === 'added') await tellMember(ctx, uid, 'viewer');
  const notice = r === 'added' ? t(lang, known && Number(known.started) ? 'sa.staff_added' : 'sa.staff_added_unstarted') : t(lang, 'sa.staff_exists');
  return memberScreen(ctx, user, uid, null, notice);
}

/* ---------- the audit log and its seals ---------- */

const actorText = (lang, id) => (Number(id) === 0 ? t(lang, 'sa.actor_system') : (Number(id) === OWNER_ID ? t(lang, 'sa.actor_owner') : idText(id)));

async function logScreen(ctx, user, level, filter, before, place) {
  const lang = user.lang;
  const f = ['a', 'p', 's'].includes(filter) ? filter : 'a';
  const b = before > 0 ? before : 9007199254740991;
  const cond = f === 'p' ? sql`actor_id <> 0` : (f === 's' ? sql`actor_id = 0` : sql`1 = 1`);
  const list = await db.all(sql`SELECT * FROM aegis_audit WHERE id < ${b} AND ${cond} ORDER BY id DESC LIMIT ${AUDIT_PAGE}`);
  const lines = [t(lang, 'sa.log_title', { filter: t(lang, `sa.log_filter_${f}`) }), t(lang, 'sa.log_note'), ''];
  if (!list.length) lines.push(t(lang, 'sa.log_empty'));
  for (const r of list) {
    lines.push(t(lang, 'sa.log_item', {
      id: String(r.id), ago: ago(lang, r.at), actor: actorText(lang, r.actor_id), action: esc(r.action),
      chat: Number(r.chat_id) ? ` · ${idText(r.chat_id)}` : '', target: r.target ? ` · ${esc(short(r.target, 24))}` : '',
    }));
  }
  const kb = [];
  if (list.length === AUDIT_PAGE) kb.push([btn(t(lang, 'sa.btn_older'), `sa:l:${f}:${list[list.length - 1].id}`)]);
  kb.push(['a', 'p', 's'].filter((x) => x !== f).map((x) => btn(t(lang, `sa.log_filter_${x}`), `sa:l:${x}:0`)));
  const tools = [btn(t(lang, 'sa.btn_seals'), 'sa:k')];
  if (staff.can(level, 'manager')) tools.push(btn(t(lang, 'sa.btn_csv'), 'sa:l:x'));
  kb.push(tools, home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-log');
}

async function logCsv(ctx, user) {
  const list = await db.all(sql`SELECT * FROM aegis_audit ORDER BY id DESC LIMIT ${EXPORT_MAX_ROWS}`);
  const rows = [['id', 'time_utc', 'actor_id', 'chat_id', 'action', 'target', 'details']];
  for (const r of list) rows.push([r.id, isoMinute(r.at), r.actor_id, r.chat_id, r.action, r.target, r.details]);
  const ok = await tryCall(ctx, 'sendDocument', { chat_id: user.user_id, document: new InputFile(utf8Bytes(csv(rows)), 'aegis-audit-log.csv', { type: 'text/csv' }) }, 'sa-log-csv');
  await audit.log(user.user_id, 'system.log_export', { details: { rows: list.length } });
  await answer(ctx, t(user.lang, ok ? 'sa.file_sent' : 'sa.file_failed'));
  return null;
}

async function sealsScreen(ctx, user, level, place, notice = '') {
  const lang = user.lang;
  const sm = await seals.summary();
  const s = await kv.all(ctx);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.seals_title'), '', t(lang, 'sa.seals_explain'), '');
  lines.push(t(lang, 'sa.seals_rows', { rows: sm.rows, seals: sm.seals, unsealed: sm.unsealed }));
  if (sm.last) lines.push(t(lang, 'sa.seals_last', { id: String(sm.last.id), to: String(sm.last.to), ago: ago(lang, sm.last.at), hash: `<code>${sm.last.hash}</code>` }));
  lines.push(t(lang, sm.guard ? 'sa.seals_guard_on' : 'sa.seals_guard_off'));
  lines.push(globals.logChat(s) ? t(lang, 'sa.seals_channel', { id: idText(globals.logChat(s)) }) : t(lang, 'sa.seals_no_channel'));
  const kb = [[btn(t(lang, 'sa.btn_verify'), 'sa:k:v:1')]];
  if (staff.can(level, 'manager')) kb[0].push(btn(t(lang, 'sa.btn_seal_now'), 'sa:k:n'));
  kb.push([btn(t(lang, 'sa.btn_log'), 'sa:l:a:0')], home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-seals');
}

async function sealsCallback(ctx, user, level, parts, place) {
  const lang = user.lang;
  const action = parts[2];
  if (action === 'n') {
    const made = await seals.sealNow(ctx);
    if (made.length) await audit.log(user.user_id, 'system.seal', { details: { seals: made.length } });
    return sealsScreen(ctx, user, level, place, made.length ? t(lang, 'sa.sealed', { n: made.length }) : t(lang, 'sa.seal_nothing'));
  }
  if (action === 'v') {
    const r = await seals.verify(Math.max(1, toInt(parts[3]) || 1));
    const lines = [t(lang, 'sa.verify_title'), '', t(lang, 'sa.verify_checked', { seals: r.checked, rows: r.rows })];
    if (!r.checked) lines.push(t(lang, 'sa.verify_none'));
    else if (!r.bad.length) lines.push(t(lang, 'sa.verify_ok'));
    else for (const b of r.bad.slice(0, 10)) lines.push(t(lang, 'sa.verify_bad', { id: String(b.id), why: t(lang, `sa.why_${b.why}`) }));
    if (!r.next) lines.push('', t(lang, 'sa.verify_tail'));
    await audit.log(user.user_id, 'system.verify', { details: { from: toInt(parts[3]) || 1, checked: r.checked, bad: r.bad.length } });
    const kb = [];
    if (r.next) kb.push([btn(t(lang, 'sa.btn_verify_more'), `sa:k:v:${r.next}`)]);
    kb.push([btn(t(lang, 'sa.btn_seals'), 'sa:k')], home(lang));
    return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-verify');
  }
  return sealsScreen(ctx, user, level, place);
}

/* ---------- system settings ---------- */

async function settingsScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const s = await kv.all(ctx);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.settings_title'), '');
  for (const k of globals.FLAGS) lines.push(t(lang, `sa.set_${k}`, { state: onOff(lang, globals.on(s, k)) }), t(lang, `sa.set_${k}_note`), '');
  lines.push(globals.logChat(s) ? t(lang, 'sa.set_log_chat', { id: idText(globals.logChat(s)) }) : t(lang, 'sa.set_log_chat_none'), t(lang, 'sa.set_log_chat_note'));
  const kb = globals.FLAGS.map((k) => [btn(t(lang, `sa.btn_${k}`, { state: onOff(lang, globals.on(s, k)) }), `sa:g:t:${k}`)]);
  kb.push(globals.logChat(s) ? [btn(t(lang, 'sa.btn_log_chat'), 'sa:g:lc'), btn(t(lang, 'sa.btn_log_chat_clear'), 'sa:g:lx')] : [btn(t(lang, 'sa.btn_log_chat'), 'sa:g:lc')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-settings');
}

async function settingsCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const [, , action, key] = parts;
  if (action === 't' && globals.FLAGS.includes(key)) {
    const on = !globals.on(await kv.all(ctx), key);
    await globals.setFlag(ctx, user.user_id, key, on);
    return settingsScreen(ctx, user, place, t(lang, 'sa.setting_saved'));
  }
  if (action === 'lc') {
    await state.set(user.user_id, 'sa_logchat');
    return screen(ctx, user.user_id, place, t(lang, 'sa.log_chat_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:g')]], 'sa-log-chat');
  }
  if (action === 'lx') {
    await globals.setLogChat(ctx, user.user_id, 0);
    return settingsScreen(ctx, user, place, t(lang, 'sa.setting_saved'));
  }
  return settingsScreen(ctx, user, place);
}

/* A channel (forwarded post, @name or -100… id) where Aegis can post: the global log channel. */
async function logChatInput(ctx, user, message) {
  const lang = user.lang;
  const o = message.forward_origin;
  let ref = null;
  if (o && o.type === 'channel' && o.chat) ref = o.chat.id;
  else {
    const s = String(message.text || '').trim();
    if (/^-100\d{6,16}$/.test(s)) ref = toInt(s);
    else if (/^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s)) ref = s;
  }
  const retry = [[btn(t(lang, 'common.cancel'), 'sa:g')]];
  if (ref === null) return send(ctx, user.user_id, t(lang, 'sa.log_chat_bad'), retry, 'sa-log-chat-bad');
  let chat;
  try {
    chat = await call(ctx, 'getChat', { chat_id: ref }, 'sa-log-chat-get');
    const probe = await call(ctx, 'sendMessage', { chat_id: chat.id, text: t(lang, 'sa.log_chat_probe'), disable_notification: true }, 'sa-log-chat-probe');
    if (!probe) throw new Error('no message');
  } catch (err) {
    return send(ctx, user.user_id, t(lang, 'sa.log_chat_failed', { error: esc(describeError(err)) }), retry, 'sa-log-chat-fail');
  }
  await state.clear(user.user_id);
  await globals.setLogChat(ctx, user.user_id, chat.id);
  return settingsScreen(ctx, user, null, t(lang, 'sa.log_chat_set', { title: iso(chat.title || String(chat.id), 48) }));
}

/* ---------- version, health, errors ---------- */

/* ---------- usage ---------- */

const USAGE_DAYS = [7, 30, 90];
const USAGE_TOP = 25;
function usageLabel(lang, key) {
  const [kind, name] = [key.slice(0, 1), key.slice(2)];
  if (kind === 'f') {
    const f = fun.byCode(name);
    return f ? `${f.emoji} ${t(lang, `fun.n_${name}`).replace(RLM, '')}` : esc(name);
  }
  return `/${esc(name)}`;
}

async function usageScreen(ctx, user, days, place) {
  const lang = user.lang;
  const d = USAGE_DAYS.includes(days) ? days : 7;
  const rows = await usage.top(d, USAGE_TOP);
  const sum = await usage.totals(d);
  const lines = [t(lang, 'sa.us_title', { n: num(lang, d) }), ''];
  if (!rows.length) lines.push(t(lang, 'sa.us_empty'));
  else lines.push(t(lang, 'sa.us_total', { n: num(lang, sum.n), k: num(lang, sum.keys) }), '');
  rows.forEach((r, i) => lines.push(`${mark(lang)}${num(lang, i + 1)}. ${usageLabel(lang, String(r.key))} — <b>${num(lang, Number(r.n))}</b>`));
  lines.push('', t(lang, 'sa.us_note', { n: num(lang, usage.KEEP_DAYS) }));
  const kb = [USAGE_DAYS.map((x) => btn(`${x === d ? '• ' : ''}${t(lang, 'sa.us_days', { n: num(lang, x) })}`, `sa:u:${x}`)), home(lang)];
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-usage');
}

async function versionScreen(ctx, user, place) {
  const lang = user.lang;
  const s = await kv.all(ctx);
  const bot = await me(ctx);
  let tables = '—';
  try {
    tables = Number((await db.get(sql`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name LIKE 'aegis_%'`)).n);
  } catch (err) {
    tables = '—';
  }
  const lines = [
    t(lang, 'sa.version_title'), '',
    t(lang, 'sa.version_line', { version: VERSION, phase: PHASE, released: RELEASED }),
    t(lang, 'sa.version_data', { data: Number(s.data_version || 0), latest: LATEST, cmd: COMMANDS_REV }),
    t(lang, 'sa.version_bot', { uname: `@${esc(bot.username)}`, id: idText(bot.id) }),
    t(lang, 'sa.version_db', { tables }),
    t(lang, 'sa.version_langs', { n: LANGS.length, list: LANGS.join(', ') }),
    t(lang, 'sa.version_app', { url: esc(APP_URL || '—') }),
    '', t(lang, 'sa.version_platform'),
  ];
  return screen(ctx, user.user_id, place, lines.join('\n'), [home(lang)], 'sa-version');
}

const qLine = (lang, key, vars, late) => t(lang, `sa.q_${key}`, vars) + (late ? ` ${t(lang, 'sa.q_late', { n: late })}` : '');

function queueLines(lang, q) {
  return [
    qLine(lang, 'broadcasts', { running: q.broadcasts.running, queued: q.broadcasts.queued }, 0),
    qLine(lang, 'posts', { pending: q.posts.pending, scheduled: q.posts.scheduled }, q.posts.late),
    qLine(lang, 'schedules', { n: q.schedules.total }, q.schedules.late),
    qLine(lang, 'backups', { running: q.backups.running, failed: q.backups.failed }, 0),
    qLine(lang, 'captchas', { n: q.captchas.pending }, q.captchas.late),
    qLine(lang, 'lockdowns', { n: q.lockdowns.active }, q.lockdowns.late),
    qLine(lang, 'contests', { contests: q.contests.running, polls: q.polls.open }, q.contests.late + q.polls.late),
    qLine(lang, 'games', { n: q.games.running }, q.games.late),
    qLine(lang, 'misc', { media: q.media, inputs: q.inputs }, 0),
  ];
}

async function healthScreen(ctx, user, place) {
  const lang = user.lang;
  const h = await system.health(ctx);
  const now = nowSec();
  const lines = [t(lang, 'sa.health_title'), ''];
  lines.push(h.problems.length ? t(lang, 'sa.health_bad', { n: h.problems.length }) : t(lang, 'sa.health_ok'));
  for (const p of h.problems) lines.push(t(lang, `sa.problem_${p}`));
  lines.push('', t(lang, h.api ? 'sa.health_api_ok' : 'sa.health_api_bad'));
  if (h.webhook && h.webhook.managed) lines.push(t(lang, 'sa.health_webhook_managed'));
  else if (h.webhook) {
    lines.push(t(lang, 'sa.health_webhook', { state: onOff(lang, h.webhook.set), pending: h.webhook.pending, types: h.webhook.types }));
    if (h.webhook.lastError) lines.push(t(lang, 'sa.health_webhook_error', { ago: ago(lang, h.webhook.lastErrorAt), message: esc(short(h.webhook.lastError, 120)) }));
  } else lines.push(t(lang, 'sa.health_webhook_unknown'));
  lines.push(t(lang, 'sa.health_errors', { h1: h.errors1h, h24: h.errors24h }));
  lines.push(t(lang, 'sa.health_updates', { n: h.stuck }));
  lines.push(t(lang, 'sa.health_sweeps', { gc: ago(lang, h.gcAt), sweep: ago(lang, h.sweepAt) }));
  lines.push(t(lang, 'sa.health_join', { state: onOff(lang, h.join.on), n: h.join.n, bad: h.join.bad }));
  lines.push(t(lang, 'sa.health_jobs', { state: onOff(lang, h.jobs) }), t(lang, 'sa.health_switch', { state: t(lang, h.shutdown ? 'sa.switch_off' : 'sa.switch_on') }));
  lines.push(t(lang, 'sa.health_seals', { unsealed: h.seals.unsealed, guard: onOff(lang, h.seals.guard) }));
  lines.push('', t(lang, 'sa.health_queues', { late: system.lateTotal(h.queues) }), '', t(lang, 'sa.health_note', { at: isoMinute(now) }));
  return screen(ctx, user.user_id, place, lines.join('\n'), [[btn(t(lang, 'common.refresh'), 'sa:h'), btn(t(lang, 'sa.btn_queues'), 'sa:q')], home(lang)], 'sa-health');
}

async function errorsScreen(ctx, user, level, before, place) {
  const lang = user.lang;
  const now = nowSec();
  const n = async (since) => Number((await db.get(sql`SELECT count(*) AS n FROM aegis_errors WHERE at >= ${since}`)).n);
  const b = before > 0 ? before : 9007199254740991;
  const list = await db.all(sql`SELECT id, at, source, code, message FROM aegis_errors WHERE id < ${b} ORDER BY id DESC LIMIT ${ADMIN_PAGE}`);
  const top = await db.all(sql`SELECT source, count(*) AS n FROM aegis_errors WHERE at >= ${now - 7 * 86400} GROUP BY source ORDER BY n DESC LIMIT 5`);
  const lines = [t(lang, 'sa.errors_title'), '', t(lang, 'sa.errors_counts', { h1: await n(now - 3600), h24: await n(now - 86400), d7: await n(now - 7 * 86400) })];
  if (top.length) lines.push(t(lang, 'sa.errors_top', { list: top.map((r) => `<code>${esc(r.source)}</code> ${Number(r.n)}`).join(' · ') }));
  lines.push('');
  if (!list.length) lines.push(t(lang, 'sa.errors_empty'));
  list.forEach((r, i) => lines.push(t(lang, 'sa.errors_item', { i: i + 1, ago: ago(lang, r.at), source: esc(r.source), message: esc(short(r.message || '', 90)) })));
  const kb = [];
  if (staff.can(level, 'support')) for (let i = 0; i < list.length; i += 4) kb.push(list.slice(i, i + 4).map((r, j) => btn(String(i + j + 1), `sa:e:i:${r.id}`)));
  const nav = [];
  if (before > 0) nav.push(btn(t(lang, 'sa.btn_newest'), 'sa:e'));
  if (list.length === ADMIN_PAGE) nav.push(btn(t(lang, 'sa.btn_older'), `sa:e:${list[list.length - 1].id}`));
  if (nav.length) kb.push(nav);
  kb.push([btn(t(lang, 'sa.btn_fails'), 'sa:f')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-errors');
}

/*
 * 🌐 The failure log (aegis_fail_log, core/dedupe.js): Telegram's refusals and failures (api), outside sites
 * (net), slow calls (slow) and updates Telegram had to deliver again after a platform error (webhook) — kept
 * with no time limit; counts, the busiest sources and the newest entries; the whole log as a CSV file.
 */
const FAIL_KINDS = ['api', 'net', 'slow', 'webhook'];
async function failsScreen(ctx, user, level, before, place) {
  const lang = user.lang;
  const now = nowSec();
  const sum = async (since) => {
    const r = await db.all(sql`SELECT kind, sum(n) AS n FROM aegis_fail_log WHERE at >= ${since} GROUP BY kind`);
    const m = Object.fromEntries(r.map((x) => [x.kind, Number(x.n)]));
    return FAIL_KINDS.map((k) => `${t(lang, `sa.fail_kind_${k}`)} ${num(lang, m[k] || 0)}`).join(' · ');
  };
  const b = before > 0 ? before : 9007199254740991;
  const list = await db.all(sql`SELECT * FROM aegis_fail_log WHERE id < ${b} ORDER BY id DESC LIMIT ${ADMIN_PAGE}`);
  const top = await db.all(sql`SELECT kind, source, code, sum(n) AS n FROM aegis_fail_log WHERE at >= ${now - 7 * 86400} GROUP BY kind, source, code ORDER BY n DESC LIMIT 5`);
  const total = await db.get(sql`SELECT count(*) AS rows, min(at) AS first FROM aegis_fail_log`);
  const lines = [t(lang, 'sa.fails_title'), '', t(lang, 'sa.fails_explain'), ''];
  lines.push(t(lang, 'sa.fails_h24', { list: await sum(now - 86400) }), t(lang, 'sa.fails_d7', { list: await sum(now - 7 * 86400) }));
  lines.push(t(lang, 'sa.fails_kept', { n: num(lang, Number(total.rows) || 0), since: Number(total.first) ? isoMinute(total.first) : '—' }));
  if (top.length) lines.push(t(lang, 'sa.fails_top', { list: top.map((r) => `<code>${esc(r.kind)} ${esc(short(r.source, 40))} ${esc(r.code)}</code> ×${num(lang, Number(r.n))}`).join(' · ') }));
  lines.push('');
  if (!list.length) lines.push(t(lang, 'sa.fails_empty'));
  for (const r of list) {
    lines.push(t(lang, 'sa.fails_item', { at: isoMinute(r.at), kind: t(lang, `sa.fail_kind_${FAIL_KINDS.includes(r.kind) ? r.kind : 'api'}`),
      source: `<code>${esc(short(r.source, 40))}</code>`, code: `<code>${esc(r.code || '—')}</code>`, n: Number(r.n) > 1 ? ` ×${num(lang, Number(r.n))}` : '',
      ms: Number(r.ms) >= 1000 ? ` · ${num(lang, Math.round(Number(r.ms) / 100) / 10)} s` : '' }));
    if (r.message) lines.push(`${mark(lang)}   ${esc(short(r.message, 110))}`);
  }
  const kb = [];
  const nav = [];
  if (before > 0) nav.push(btn(t(lang, 'sa.btn_newest'), 'sa:f'));
  if (list.length === ADMIN_PAGE) nav.push(btn(t(lang, 'sa.btn_older'), `sa:f:${list[list.length - 1].id}`));
  if (nav.length) kb.push(nav);
  const row = [btn(t(lang, 'common.refresh'), 'sa:f')];
  if (staff.can(level, 'manager')) row.push(btn(t(lang, 'sa.btn_fails_csv'), 'sa:f:x'));
  kb.push(row, [btn(t(lang, 'sa.btn_errors'), 'sa:e')], home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-fails');
}

async function failsCsv(ctx, user) {
  const list = await db.all(sql`SELECT * FROM aegis_fail_log ORDER BY id DESC LIMIT ${EXPORT_MAX_ROWS}`);
  const rows = [['id', 'time_utc', 'kind', 'source', 'code', 'times', 'ms', 'chat_id', 'update_id', 'message']];
  for (const r of list) rows.push([r.id, isoMinute(r.at), r.kind, r.source, r.code, r.n, r.ms, r.chat_id, r.update_id, r.message]);
  const ok = await tryCall(ctx, 'sendDocument', { chat_id: user.user_id, document: new InputFile(utf8Bytes(csv(rows)), 'aegis-failures.csv', { type: 'text/csv' }),
    caption: t(user.lang, 'sa.fails_csv_caption', { n: num(user.lang, list.length) }) }, 'sa-fails-csv');
  await answer(ctx, t(user.lang, ok ? 'sa.file_sent' : 'sa.file_failed'));
  return null;
}

async function errorScreen(ctx, user, id, place) {
  const lang = user.lang;
  const r = await db.get(sql`SELECT * FROM aegis_errors WHERE id = ${id}`);
  if (!r) return errorsScreen(ctx, user, 'support', 0, place);
  const lines = [
    t(lang, 'sa.error_title', { id: String(r.id) }), '',
    t(lang, 'sa.error_when', { at: isoMinute(r.at), ago: ago(lang, r.at) }),
    t(lang, 'sa.error_where', { source: esc(r.source), code: esc(r.code || '—') }),
    t(lang, 'sa.error_who', { chat: idText(Number(r.chat_id) || 0), user: idText(Number(r.user_id) || 0), update: idText(Number(r.update_id) || 0) }),
    '', `${mark(lang)}<code>${esc(short(r.message || '', 500))}</code>`,
  ];
  if (r.stack) lines.push('', `<pre>${String(r.stack).slice(0, 900).split('\n').map((l) => mark(lang) + esc(l)).join('\n')}</pre>`);
  return screen(ctx, user.user_id, place, lines.join('\n'), [[btn(t(lang, 'sa.btn_errors'), 'sa:e')], home(lang)], 'sa-error');
}

/* ---------- queues and timed work ---------- */

async function queuesScreen(ctx, user, level, place, notice = '') {
  const lang = user.lang;
  const s = await kv.all(ctx);
  const q = await system.queues();
  const on = globals.on(s, 'g_jobs');
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.queues_title'), '', t(lang, on ? 'sa.jobs_on' : 'sa.jobs_off'), '', ...queueLines(lang, q));
  lines.push('', t(lang, 'sa.queues_sweeps', { gc: ago(lang, s.gc_at), sweep: ago(lang, s.sec_sweep_at) }), t(lang, 'sa.queues_note'));
  const kb = [[btn(t(lang, 'common.refresh'), 'sa:q')]];
  if (staff.can(level, 'manager')) {
    kb.push([btn(t(lang, on ? 'sa.btn_jobs_pause' : 'sa.btn_jobs_resume'), 'sa:q:p')]);
    kb.push([btn(t(lang, 'sa.btn_sweep_now'), 'sa:q:s'), btn(t(lang, 'sa.btn_release'), 'sa:q:u')]);
  }
  if (level === 'owner') kb.push([btn(t(lang, 'owner.btn_bc'), 'ob')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-queues');
}

async function queuesCallback(ctx, user, level, parts, place) {
  const lang = user.lang;
  const action = parts[2];
  if (action === 'p') {
    const on = globals.on(await kv.all(ctx), 'g_jobs');
    await globals.setFlag(ctx, user.user_id, 'g_jobs', !on);
    return queuesScreen(ctx, user, level, place, t(lang, on ? 'sa.jobs_paused' : 'sa.jobs_resumed'));
  }
  if (action === 's') {
    await system.sweepSoon(ctx, user.user_id);
    return queuesScreen(ctx, user, level, place, t(lang, 'sa.sweep_started'));
  }
  if (action === 'u') {
    const n = await system.releaseLocks(user.user_id);
    return queuesScreen(ctx, user, level, place, t(lang, 'sa.released', { n }));
  }
  return queuesScreen(ctx, user, level, place);
}

/* ---------- global backup and restore ---------- */

async function backupsScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const total = Number((await db.get(sql`SELECT count(*) AS n FROM aegis_chats WHERE active = 1`)).n);
  const parts = Math.max(1, Math.ceil(total / GLOBAL_BACKUP_CHATS));
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.backups_title'), '', t(lang, 'sa.backups_explain', { chats: total, parts, per: GLOBAL_BACKUP_CHATS }));
  const s = await kv.all(ctx);
  const autoOn = s.abk_on !== '0';
  lines.push('', autoOn ? t(lang, 'sa.autobk_on', { next: isoMinute(Math.max(nowSec(), Number(s.abk_at || nowSec()) + AUTO_BACKUP_EVERY_SEC)), last: Number(s.abk_last) ? isoMinute(Number(s.abk_last)) : t(lang, 'sa.autobk_never') }) : t(lang, 'sa.autobk_off'));
  const kb = [[btn(t(lang, 'sa.btn_backup_globals'), 'sa:b:g'), btn(t(lang, 'sa.btn_backup_chats'), 'sa:b:c:0')], [btn(t(lang, 'sa.btn_restore'), 'sa:b:r')]];
  if (user.user_id === OWNER_ID) kb.push([btn(t(lang, autoOn ? 'sa.btn_autobk_off' : 'sa.btn_autobk_on'), 'sa:b:a')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-backups');
}

/*
 * The automatic weekly backup (the clock, lib/jobs.js): every AUTO_BACKUP_EVERY_SEC the global settings
 * and then every chat's configuration, GLOBAL_BACKUP_CHATS a file, go to the owner's private chat — the
 * same files as the buttons, kept by Telegram. One file per run; the bot wakes itself for the next part.
 * The first week starts when this first runs. The owner turns it off in /staff → Backups.
 */
export async function autoBackup(ctx) {
  const s = await kv.all(ctx);
  if (s.abk_on === '0') return;
  const now = nowSec();
  const offRaw = s.abk_off === null || s.abk_off === undefined ? '' : String(s.abk_off);
  if (offRaw === '' && !Number(s.abk_at)) {
    await kv.set(ctx, 'abk_at', now);
    return;
  }
  if (offRaw === '' && now - Number(s.abk_at) < AUTO_BACKUP_EVERY_SEC) return;
  const owner = await users.get(OWNER_ID);
  if (!owner || !Number(owner.started) || Number(owner.blocked)) return;
  const who = { user_id: OWNER_ID, lang: owner.lang };
  const stamp = isoMinute(now).replace(/[ :]/g, '-');
  if (offRaw === '') {
    if (!(await kv.claim('abk_at', now, AUTO_BACKUP_EVERY_SEC))) return;
    const data = await globalBackup.makeGlobals(ctx);
    const caption = `${t(who.lang, 'sa.autobk_head')}\n${t(who.lang, 'sa.backup_globals_caption', { join: data.join.length, staff: data.staff.length })}`;
    await sendJson(ctx, who, data, `aegis-global-${stamp}.json`, caption, null, 'sa-autobackup');
    await kv.set(ctx, 'abk_off', '0');
    await kv.set(ctx, 'abk_last', now);
    await audit.log(0, 'system.backup', { details: { part: 'globals', auto: true } });
    await wakeSoon(ctx, 'autobackup');
    return;
  }
  const off = Math.max(0, toInt(offRaw) || 0);
  if (!(await kv.swap(ctx, 'abk_off', offRaw, String(off + GLOBAL_BACKUP_CHATS)))) return;
  const data = await globalBackup.makeChats(off, GLOBAL_BACKUP_CHATS);
  if (data.chats.length) {
    const caption = `${t(who.lang, 'sa.autobk_head')}\n${t(who.lang, 'sa.backup_chats_caption', { from: off + 1, to: off + data.chats.length, total: data.total })}`;
    await sendJson(ctx, who, data, `aegis-chats-${off / GLOBAL_BACKUP_CHATS + 1}-${stamp}.json`, caption, null, 'sa-autobackup');
    await audit.log(0, 'system.backup', { details: { part: 'chats', offset: off, chats: data.chats.length, auto: true } });
  }
  if (off + GLOBAL_BACKUP_CHATS >= data.total) await kv.set(ctx, 'abk_off', '');
  else await wakeSoon(ctx, 'autobackup');
}

async function sendJson(ctx, user, data, name, caption, rows, view) {
  const params = { chat_id: user.user_id, document: new InputFile(utf8Bytes(JSON.stringify(data)), name, { type: 'application/json' }), caption, parse_mode: 'HTML' };
  if (rows) params.reply_markup = { inline_keyboard: rows };
  return tryCall(ctx, 'sendDocument', params, view);
}

async function restoreReady(ctx) {
  const r = parseJson(await kv.get('restore_file'), null);
  return r && r.file && nowSec() - Number(r.at) <= RESTORE_TTL ? r : null;
}

async function loadRestore(ctx, file) {
  const bytes = await call(ctx, 'getFileContent', { file_id: file }, 'sa-restore-get');
  if (bytes.length > GLOBAL_BACKUP_MAX) return { error: 'too_big' };
  return globalBackup.check(utf8Text(bytes));
}

async function backupsCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const [, , action, arg] = parts;
  const stamp = isoMinute(nowSec()).replace(/[ :]/g, '-');
  if (action === 'g') {
    const data = await globalBackup.makeGlobals(ctx);
    const ok = await sendJson(ctx, user, data, `aegis-global-${stamp}.json`, t(lang, 'sa.backup_globals_caption', { join: data.join.length, staff: data.staff.length }), null, 'sa-backup-globals');
    await audit.log(user.user_id, 'system.backup', { details: { part: 'globals' } });
    await answer(ctx, t(lang, ok ? 'sa.file_sent' : 'sa.file_failed'));
    return null;
  }
  if (action === 'c') {
    const off = Math.max(0, toInt(arg) || 0);
    const data = await globalBackup.makeChats(off, GLOBAL_BACKUP_CHATS);
    const next = off + GLOBAL_BACKUP_CHATS < data.total ? [[btn(t(lang, 'sa.btn_backup_next'), `sa:b:c:${off + GLOBAL_BACKUP_CHATS}`)]] : null;
    const caption = t(lang, 'sa.backup_chats_caption', { from: Math.min(off + 1, data.total), to: off + data.chats.length, total: data.total });
    const ok = await sendJson(ctx, user, data, `aegis-chats-${off / GLOBAL_BACKUP_CHATS + 1}-${stamp}.json`, caption, next, 'sa-backup-chats');
    await audit.log(user.user_id, 'system.backup', { details: { part: 'chats', offset: off, chats: data.chats.length } });
    await answer(ctx, t(lang, ok ? 'sa.file_sent' : 'sa.file_failed'));
    return null;
  }
  if (action === 'a') {
    if (user.user_id !== OWNER_ID) return backupsScreen(ctx, user, place);
    const on = (await kv.all(ctx)).abk_on !== '0';
    await kv.set(ctx, 'abk_on', on ? '0' : '1');
    if (!on) await kv.set(ctx, 'abk_at', nowSec()); /* turned on again: the week starts now */
    await audit.log(user.user_id, 'system.autobackup', { details: { on: !on } });
    return backupsScreen(ctx, user, place, t(lang, on ? 'sa.autobk_turned_off' : 'sa.autobk_turned_on'));
  }
  if (action === 'r') {
    await state.set(user.user_id, 'sa_restore');
    return screen(ctx, user.user_id, place, t(lang, 'sa.restore_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:b')]], 'sa-restore');
  }
  if (action === 'y' || action === 'n') {
    const ready = await restoreReady(ctx);
    if (!ready) return backupsScreen(ctx, user, place, t(lang, 'sa.restore_expired'));
    const c = await loadRestore(ctx, ready.file);
    if (c.error) return backupsScreen(ctx, user, place, t(lang, `sa.restore_err_${c.error}`));
    if (c.part === 'globals') {
      const r = await globalBackup.applyGlobals(ctx, user.user_id, c.data);
      await kv.set(ctx, 'restore_file', null);
      return backupsScreen(ctx, user, place, t(lang, 'sa.restored_globals', r));
    }
    const r = await globalBackup.applyChats(ctx, user.user_id, c.data, action === 'n' ? Math.max(0, toInt(arg) || 0) : 0);
    if (!r.next) await kv.set(ctx, 'restore_file', null);
    const lines = [t(lang, 'sa.restored_chats', { applied: r.applied, skipped: r.skipped, values: r.values })];
    lines.push(r.next ? t(lang, 'sa.restore_more', { done: r.next, total: r.total }) : t(lang, 'sa.restore_done'));
    const kb = r.next ? [[btn(t(lang, 'sa.btn_restore_next'), `sa:b:n:${r.next}`)], [btn(t(lang, 'common.cancel'), 'sa:b')]] : [[btn(t(lang, 'sa.btn_backups'), 'sa:b')], home(lang)];
    return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-restore-step');
  }
  return backupsScreen(ctx, user, place);
}

/* The owner's message while sa_restore is pending: the JSON file. */
async function restoreInput(ctx, user, message) {
  const lang = user.lang;
  const retry = [[btn(t(lang, 'common.cancel'), 'sa:b')]];
  const doc = message.document;
  if (!doc) return send(ctx, user.user_id, t(lang, 'sa.restore_need_file'), retry, 'sa-restore-bad');
  if (Number(doc.file_size || 0) > GLOBAL_BACKUP_MAX) return send(ctx, user.user_id, t(lang, 'sa.restore_err_too_big'), retry, 'sa-restore-bad');
  let c;
  try {
    c = await loadRestore(ctx, doc.file_id);
  } catch (err) {
    return send(ctx, user.user_id, t(lang, 'sa.restore_download_failed', { error: esc(describeError(err)) }), retry, 'sa-restore-bad');
  }
  if (c.error) return send(ctx, user.user_id, t(lang, `sa.restore_err_${c.error}`), retry, 'sa-restore-bad');
  await state.clear(user.user_id);
  await kv.set(ctx, 'restore_file', JSON.stringify({ file: doc.file_id, part: c.part, at: nowSec() }));
  const text = c.part === 'globals' ? t(lang, 'sa.restore_q_globals', c.counts) : t(lang, 'sa.restore_q_chats', c.counts);
  return send(ctx, user.user_id, text, [[btn(t(lang, 'sa.btn_restore_yes'), 'sa:b:y'), btn(t(lang, 'common.cancel'), 'sa:b')]], 'sa-restore?');
}

/* ---------- entry points ---------- */

/* A press on sa:… — the level is read now; nobody outside the team gets an answer. */
export async function callback(ctx, user, parts, place) {
  const level = await staff.levelOf(user.user_id);
  if (!level) return null;
  if (!staff.can(level, needOf(parts))) {
    await answer(ctx, t(user.lang, 'sa.denied', { level: lvl(user.lang, level) }), true);
    return null;
  }
  const section = parts[1];
  if (section === 'c') return chatsCallback(ctx, user, level, parts, place);
  if (section === 's') return staffCallback(ctx, user, parts, place);
  if (section === 'l') {
    if (parts[2] === 'x') return logCsv(ctx, user);
    return logScreen(ctx, user, level, parts[2], toInt(parts[3]) || 0, place);
  }
  if (section === 'k') return sealsCallback(ctx, user, level, parts, place);
  if (section === 'g') return settingsCallback(ctx, user, parts, place);
  if (section === 'v') return versionScreen(ctx, user, place);
  if (section === 'u') return usageScreen(ctx, user, toInt(parts[2]) || 7, place);
  if (section === 'h') return healthScreen(ctx, user, place);
  if (section === 'e') {
    if (parts[2] === 'i') return errorScreen(ctx, user, toInt(parts[3]) || 0, place);
    return errorsScreen(ctx, user, level, toInt(parts[2]) || 0, place);
  }
  if (section === 'f') {
    if (parts[2] === 'x') return failsCsv(ctx, user);
    return failsScreen(ctx, user, level, toInt(parts[2]) || 0, place);
  }
  if (section === 'b') return backupsCallback(ctx, user, parts, place);
  if (section === 'q') return queuesCallback(ctx, user, level, parts, place);
  if (section === 'ai') return aiCallback(ctx, user, parts, place);
  if (section === 'w') return wakeCallback(ctx, user, parts, place);
  if (section === 'm') return motherCallback(ctx, user, parts, place);
  if (section === 'p') return starsCallback(ctx, user, parts, place);
  return homeScreen(ctx, user, level, place);
}

/* A message while one of INPUTS is pending — the level is checked again. */
export async function input(ctx, user, message, pending) {
  const lang = user.lang;
  const level = await staff.levelOf(user.user_id);
  if (!level || !staff.can(level, INPUT_NEED[pending.kind] || 'owner')) {
    await state.clear(user.user_id);
    return send(ctx, user.user_id, t(lang, 'sa.denied', { level: level ? lvl(lang, level) : '—' }), null, 'sa-denied');
  }
  if (pending.kind === 'sa_staff') return staffInput(ctx, user, message);
  if (pending.kind === 'sa_restore') return restoreInput(ctx, user, message);
  if (pending.kind === 'sa_logchat') return logChatInput(ctx, user, message);
  if (pending.kind === 'sa_gemini') return aiKeyInput(ctx, user, message);
  if (pending.kind === 'sa_wakechat') return wakeChatInput(ctx, user, message);
  if (pending.kind === 'sa_mother_url') return motherUrlInput(ctx, user, message);
  if (pending.kind === 'sa_mother_secret') return motherSecretInput(ctx, user, message, pending);
  if (pending.kind === 'sa_find') {
    const found = await allChats.find(message.text, ADMIN_PAGE);
    const lines = [t(lang, 'sa.search_title', { q: iso(String(message.text || ''), 32), n: found.length }), ''];
    if (!found.length) lines.push(t(lang, 'sa.search_none'));
    found.forEach((c, i) => lines.push(t(lang, 'sa.chats_item', { i: i + 1, icon: chatIcon(c), title: iso(chatTitle(c), 36), n: Number(c.member_count) || 0, flags: Number(c.active) ? '' : ' 🚪' })));
    const kb = [];
    for (let i = 0; i < found.length; i += 4) kb.push(found.slice(i, i + 4).map((c, j) => btn(String(i + j + 1), `sa:c:i:${c.chat_id}`)));
    kb.push([btn(t(lang, 'sa.btn_search'), 'sa:c:q'), btn(t(lang, 'sa.btn_chats'), 'sa:c:f:a:0')]);
    await state.clear(user.user_id);
    return send(ctx, user.user_id, lines.join('\n'), kb, 'sa-search-result');
  }
  if (pending.kind === 'sa_say') {
    const chat = await chats.get(toInt(pending.data.chat));
    const text = String(message.text || '').trim();
    if (!chat || !Number(chat.active)) {
      await state.clear(user.user_id);
      return send(ctx, user.user_id, t(lang, 'sa.say_gone'), [home(lang)], 'sa-say-gone');
    }
    if (!text) return send(ctx, user.user_id, t(lang, 'sa.say_text_only'), [[btn(t(lang, 'common.cancel'), `sa:c:i:${chat.chat_id}`)]], 'sa-say-bad');
    await state.clear(user.user_id);
    const m = await send(ctx, chat.chat_id, t(chat.lang, 'sa.say_header', { text: esc(text.slice(0, 3500)) }), null, 'sa-say-post');
    await audit.log(user.user_id, 'chat.message', { chatId: chat.chat_id, details: { ok: !!m, length: text.length } });
    return chatScreen(ctx, user, level, Number(chat.chat_id), null, t(lang, m ? 'sa.said' : 'sa.say_failed'));
  }
  await state.clear(user.user_id);
  return homeScreen(ctx, user, level);
}

/* ---------- ⏱ the scheduler: Aegis waking itself, and the outside clock ---------- */

async function wakeScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const w = await wakeStatus(ctx);
  const when = (at) => (at ? ago(lang, at) : t(lang, 'sa.wake_never'));
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.wake_title'), '', t(lang, 'sa.wake_self'), '');
  lines.push(w.chatId ? t(lang, 'sa.wake_chat_channel', { title: iso(w.chatTitle || String(w.chatId), 48) }) : t(lang, 'sa.wake_chat_owner'));
  lines.push(t(lang, 'sa.wake_last', { when: when(w.lastWake), n: num(lang, w.thisHour), cap: num(lang, w.cap) }));
  lines.push(t(lang, 'sa.wake_tick', { when: when(w.lastTick) }), t(lang, 'sa.wake_beat', { when: when(w.lastBeat) }), '');
  const url = `https://api.telegram.org/bot&lt;${esc(t(lang, 'sa.wake_helper_token'))}&gt;/sendMessage?chat_id=${w.chatId || '&lt;…&gt;'}&amp;text=tick`;
  lines.push(t(lang, 'sa.wake_clock', { url: `<code>${url}</code>` }));
  const kb = [[btn(t(lang, 'sa.btn_wake_channel'), 'sa:w:c')]];
  if (w.chatId) kb[0].push(btn(t(lang, 'sa.btn_wake_me'), 'sa:w:x'));
  kb.push([btn(t(lang, 'sa.btn_wake_test'), 'sa:w:t'), btn(t(lang, 'common.refresh'), 'sa:w')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-wake');
}

async function wakeCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const a = parts[2];
  if (a === 'c') {
    await state.set(user.user_id, 'sa_wakechat');
    return screen(ctx, user.user_id, place, t(lang, 'sa.wake_channel_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:w')]], 'sa-wake-ask');
  }
  if (a === 'x') {
    await setWakeChat(ctx, null, null);
    await audit.log(user.user_id, 'system.wake_chat', { details: { to: 0 } });
    return wakeScreen(ctx, user, place, t(lang, 'sa.wake_channel_cleared'));
  }
  if (a === 't') {
    const ok = await wakeSoon(ctx, 'test');
    return wakeScreen(ctx, user, place, t(lang, ok ? 'sa.wake_test_ok' : 'sa.wake_test_busy'));
  }
  return wakeScreen(ctx, user, place);
}

/* A private channel for the wakes and the outside clock's ticks: Aegis must be able to post and delete there. */
async function wakeChatInput(ctx, user, message) {
  const lang = user.lang;
  const o = message.forward_origin;
  let ref = null;
  if (o && o.type === 'channel' && o.chat) ref = o.chat.id;
  else {
    const s = String(message.text || '').trim();
    if (/^-100\d{6,16}$/.test(s)) ref = toInt(s);
    else if (/^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s)) ref = s;
  }
  const retry = [[btn(t(lang, 'common.cancel'), 'sa:w')]];
  if (ref === null) return send(ctx, user.user_id, t(lang, 'sa.wake_channel_bad'), retry, 'sa-wake-bad');
  let chat;
  try {
    chat = await call(ctx, 'getChat', { chat_id: ref }, 'sa-wake-get');
    const m = await call(ctx, 'getChatMember', { chat_id: chat.id, user_id: (await me(ctx)).id }, 'sa-wake-rights');
    if (chat.type !== 'channel' || m.status !== 'administrator' || !m.can_post_messages || !m.can_delete_messages) throw new Error(t(lang, 'sa.wake_channel_rights'));
  } catch (err) {
    return send(ctx, user.user_id, t(lang, 'sa.wake_channel_failed', { error: esc(String((err && err.description) || (err && err.message) || err)) }), retry, 'sa-wake-fail');
  }
  await state.clear(user.user_id);
  await setWakeChat(ctx, chat.id, chat.title || '');
  await audit.log(user.user_id, 'system.wake_chat', { details: { to: chat.id } });
  return wakeScreen(ctx, user, null, t(lang, 'sa.wake_channel_set', { title: iso(chat.title || String(chat.id), 48) }));
}

/* ---------- 🛰 the mother bot: signed reports to the owner's own bot (engines/system.js mother) ---------- */

const hostOf = (u) => String(u || '').replace(/^https:\/\//, '').split(/[/?#]/)[0];

const CMD_LEVEL = { '0': '', r: 'read', a: 'all' };
const levelCode = (level) => (level === 'all' ? 'a' : (level === 'read' ? 'r' : '0'));

async function motherScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const c = await mother.config(ctx);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.mother_title'), '');
  if (c.on) {
    lines.push(t(lang, 'sa.mother_on', { host: `<code>${esc(hostOf(c.url))}</code>` }));
    lines.push(t(lang, 'sa.mother_ok', { when: c.okAt ? ago(lang, c.okAt) : t(lang, 'sa.wake_never'), n: num(lang, c.sent) }));
    if (c.err) lines.push(t(lang, 'sa.mother_err', { error: esc(c.err), when: ago(lang, c.errAt) }));
    lines.push('', t(lang, `sa.mother_cmds_${levelCode(c.cmds)}`));
    const recent = await mother.recent(5);
    if (recent.length) {
      lines.push(t(lang, 'sa.mother_cmds_recent'));
      for (const r of recent) {
        lines.push(t(lang, 'sa.mother_cmd_item', {
          icon: r.status === 'done' ? '✅' : (r.status === 'refused' ? '⛔️' : '⚠️'), cmd: `<code>${esc(r.cmd)}</code>`,
          via: t(lang, r.via === 'post' ? 'sa.mother_via_post' : 'sa.mother_via_reply'), when: ago(lang, r.at),
        }));
      }
    }
    if (c.cmdErr) lines.push(t(lang, 'sa.mother_cmd_err', { error: esc(c.cmdErr), when: ago(lang, c.cmdErrAt) }));
  } else lines.push(t(lang, 'sa.mother_off'));
  lines.push('', t(lang, 'sa.mother_note'));
  const kb = [[btn(t(lang, c.on ? 'sa.btn_mother_replace' : 'sa.btn_mother_set'), 'sa:m:u')]];
  if (c.on) {
    kb.push([btn(t(lang, 'sa.btn_mother_test'), 'sa:m:t'), btn(t(lang, 'sa.btn_mother_remove'), 'sa:m:x')]);
    const tickOf = (code) => (levelCode(c.cmds) === code ? '✅ ' : '');
    kb.push([
      btn(`${tickOf('0')}${t(lang, 'sa.btn_mother_cmds_0')}`, 'sa:m:c:0'),
      btn(`${tickOf('r')}${t(lang, 'sa.btn_mother_cmds_r')}`, 'sa:m:c:r'),
      btn(`${tickOf('a')}${t(lang, 'sa.btn_mother_cmds_a')}`, 'sa:m:c:a'),
    ]);
  }
  kb.push([btn(t(lang, 'sa.btn_mother_help'), 'sa:m:h')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-mother');
}

/* How the mother bot sends commands: the two ways, the format and the commands (docs/MOTHER_BOT.md has the full protocol). */
async function motherHelp(ctx, user, place) {
  const lang = user.lang;
  const list = Object.entries(mother.CMDS).map(([cmd, level]) => `${mark(lang)}• <code>${cmd}</code> — ${t(lang, `sa.mother_cmd_${cmd}`)}${level === 'all' ? ' 🎛' : ''}`);
  const text = [t(lang, 'sa.mother_help_title'), '', t(lang, 'sa.mother_help_where'), '', t(lang, 'sa.mother_help_ways'), '', t(lang, 'sa.mother_help_cmds'), ...list].join('\n');
  return screen(ctx, user.user_id, place, text, [[btn(t(lang, 'common.back'), 'sa:m')], home(lang)], 'sa-mother-help');
}

async function motherCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const a = parts[2];
  if (a === 'u') {
    await state.set(user.user_id, 'sa_mother_url');
    return screen(ctx, user.user_id, place, t(lang, 'sa.mother_url_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:m')]], 'sa-mother-url');
  }
  if (a === 'h') return motherHelp(ctx, user, place);
  if (a === 't') {
    const problem = await mother.ping(ctx);
    if (problem === 'off') return motherScreen(ctx, user, place);
    return motherScreen(ctx, user, place, problem ? t(lang, 'sa.mother_ping_bad', { error: esc(problem) }) : t(lang, 'sa.mother_ping_ok'));
  }
  if (a === 'c' && parts[3] in CMD_LEVEL) {
    if (!(await mother.config(ctx)).on) return motherScreen(ctx, user, place);
    /* control (shut Aegis down, pause its work, suspend chats) is asked once more */
    if (parts[3] === 'a' && parts[4] !== 'y') {
      return screen(ctx, user.user_id, place, t(lang, 'sa.mother_cmds_all_q'), [[btn(t(lang, 'sa.btn_mother_cmds_a'), 'sa:m:c:a:y'), btn(t(lang, 'common.cancel'), 'sa:m')]], 'sa-mother-cmds?');
    }
    await mother.setCommands(ctx, user.user_id, CMD_LEVEL[parts[3]]);
    return motherScreen(ctx, user, place, t(lang, `sa.mother_cmds_${parts[3]}`));
  }
  if (a === 'g') {
    /* a secret made by Aegis for the address being linked: shown once, here, to be copied into the mother bot */
    const pending = await state.get(user.user_id);
    const url = String((pending && pending.kind === 'sa_mother_secret' && pending.data && pending.data.url) || '');
    if (!mother.okUrl(url)) return motherScreen(ctx, user, place);
    const secret = mother.newSecret();
    if (!secret) return send(ctx, user.user_id, t(lang, 'sa.mother_secret_prompt', { host: `<code>${esc(hostOf(url))}</code>` }), [[btn(t(lang, 'common.cancel'), 'sa:m')]], 'sa-mother-secret');
    await state.clear(user.user_id);
    const problem = await mother.connect(ctx, url, secret);
    await audit.log(user.user_id, 'system.mother_set', { details: { host: hostOf(url), ok: !problem, made: true } });
    const text = [t(lang, 'sa.mother_made', { secret: `<code>${secret}</code>` }), '', problem ? t(lang, 'sa.mother_saved_bad', { error: esc(problem) }) : t(lang, 'sa.mother_saved_ok')].join('\n');
    return screen(ctx, user.user_id, place, text, [[btn(t(lang, 'sa.btn_mother_hide'), 'sa:m')]], 'sa-mother-made');
  }
  if (a === 'x') {
    if (parts[3] !== 'y') {
      return screen(ctx, user.user_id, place, t(lang, 'sa.mother_remove_q'), [[btn(t(lang, 'sa.btn_mother_remove'), 'sa:m:x:y'), btn(t(lang, 'common.cancel'), 'sa:m')]], 'sa-mother-remove?');
    }
    await mother.disconnect(ctx);
    await audit.log(user.user_id, 'system.mother_removed', {});
    return motherScreen(ctx, user, place, t(lang, 'sa.mother_removed'));
  }
  return motherScreen(ctx, user, place);
}

async function motherUrlInput(ctx, user, message) {
  const lang = user.lang;
  const url = String(message.text || '').trim();
  const cancel = [[btn(t(lang, 'common.cancel'), 'sa:m')]];
  if (!mother.okUrl(url)) return send(ctx, user.user_id, t(lang, 'sa.mother_url_bad'), cancel, 'sa-mother-url-bad');
  await state.set(user.user_id, 'sa_mother_secret', { url });
  const kb = [[btn(t(lang, 'sa.btn_mother_make'), 'sa:m:g')], [btn(t(lang, 'common.cancel'), 'sa:m')]];
  return send(ctx, user.user_id, t(lang, 'sa.mother_secret_prompt', { host: `<code>${esc(hostOf(url))}</code>` }), kb, 'sa-mother-secret');
}

/* The shared secret: its message is deleted at once, and it is never shown again (only stored in aegis_kv). */
async function motherSecretInput(ctx, user, message, pending) {
  const lang = user.lang;
  const secret = String(message.text || '').trim();
  await tryCall(ctx, 'deleteMessage', { chat_id: user.user_id, message_id: message.message_id }, 'sa-mother-secret-delete');
  const url = String((pending.data && pending.data.url) || '');
  if (!mother.okUrl(url)) {
    await state.clear(user.user_id);
    return motherScreen(ctx, user, null);
  }
  if (!mother.okSecret(secret)) return send(ctx, user.user_id, t(lang, 'sa.mother_secret_bad'), [[btn(t(lang, 'sa.btn_mother_make'), 'sa:m:g')], [btn(t(lang, 'common.cancel'), 'sa:m')]], 'sa-mother-secret-bad');
  await state.clear(user.user_id);
  const problem = await mother.connect(ctx, url, secret);
  await audit.log(user.user_id, 'system.mother_set', { details: { host: hostOf(url), ok: !problem } });
  return motherScreen(ctx, user, null, problem ? t(lang, 'sa.mother_saved_bad', { error: esc(problem) }) : t(lang, 'sa.mother_saved_ok'));
}

/*
 * The owner hears about the mother bot's commands that change something (and its messages): one notice per
 * document; questions (ping, status, errors) only show on the 🛰 screen. A refused document — a wrong
 * signature, say — is told at most once an hour.
 */
export async function motherTaken(ctx, taken, why) {
  const owner = await users.get(OWNER_ID);
  const lang = (owner && owner.lang) || 'en';
  const kb = [[btn(t(lang, 'sa.btn_mother'), 'sa:m')]];
  if (why) {
    if (!(await kv.claim('mother_cmd_warn_at', nowSec(), 3600))) return;
    await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, text: t(lang, 'sa.mother_refused', { why: esc(why) }), parse_mode: 'HTML', reply_markup: { inline_keyboard: kb } }, 'mother-refused');
    return;
  }
  for (const c of taken) {
    if (c.status === 'done' && c.text) {
      await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, text: t(lang, 'sa.mother_says', { text: esc(c.text) }), parse_mode: 'HTML', reply_markup: { inline_keyboard: kb } }, 'mother-says');
    }
  }
  const told = taken.filter((c) => c.changed || (mother.CMDS[c.cmd] === 'all' && c.status !== 'done'));
  if (!told.length) return;
  const lines = [t(lang, 'sa.mother_did'), ''];
  for (const c of told) {
    const what = c.chatId ? `${t(lang, `sa.mother_cmd_${c.cmd}`)} (<code>${c.chatId}</code>)` : t(lang, `sa.mother_cmd_${c.cmd}`);
    const how = c.status === 'done' ? t(lang, c.result && c.result.changed === false ? 'sa.mother_did_same' : 'sa.mother_did_done') : esc(String(c.result || c.status));
    lines.push(`${mark(lang)}${c.status === 'done' ? '✅' : '⛔️'} ${what} — ${how}`);
  }
  await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, text: lines.join('\n'), parse_mode: 'HTML', reply_markup: { inline_keyboard: kb } }, 'mother-did');
}

/* A post in the wake channel in the aegis.cmd format (lib/router.js): checked against the secret, then taken. */
export async function motherPost(ctx, text) {
  const c = await mother.config(ctx);
  if (!c.on) return;
  const doc = mother.fromPost(c.secret, text);
  if (!doc.ok) {
    await mother.refuse(ctx, `${doc.why} (in the channel)`);
    await motherTaken(ctx, [], doc.why);
    return;
  }
  const taken = await mother.take(ctx, doc.list, 'post');
  if (taken.length) await motherTaken(ctx, taken, null);
}

/* ---------- ⭐ Stars: «support Aegis», once or monthly (engines/system.js stars) ---------- */

const STARS_PAGE = 8;

function payLine(lang, r, i, name) {
  const flags = `${r.kind === 'month' ? ' 💫' : ''}${Number(r.recurring) ? ' 🔁' : ''}${Number(r.canceled) ? ' ⏸' : ''}${Number(r.refunded) ? ' ↩️' : ''}`;
  return t(lang, 'stars.item', { i: num(lang, i), n: num(lang, Number(r.amount)), user: iso(name, 28), when: ago(lang, r.at), flags });
}

async function starsScreen(ctx, user, place, offset = 0, notice = '') {
  const lang = user.lang;
  const cfg = await stars.config(ctx);
  const tot = await stars.totals(nowSec());
  const bal = await stars.balance(ctx);
  const list = await stars.recent(STARS_PAGE + 1, offset);
  const shown = list.slice(0, STARS_PAGE);
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'stars.title'), '');
  lines.push(t(lang, 'stars.balance', { n: bal === null ? '—' : num(lang, bal) }));
  lines.push(t(lang, 'stars.totals', { s: num(lang, tot.s30), n: num(lang, tot.n30), total: num(lang, cfg.total) }));
  lines.push(t(lang, 'stars.monthly_now', { n: num(lang, tot.monthly) }));
  lines.push('', t(lang, cfg.on ? 'stars.support_on' : 'stars.support_off'));
  const month = cfg.month ? t(lang, 'stars.offer_month', { n: num(lang, cfg.month) }) : t(lang, 'stars.offer_no_month');
  lines.push(t(lang, 'stars.offer', { amounts: cfg.amounts.map((a) => num(lang, a)).join(' · '), month }));
  if (cfg.on) lines.push(t(lang, 'stars.share', { link: `<code>https://t.me/${esc((await me(ctx)).username)}?start=support</code>` }));
  const gt = await stars.giftTotals(nowSec());
  lines.push('', t(lang, cfg.gifts ? 'stars.gifts_on' : 'stars.gifts_off', { n: num(lang, gt.n30), s: num(lang, gt.s30) }));
  lines.push('');
  if (shown.length) {
    lines.push(t(lang, 'stars.recent'));
    for (let k = 0; k < shown.length; k += 1) lines.push(payLine(lang, shown[k], offset + k + 1, await users.displayName(Number(shown[k].user_id))));
  } else lines.push(t(lang, 'stars.none'));
  lines.push('', t(lang, 'stars.note'));
  const kb = [[btn(t(lang, cfg.on ? 'stars.btn_off' : 'stars.btn_on'), 'sa:p:t')], [btn(t(lang, 'stars.btn_amounts'), 'sa:p:a'), btn(t(lang, 'stars.btn_monthly'), 'sa:p:m')],
    [btn(t(lang, cfg.gifts ? 'stars.btn_gifts_off' : 'stars.btn_gifts_on'), 'sa:p:g')]];
  for (let k = 0; k < shown.length; k += 4) kb.push(shown.slice(k, k + 4).map((r, j) => btn(String(offset + k + j + 1), `sa:p:i:${r.id}`)));
  const nav = [];
  if (offset > 0) nav.push(btn(t(lang, 'sa.btn_newest'), 'sa:p'));
  if (list.length > STARS_PAGE) nav.push(btn(t(lang, 'sa.btn_older'), `sa:p:o:${offset + STARS_PAGE}`));
  if (nav.length) kb.push(nav);
  kb.push([btn(t(lang, 'common.refresh'), 'sa:p')], home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-stars');
}

async function payScreen(ctx, user, row, place, notice = '') {
  const lang = user.lang;
  const now = nowSec();
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'stars.pay_title', { n: num(lang, Number(row.amount)) }), '');
  lines.push(t(lang, 'stars.pay_who', { user: iso(await users.displayName(Number(row.user_id)), 40), id: String(row.user_id) }));
  lines.push(t(lang, row.kind === 'month' ? (Number(row.recurring) ? 'stars.pay_kind_renewal' : 'stars.pay_kind_month') : 'stars.pay_kind_once'));
  lines.push(t(lang, 'stars.pay_when', { when: ago(lang, row.at) }));
  const live = row.kind === 'month' && !Number(row.refunded) && Number(row.sub_until) > now;
  if (row.kind === 'month' && Number(row.sub_until)) {
    lines.push(t(lang, live ? (Number(row.canceled) ? 'stars.pay_ends' : 'stars.pay_renews') : 'stars.pay_ended', { time: dur(lang, Math.abs(Number(row.sub_until) - now)) }));
  }
  if (Number(row.refunded)) lines.push(t(lang, 'stars.pay_refunded'));
  lines.push(t(lang, 'stars.pay_charge', { charge: `<code>${esc(row.charge)}</code>` }));
  const kb = [];
  if (!Number(row.refunded)) kb.push([btn(t(lang, 'stars.btn_refund'), `sa:p:r:${row.id}`)]);
  if (live) kb.push([btn(t(lang, Number(row.canceled) ? 'stars.btn_resume' : 'stars.btn_stop'), `sa:p:${Number(row.canceled) ? 'u' : 'c'}:${row.id}`)]);
  kb.push([btn(t(lang, 'common.back'), 'sa:p')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-stars-pay');
}

async function starsCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const a = parts[2];
  if (a === 't') {
    const cfg = await stars.config(ctx);
    await stars.setFlag(ctx, user.user_id, !cfg.on);
    return starsScreen(ctx, user, place, 0, t(lang, cfg.on ? 'stars.turned_off' : 'stars.turned_on'));
  }
  if (a === 'a') {
    await stars.nextAmounts(ctx, user.user_id);
    return starsScreen(ctx, user, place);
  }
  if (a === 'g') {
    const cfg = await stars.config(ctx);
    await stars.setGifts(ctx, user.user_id, !cfg.gifts);
    return starsScreen(ctx, user, place, 0, t(lang, cfg.gifts ? 'stars.gifts_turned_off' : 'stars.gifts_turned_on'));
  }
  if (a === 'm') {
    await stars.nextMonthly(ctx, user.user_id);
    return starsScreen(ctx, user, place);
  }
  if (a === 'o') return starsScreen(ctx, user, place, Math.max(0, toInt(parts[3]) || 0));
  const row = ['i', 'r', 'ry', 'c', 'u'].includes(a) ? await stars.get(toInt(parts[3]) || 0) : null;
  if (!row) return starsScreen(ctx, user, place);
  if (a === 'r') {
    const name = iso(await users.displayName(Number(row.user_id)), 40);
    return screen(ctx, user.user_id, place, t(lang, 'stars.refund_q', { n: num(lang, Number(row.amount)), user: name }),
      [[btn(t(lang, 'stars.btn_refund'), `sa:p:ry:${row.id}`), btn(t(lang, 'common.cancel'), `sa:p:i:${row.id}`)]], 'sa-stars-refund?');
  }
  if (a === 'ry') {
    if (Number(row.refunded)) return payScreen(ctx, user, row, place);
    const problem = await stars.refund(ctx, user.user_id, row);
    return payScreen(ctx, user, await stars.get(row.id), place, problem ? t(lang, 'stars.refund_bad', { error: esc(problem) }) : t(lang, 'stars.refund_ok'));
  }
  if (a === 'c' || a === 'u') {
    const problem = await stars.renewal(ctx, user.user_id, row, a === 'c');
    const ok = t(lang, a === 'c' ? 'stars.stopped' : 'stars.resumed');
    return payScreen(ctx, user, await stars.get(row.id), place, problem ? t(lang, 'chat.tg_error', { error: esc(problem) }) : ok);
  }
  return payScreen(ctx, user, row, place);
}

/* «Support Aegis» for anyone in private (the main menu's button, /start support): false while the owner has it off. */
export async function supportScreen(ctx, user, place = null) {
  const lang = user.lang;
  const cfg = await stars.config(ctx);
  if (!cfg.on) return false;
  const lines = [t(lang, 'stars.support_text')];
  if (cfg.month) lines.push('', t(lang, 'stars.support_month', { n: num(lang, cfg.month) }));
  const kb = [cfg.amounts.map((n) => btn(`⭐ ${num(lang, n)}`, `dn:o:${n}`))];
  if (cfg.month) kb.push([btn(t(lang, 'stars.btn_month', { n: num(lang, cfg.month) }), 'dn:m')]);
  const sup = await stars.supporter(user.user_id, nowSec());
  if (sup) {
    lines.push('', t(lang, sup.badge ? 'stars.badge_on' : 'stars.badge_off'));
    kb.push([btn(t(lang, sup.badge ? 'stars.btn_badge_hide' : 'stars.btn_badge_show'), 'dn:b')]);
  }
  kb.push([btn(t(lang, 'common.back'), 'mm')]);
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'support');
}

/* dn:b — a monthly supporter shows or hides the 💫 badge in groups' /me and /top (their choice: a payment is private). */
async function badgeToggle(ctx, user, place) {
  const lang = user.lang;
  const now = nowSec();
  const sup = await stars.supporter(user.user_id, now);
  if (!sup) {
    await answer(ctx, t(lang, 'stars.badge_none'), true);
    return null;
  }
  const on = await stars.setBadge(user.user_id, !sup.badge, now);
  await answer(ctx);
  return screen(ctx, user.user_id, place, t(lang, on ? 'stars.badge_on' : 'stars.badge_off'),
    [[btn(t(lang, on ? 'stars.btn_badge_hide' : 'stars.btn_badge_show'), 'dn:b')], [btn(t(lang, 'common.back'), 'mm')]], 'support-badge');
}

export async function supportCallback(ctx, user, parts, place) {
  const lang = user.lang;
  if (parts[1] === 'b') return badgeToggle(ctx, user, place);
  const cfg = await stars.config(ctx);
  if (!cfg.on) {
    await answer(ctx, t(lang, 'stars.support_closed'), true);
    return null;
  }
  if (parts[1] === 'o' && cfg.amounts.includes(toInt(parts[2]))) {
    const n = toInt(parts[2]);
    await call(ctx, 'sendInvoice', {
      chat_id: user.user_id, title: t(lang, 'stars.inv_title'), description: t(lang, 'stars.inv_desc', { n: num(lang, n) }), payload: `don:${n}`,
      currency: 'XTR', prices: [{ label: t(lang, 'stars.inv_label'), amount: n }],
    }, 'stars-invoice');
    await answer(ctx);
    return true;
  }
  if (parts[1] === 'm' && cfg.month) {
    const url = await call(ctx, 'createInvoiceLink', {
      title: t(lang, 'stars.inv_title_month'), description: t(lang, 'stars.inv_desc_month', { n: num(lang, cfg.month) }), payload: `sub:${cfg.month}`,
      currency: 'XTR', prices: [{ label: t(lang, 'stars.inv_label'), amount: cfg.month }], subscription_period: 2592000,
    }, 'stars-month-link');
    await answer(ctx);
    return send(ctx, user.user_id, t(lang, 'stars.month_ready', { n: num(lang, cfg.month) }), [[urlBtn(t(lang, 'stars.btn_subscribe', { n: num(lang, cfg.month) }), url)]], 'stars-month');
  }
  return supportScreen(ctx, user, place);
}

/* Telegram asks before taking the Stars: still offered, the same amount, Aegis running. */
export async function preCheckout(ctx, q) {
  const u = await users.get(q.from.id);
  const lang = (u && u.lang) || 'en';
  const why = ctx.shutdown ? 'off' : stars.check(await stars.config(ctx), q.invoice_payload, q.currency, q.total_amount);
  await call(ctx, 'answerPreCheckoutQuery', why
    ? { pre_checkout_query_id: q.id, ok: false, error_message: t(lang, `stars.pre_${why}`) }
    : { pre_checkout_query_id: q.id, ok: true }, 'stars-pre-checkout');
}

/* A payment (successful_payment) or a refund (refunded_payment) in a member's private chat: kept once, thanked, the owner told. */
export async function paid(ctx, user, message) {
  const owner = await users.get(OWNER_ID);
  const ol = (owner && owner.lang) || 'en';
  const who = iso(fullName(message.from), 40);
  if (message.refunded_payment) {
    const row = await stars.byCharge(message.refunded_payment.telegram_payment_charge_id);
    if (row && (await stars.markRefunded(ctx, row))) {
      await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, text: t(ol, 'stars.owner_refunded', { n: num(ol, Number(row.amount)), user: who }), parse_mode: 'HTML' }, 'stars-refunded');
    }
    return;
  }
  const p = message.successful_payment;
  if (!p || p.currency !== 'XTR') return;
  const id = await stars.record(ctx, user.user_id, p);
  if (!id) return;
  const month = /^sub:/.test(String(p.invoice_payload || ''));
  await audit.log(user.user_id, 'system.stars_paid', { details: { id, amount: Number(p.total_amount), month } });
  const renewal = !!(p.is_recurring && !p.is_first_recurring);
  if (!renewal) {
    const kb = month ? [[btn(t(user.lang, 'stars.btn_badge_show'), 'dn:b')], [btn(t(user.lang, 'common.back'), 'mm')]] : [[btn(t(user.lang, 'common.back'), 'mm')]];
    await send(ctx, user.user_id, t(user.lang, month ? 'stars.thanks_month' : 'stars.thanks', { n: num(user.lang, Number(p.total_amount)) }), kb, 'stars-thanks');
  }
  const key = renewal ? 'stars.owner_renewed' : (month ? 'stars.owner_month' : 'stars.owner_paid');
  await tryCall(ctx, 'sendMessage', { chat_id: OWNER_ID, text: t(ol, key, { n: num(ol, Number(p.total_amount)), user: who }), parse_mode: 'HTML',
    reply_markup: { inline_keyboard: [[btn(t(ol, 'stars.btn'), `sa:p:i:${id}`)]] } }, 'stars-owner-told');
}

/* ---------- 🤖 Gemini (the owner's key for «از ربات بپرس») ---------- */

const maskKey = (k) => (k ? `${String(k).slice(0, 4)}…${String(k).slice(-4)}` : '');

async function aiScreen(ctx, user, place, notice = '') {
  const lang = user.lang;
  const s = await kv.all(ctx);
  const on = !!(s.gemini_key && s.gemini_model);
  const today = Number(s.ai_day) === Math.floor(nowSec() / 86400) ? Number(s.ai_n || 0) : 0;
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sa.ai_title'), '');
  if (on) {
    lines.push(t(lang, 'sa.ai_on', { model: esc(String(s.gemini_model).replace(/^models\//, '')), key: `<code>${esc(maskKey(s.gemini_key))}</code>`, ago: ago(lang, s.gemini_at) }));
    lines.push(t(lang, 'sa.ai_today', { n: num(lang, Math.min(today, AI_DAILY_MAX)), max: num(lang, AI_DAILY_MAX) }));
  } else {
    lines.push(t(lang, 'sa.ai_off'));
    if (s.gemini_err) lines.push(t(lang, 'sa.ai_last_err', { ago: ago(lang, s.gemini_err_at), error: esc(s.gemini_err) }));
  }
  lines.push('', t(lang, 'sa.ai_note'));
  const kb = [[btn(t(lang, on ? 'sa.btn_ai_replace' : 'sa.btn_ai_set'), 'sa:ai:k')]];
  if (on) kb.push([btn(t(lang, 'sa.btn_ai_test'), 'sa:ai:t'), btn(t(lang, 'sa.btn_ai_remove'), 'sa:ai:x')]);
  kb.push(home(lang));
  return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'sa-ai');
}

async function aiCallback(ctx, user, parts, place) {
  const lang = user.lang;
  const a = parts[2];
  if (a === 'k') {
    await state.set(user.user_id, 'sa_gemini');
    return screen(ctx, user.user_id, place, t(lang, 'sa.ai_prompt'), [[btn(t(lang, 'common.cancel'), 'sa:ai')]], 'sa-ai-ask');
  }
  if (a === 't') {
    const s = await kv.all(ctx);
    if (!s.gemini_key || !s.gemini_model) return aiScreen(ctx, user, place);
    const r = await fun.ai.ask(s.gemini_key, s.gemini_model, 'Say hello in one short sentence, in Persian.', { search: false, max: 60 });
    return aiScreen(ctx, user, place, r.error ? t(lang, `sa.ai_err_${AI_ERRORS.has(r.error) ? r.error : 'other'}`, { message: esc(r.message) })
      : t(lang, 'sa.ai_test_ok', { text: esc(r.text.slice(0, 300)) }));
  }
  if (a === 'x') {
    if (parts[3] !== 'y') {
      return screen(ctx, user.user_id, place, t(lang, 'sa.ai_remove_q'), [[btn(t(lang, 'sa.btn_ai_remove'), 'sa:ai:x:y'), btn(t(lang, 'common.cancel'), 'sa:ai')]], 'sa-ai-remove?');
    }
    await kv.set(ctx, 'gemini_key', null);
    await kv.set(ctx, 'gemini_model', null);
    await audit.log(user.user_id, 'system.ai_removed', {});
    return aiScreen(ctx, user, place, t(lang, 'sa.ai_removed'));
  }
  return aiScreen(ctx, user, place);
}

const AI_ERRORS = new Set(['key', 'quota', 'net', 'model', 'format', 'blocked']);

/*
 * The key, sent as a message: its message is deleted at once (the key stays out of the chat), then it is checked
 * and saved. A failed try is remembered (Google's reason, never the key) and shown on the screen.
 */
async function aiKeyInput(ctx, user, message) {
  const lang = user.lang;
  await tryCall(ctx, 'deleteMessage', { chat_id: user.user_id, message_id: message.message_id }, 'sa-ai-key-delete');
  const retry = [[btn(t(lang, 'sa.btn_ai_set'), 'sa:ai:k'), btn(t(lang, 'common.cancel'), 'sa:ai')]];
  const r = await fun.ai.connect(String(message.text || message.caption || ''));
  await state.clear(user.user_id);
  if (r.error) {
    await kv.set(ctx, 'gemini_err', `${r.error}: ${String(r.message || '').slice(0, 200)}`);
    await kv.set(ctx, 'gemini_err_at', nowSec());
    await audit.log(user.user_id, 'system.ai_key_refused', { details: { error: r.error } });
    return send(ctx, user.user_id, t(lang, `sa.ai_err_${AI_ERRORS.has(r.error) ? r.error : 'other'}`, { message: esc(r.message) }), retry, 'sa-ai-bad');
  }
  await kv.set(ctx, 'gemini_key', r.key);
  await kv.set(ctx, 'gemini_model', r.model);
  await kv.set(ctx, 'gemini_at', nowSec());
  await kv.set(ctx, 'gemini_err', null);
  await audit.log(user.user_id, 'system.ai_key', { details: { model: r.model } });
  const model = esc(String(r.model).replace(/^models\//, ''));
  return aiScreen(ctx, user, null, r.warning ? t(lang, 'sa.ai_saved_warn', { model, message: esc(r.warning.message) }) : t(lang, 'sa.ai_saved'));
}

/* ---------- the global switch (owner only; was ui/system.js) ---------- */

export async function status(ctx, lang, place = null, notice = '') {
  const s = await system.status(ctx);
  const now = nowSec();
  const lines = [];
  if (notice) lines.push(notice, '');
  lines.push(t(lang, 'sys.status_title'), '');
  if (s.shutdown) lines.push(t(lang, 'sys.state_off', { ago: dur(lang, now - s.since) }));
  else lines.push(t(lang, s.since ? 'sys.state_on_since' : 'sys.state_on', { ago: dur(lang, now - s.since) }));
  lines.push(t(lang, 'sys.version', { version: s.version, phase: s.phase, data: s.dataVersion }));
  lines.push(t(lang, 'sys.counts', { users: s.users, groups: s.groups, channels: s.channels, registered: s.registered }));
  lines.push(s.broadcast ? t(lang, 'sys.broadcast', { id: s.broadcast.id, status: t(lang, `bc.st_${s.broadcast.status}`) }) : t(lang, 'sys.broadcast_none'));
  lines.push(t(lang, 'sys.errors', { n: s.errors24h }));
  const beat = Number((await kv.all(ctx)).beat_at || 0);
  lines.push(beat ? t(lang, 'sys.beat', { ago: dur(lang, Math.max(0, now - beat)) }) : t(lang, 'sys.beat_none'));
  if (s.lastError) lines.push(t(lang, 'sys.last_error', { ago: dur(lang, now - s.lastError.at), source: esc(s.lastError.source), message: esc(short(s.lastError.message, 160)) }));
  if (s.webhook && s.webhook.managed) lines.push(t(lang, 'sys.webhook_managed'));
  else if (s.webhook) {
    lines.push(t(lang, 'sys.webhook', { pending: s.webhook.pending }));
    if (s.webhook.lastError) lines.push(t(lang, 'sys.webhook_error', { ago: dur(lang, now - s.webhook.lastErrorAt), message: esc(short(s.webhook.lastError, 160)) }));
  } else lines.push(t(lang, 'sys.webhook_unknown'));
  const rows = [[btn(t(lang, 'common.refresh'), 'sy:st')]];
  rows.push([s.shutdown ? btn(t(lang, 'sys.btn_activate'), 'sy:on') : btn(t(lang, 'sys.btn_shutdown'), 'sy:off')]);
  rows.push([btn(t(lang, 'sa.btn_home'), 'sa'), btn(t(lang, 'owner.title_short'), 'op')]);
  return screen(ctx, OWNER_ID, place, lines.join('\n'), rows, 'sys-status');
}

export async function askShutdown(ctx, lang, place = null) {
  const s = await system.status(ctx);
  if (s.shutdown) return status(ctx, lang, place, t(lang, 'sys.already_off'));
  const rows = [[btn(t(lang, 'sys.btn_shutdown_yes'), 'sy:offy'), btn(t(lang, 'common.cancel'), 'sy:st')]];
  return screen(ctx, OWNER_ID, place, t(lang, 'sys.shutdown_q'), rows, 'sys-shutdown?');
}

export async function shutdown(ctx, lang, place = null) {
  const done = await system.shutdown(ctx, OWNER_ID);
  return status(ctx, lang, place, t(lang, done ? 'sys.shutdown_done' : 'sys.already_off'));
}

export async function activate(ctx, lang, place = null) {
  const done = await system.activate(ctx, OWNER_ID);
  return status(ctx, lang, place, t(lang, done ? 'sys.activate_done' : 'sys.already_on'));
}

export async function sysCallback(ctx, lang, parts, place) {
  const action = parts[1];
  if (action === 'off') return askShutdown(ctx, lang, place);
  if (action === 'offy') return shutdown(ctx, lang, place);
  if (action === 'on') return activate(ctx, lang, place);
  return status(ctx, lang, place);
}
