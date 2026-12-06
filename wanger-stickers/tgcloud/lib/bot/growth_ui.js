// Phase 7 — growth: inline mode, the text → sticker offer, downloads (a sticker as a file, a pack as
// ZIPs), challenges (users + owner) and group packs. callback_data namespaces: ch:* (challenge),
// a:chl* (owner), st:file, pk:zip. Group chats: only commands reach the bot (privacy mode).
import { btn, markup, urlBtn } from '../core/codec.js';
import { esc } from '../core/html.js';
import { UserError, PermissionError, parseIntInRange, truncate } from '../core/util.js';
import { toBase64 } from '../core/bytes.js';
import { makeZip } from '../core/zip.js';
import { packUrl, maxStickers } from '../core/packs.js';
import { users } from '../db/users.js';
import { packs as pdb } from '../db/packs.js';
import { system } from '../db/system.js';
import { inline as idb, groups as gdb, challenges as cdb } from '../db/growth.js';
import { stickerInput, isRegularSticker } from '../packs/service.js';
import { mediaSource } from './packs_ui.js';
import { dateText } from '../i18n/index.js';
import { OWNER_ID, APP_URL, BOT_USERNAME } from '../config.js';

const u = (app) => app.user;
const show = (app, cq, view, name) => app.tg.show(u(app).tg_id, cq && cq.message && !cq.message.sticker ? cq.message.message_id : null, view, name);
const assertOwner = (app) => {
  if (app.user.tg_id !== OWNER_ID) throw new PermissionError('admin');
};
/** URL-safe base64 of UTF-8 text (a Studio URL parameter). */
export const b64url = (s) => toBase64(new TextEncoder().encode(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const botLink = (payload) => `https://t.me/${BOT_USERNAME}?start=${payload}`;
const DOWNLOAD_PARALLEL = 6;
const ZIP_PART = 60;
const EXT = { static: ['webp', 'image/webp'], video: ['webm', 'video/webm'], animated: ['tgs', 'application/x-tgsticker'] };
const FILE_EXTRA = { disable_content_type_detection: true };

/* ------------------------------------------------------------------ inline mode */

/**
 * `@Wanger_Motionbot <emoji or word>` in any chat: the user's own stickers first, then gallery
 * stickers. No gate (it only shows stickers and brings people to the bot); banned users get nothing.
 */
export async function onInline(app, iq) {
  if (!iq || !iq.from || iq.from.is_bot) return 'ignored';
  const row = await app.account.ensureAccount(iq.from);
  await app.setUser(row);
  if (row.is_new) app.stats.count('funnel.new');
  // proof that inline mode is on in BotFather: from now on the menu shows the inline button
  if (!app.settings.get('boot.inline_seen')) await app.settings.set(0, 'boot.inline_seen', 1);
  const off = !app.flag('inline') || (row.banned && row.tg_id !== OWNER_ID);
  const q = String(iq.query || '').trim().toLowerCase().slice(0, 64);
  const rows = off ? [] : await idb.search(row.tg_id, q, 50);
  const results = rows.filter((r) => ['static', 'video', 'animated'].includes(r.format)).map((r) => ({ type: 'sticker', id: `s${r.id}`, sticker_file_id: r.file_id }));
  await app.tg.call('answerInlineQuery', {
    inline_query_id: iq.id,
    results,
    cache_time: 30,
    is_personal: true,
    button: { text: app.tp(results.length ? 'inl.btn_make' : 'inl.btn_empty'), start_parameter: 'inline' },
  }, 'inline');
  app.stats.count('inline.query');
  return `inline:${results.length}`;
}

/* ------------------------------------------------------------------ text → sticker */

/** A plain message in the private chat: offer to turn it into a text sticker (Studio text mode, prefilled). */
export async function textOffer(app, text) {
  const t = String(text || '').trim();
  if (!t || [...t].length > 120 || !app.flag('text_sticker') || !app.flag('studio') || !app.flag('video')) return false;
  const url = `${APP_URL}?mode=text&t=${b64url(t)}`;
  await app.tg.send(u(app).tg_id, {
    text: app.t('txt.offer', { text: truncate(t, 60) }),
    keyboard: markup([[{ text: app.tp('txt.btn'), web_app: { url } }], [btn(app.tp('common.menu'), 'm', 'home')]]),
  }, 'text_offer');
  app.stats.count('text.offer');
  return true;
}

/* ------------------------------------------------------------------ downloads */

async function downloadAll(app, items) {
  const out = new Array(items.length);
  for (let i = 0; i < items.length; i += DOWNLOAD_PARALLEL) {
    const got = await Promise.all(items.slice(i, i + DOWNLOAD_PARALLEL).map((it) => app.tg.fileContent(it.file_id)));
    got.forEach((b, j) => (out[i + j] = b));
  }
  return out;
}

/** The sticker the user just sent, as a file (WebP / WebM / TGS). */
async function stickerFile(app) {
  if (!app.flag('downloads')) throw new UserError('common.feature_off');
  const st = await app.state.get(u(app).tg_id);
  if (!st || st.step !== 'st_pick' || !st.payload.si) throw new UserError('common.expired_step');
  const si = st.payload.si;
  const [ext, type] = EXT[si.format] || EXT.static;
  const bytes = await app.tg.fileContent(si.file_id);
  await app.tg.sendDocument(u(app).tg_id, bytes, `sticker.${ext}`, { type, caption: app.t('dl.sticker_caption'), extra: FILE_EXTRA }, 'download_sticker');
  app.stats.count('download.sticker');
  return { toast: app.tp('dl.sent') };
}

/** A Telegram pack's files in ZIPs of 60 (01.webp …, with a list of emojis). */
async function packZip(app, packId) {
  if (!app.flag('downloads')) throw new UserError('common.feature_off');
  const pack = await pdb.get(packId);
  if (!pack || pack.tg_id !== u(app).tg_id || pack.platform !== 'telegram') throw new UserError('pk.err.gone');
  const items = await pdb.items(pack.id);
  if (!items.length) throw new UserError('pk.err.gone');
  const parts = Math.ceil(items.length / ZIP_PART);
  for (let p = 0; p < parts; p++) {
    const slice = items.slice(p * ZIP_PART, (p + 1) * ZIP_PART);
    const files = await downloadAll(app, slice);
    const enc = new TextEncoder();
    const names = slice.map((it, i) => `${String(p * ZIP_PART + i + 1).padStart(3, '0')}.${(EXT[it.format] || EXT.static)[0]}`);
    const list = slice.map((it, i) => `${names[i]}\t${(() => { try { return JSON.parse(it.emojis || '[]').join(''); } catch { return ''; } })()}`).join('\n');
    const zip = makeZip([...files.map((data, i) => ({ name: names[i], data })), { name: 'emojis.txt', data: enc.encode(`${pack.title}\n${packUrl(pack)}\n\n${list}\n`) }], app.clock.now());
    const name = `${pack.tg_name}${parts > 1 ? `_part${p + 1}` : ''}.zip`;
    await app.tg.sendDocument(u(app).tg_id, zip, name, { type: 'application/zip', caption: app.t('dl.zip_caption', { title: pack.title, n: slice.length, part: p + 1, parts }), extra: FILE_EXTRA }, 'download_zip');
  }
  app.stats.count('download.pack');
  return { toast: app.tp('dl.sent') };
}

/* ------------------------------------------------------------------ challenges (users) */

const isOpen = (c, now) => c && c.status === 'open' && c.ends_at > now;

export async function challengeView(app) {
  const now = app.clock.now();
  const c = await cdb.open();
  if (!c || !app.flag('challenge')) return { text: app.t('ch.none'), keyboard: markup([[btn(app.tp('common.menu'), 'm', 'home')]]) };
  if (c.ends_at <= now && (await system.claimAlert(`chl_end:${c.id}`, now, 86400))) {
    await app.tg.send(OWNER_ID, { text: app.t('ch.owner_ended', { title: c.title }), keyboard: markup([[btn(app.tp('adm.challenges'), 'a', 'chl')]]) }, 'challenge_ended');
  }
  const top = await cdb.top(c.id, 5);
  const mine = await cdb.entryOf(c.id, u(app).tg_id);
  const lines = top.map((e, i) => `${i + 1}. <a href="${esc(packUrl({ kind: 'mixed', tg_name: e.tg_name }))}">${esc(e.title)}</a> — ❤️ ${e.likes}`).join('\n') || app.t('ch.no_entries');
  const text = app.t(isOpen(c, now) ? 'ch.view' : 'ch.view_ended', {
    title: c.title, ends: dateText(c.ends_at, app.lang), prize: c.prize_days, n: await cdb.count(c.id), top: { __html: lines },
    mine: mine ? app.tp('ch.mine_yes') : app.tp('ch.mine_no'),
  });
  const rows = [];
  if (isOpen(c, now)) rows.push([btn(app.tp(mine ? 'ch.btn_change' : 'ch.btn_join'), 'ch', 'pick')]);
  if (app.flag('gallery')) rows.push([btn(app.tp('menu.gallery'), 'g', 'list', 'top', 0)]);
  rows.push([btn(app.tp('common.menu'), 'm', 'home')]);
  return { text, keyboard: markup(rows) };
}

async function pickView(app) {
  const c = await cdb.open();
  if (!isOpen(c, app.clock.now())) throw new UserError('ch.err.closed');
  const mine = (await pdb.listByUser(u(app).tg_id, 0, 50)).filter((p) => p.gallery_at && !p.gallery_hidden);
  if (!mine.length) return { text: app.t('ch.pick_none'), keyboard: markup([[btn(app.tp('menu.packs'), 'm', 'packs', 0)], [btn(app.tp('common.back'), 'ch', 'view')]]) };
  return { text: app.t('ch.pick'), keyboard: markup([...mine.slice(0, 10).map((p) => [btn(`🏆 ${truncate(p.title, 40)}`, 'ch', 'join', p.id)]), [btn(app.tp('common.back'), 'ch', 'view')]]) };
}

async function join(app, packId) {
  const now = app.clock.now();
  const c = await cdb.open();
  if (!isOpen(c, now)) throw new UserError('ch.err.closed');
  const pack = await pdb.get(packId);
  if (!pack || pack.tg_id !== u(app).tg_id || !pack.gallery_at || pack.gallery_hidden) throw new UserError('ch.err.not_gallery');
  await cdb.enter(c.id, pack.id, u(app).tg_id, now);
  app.stats.count('challenge.entry');
}

/* ------------------------------------------------------------------ challenges (owner) */

async function ownerView(app) {
  const now = app.clock.now();
  const c = await cdb.open();
  const rows = [];
  let text;
  if (c) {
    const top = await cdb.top(c.id, 3);
    text = app.t('adm.chl_open', {
      title: c.title, ends: dateText(c.ends_at, app.lang), n: await cdb.count(c.id), prize: c.prize_days,
      top: { __html: top.map((e, i) => `${i + 1}. ${esc(e.title)} — ❤️ ${e.likes}`).join('\n') || '—' },
      state: app.tp(c.ends_at > now ? 'adm.chl_running' : 'adm.chl_ended'),
    });
    rows.push([btn(app.tp('adm.btn_chl_post'), 'a', 'chlpost', c.id)]);
    rows.push([btn(app.tp('adm.btn_chl_end'), 'a', 'chlend', c.id)]);
  } else {
    const past = await cdb.recent(3);
    text = app.t('adm.chl_none', { past: { __html: past.map((p) => `• ${esc(p.title)} (${dateText(p.created_at, app.lang, false)})`).join('\n') || '—' } });
    rows.push([btn(app.tp('adm.btn_chl_new'), 'a', 'chlnew')]);
    const last = past.find((p) => p.status === 'closed');
    if (last) rows.push([btn(app.tp('adm.btn_chl_results'), 'a', 'chlres', last.id)]);
  }
  rows.push([btn(app.tp('common.back'), 'a', 'set')]);
  return { text, keyboard: markup(rows) };
}

/** Ends the challenge: the top three by likes get Pro days and a message; posting the result is a separate press. */
async function endChallenge(app, id) {
  const now = app.clock.now();
  const c = await cdb.get(id);
  if (!c || c.status !== 'open') throw new UserError('common.expired');
  const top = (await cdb.top(c.id, 3)).filter((e) => e.likes > 0);
  const winners = top.map((e) => ({ pack_id: e.pack_id, tg_id: e.tg_id, likes: e.likes, title: e.title, name: e.tg_name }));
  if (!(await cdb.close(c.id, winners, now))) throw new UserError('common.expired');
  await app.settings.set(app.user.tg_id, 'challenge.open_id', 0);
  for (const [i, w] of winners.entries()) {
    const target = await users.get(w.tg_id);
    if (!target) continue;
    const from = Math.max(now, target.plan === 'pro' ? target.plan_until : 0);
    await users.setPlan(w.tg_id, 'pro', from + c.prize_days * 86400);
    await app.audit(app.user.tg_id, 'challenge.prize', w.tg_id, `${c.id}:${i + 1}`);
    try {
      await app.tg.send(w.tg_id, { text: app.t('ch.won', { place: i + 1, title: c.title, days: c.prize_days }) }, 'challenge_won');
    } catch {
      // a winner who blocked the bot still gets the Pro days
    }
  }
  return winners;
}

/** The channel post for a challenge (announcement or results). The owner presses it; it is not retried. */
async function postToChannel(app, c, kind) {
  const ch = app.settings.get('publish.chat');
  if (!ch || !ch.chat_id) throw new UserError('adm.err.no_publish_channel');
  const winners = kind === 'results' ? JSON.parse(c.winners || '[]') : [];
  const text = kind === 'results'
    ? app.t('ch.post_results', { title: c.title, list: { __html: winners.map((w, i) => `${['🥇', '🥈', '🥉'][i]} <a href="https://t.me/addstickers/${esc(w.name)}">${esc(w.title)}</a> — ❤️ ${w.likes}`).join('\n') || '—' } })
    : app.t('ch.post_open', { title: c.title, ends: dateText(c.ends_at, 'fa'), prize: c.prize_days });
  await app.tg.send(ch.chat_id, { text, keyboard: markup([[urlBtn(app.tp('ch.post_btn'), botLink('ch'))]]) }, `challenge_${kind}`);
  await app.audit(app.user.tg_id, `challenge.post_${kind}`, c.id);
}

/** Owner text step: "title\ndays". */
export async function onGrowthStep(app, step, payload, message) {
  if (step !== 'a_chl') return null;
  assertOwner(app);
  const [title, daysText] = String(message.text || '').split('\n').map((s) => s.trim());
  const days = parseIntInRange(daysText || '7', 1, 60);
  if (!title || title.length > 80 || days === null) throw new UserError('adm.err.chl_input');
  if (await cdb.open()) throw new UserError('adm.err.chl_open');
  const c = await cdb.create(title, days, Number(app.settings.get('challenge.prize_days')) || 7, app.clock.now());
  await app.settings.set(app.user.tg_id, 'challenge.open_id', c.id);
  await app.state.clear(app.user.tg_id);
  await app.tg.send(app.user.tg_id, await ownerView(app), 'admin_challenge');
  return step;
}

/* ------------------------------------------------------------------ group packs */

const MEMBER = new Set(['creator', 'administrator', 'member', 'restricted']);
async function isMember(app, chatId, userId) {
  try {
    const m = await app.tg.getChatMember(chatId, userId);
    return MEMBER.has(m.status) && (m.status !== 'restricted' || m.is_member !== false);
  } catch {
    return false;
  }
}

const reply = (app, message, view, name) => app.tg.call('sendMessage', {
  chat_id: message.chat.id, text: view.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
  reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
  ...(view.keyboard ? { reply_markup: view.keyboard } : {}),
}, name);

/**
 * Commands in a group: /grouppack (reply to a sticker; admins) makes the group's pack, /add (reply
 * to a sticker or photo) adds to it, /pack shows it. Members must have started the bot and passed
 * the forced join — the group pack brings them to the bot.
 */
export async function onGroupMessage(app, message, cmd) {
  if (!cmd || !['grouppack', 'add', 'pack'].includes(cmd.name) || !app.flag('groups')) return 'ignored';
  const row = await app.account.ensureAccount(message.from);
  await app.setUser(row);
  if (row.banned && row.tg_id !== OWNER_ID) return 'banned';
  const chat = message.chat;
  const gp = await gdb.get(chat.id);
  const target = message.reply_to_message || null;
  const startBtn = markup([[urlBtn(app.tp('grp.btn_start'), botLink('grp'))]]);

  if (cmd.name === 'pack' || (cmd.name === 'grouppack' && gp)) {
    if (!gp) return reply(app, message, { text: app.t('grp.none') }, 'group_none').then(() => 'group_none');
    const pack = await pdb.get(gp.pack_id);
    if (!pack) return 'group_gone';
    await reply(app, message, { text: app.t('grp.info', { title: pack.title, n: pack.sticker_count }), keyboard: markup([[urlBtn(app.tp('grp.btn_add_pack'), packUrl(pack))]]) }, 'group_info');
    return 'group_info';
  }
  // the person must have opened the bot (Telegram refuses unknown users) and passed the gate
  if (!row.lang) {
    await reply(app, message, { text: app.t('grp.start_first'), keyboard: startBtn }, 'group_start_first');
    return 'group_start_first';
  }
  const verdict = await app.gate.check(row);
  if (!verdict.passed) {
    await reply(app, message, { text: app.t('grp.join_first'), keyboard: startBtn }, 'group_join_first');
    return 'group_gated';
  }

  if (cmd.name === 'grouppack') {
    const m = await app.tg.getChatMember(chat.id, row.tg_id).catch(() => null);
    if (!m || !['creator', 'administrator'].includes(m.status)) {
      await reply(app, message, { text: app.t('grp.admins_only') }, 'group_admins_only');
      return 'group_admins_only';
    }
    if (!target || !target.sticker || !isRegularSticker(target.sticker)) {
      await reply(app, message, { text: app.t('grp.usage_create') }, 'group_usage');
      return 'group_usage';
    }
    const title = truncate(cmd.args || `${chat.title || 'Group'} · Wanger`, 64);
    const pack = await app.packs.create(row, title, stickerInput(target.sticker), 'made');
    if (!(await gdb.create(chat.id, pack.id, row.tg_id, title, app.clock.now()))) return 'group_race';
    await reply(app, message, { text: app.t('grp.created', { title: pack.title }), keyboard: markup([[urlBtn(app.tp('grp.btn_add_pack'), packUrl(pack))]]) }, 'group_created');
    app.stats.count('group.created');
    return 'group_created';
  }

  // /add
  if (!gp) {
    await reply(app, message, { text: app.t('grp.none') }, 'group_none');
    return 'group_none';
  }
  const pack = await pdb.get(gp.pack_id);
  const owner = await users.get(gp.created_by);
  if (!pack || !owner) {
    await gdb.remove(chat.id);
    await reply(app, message, { text: app.t('grp.none') }, 'group_none');
    return 'group_gone';
  }
  if (target && target.sticker) {
    if (!isRegularSticker(target.sticker)) throw new UserError('st.not_regular');
    if (pack.sticker_count >= maxStickers(pack)) throw new UserError('err.set_full');
    await app.packs.add(owner, pack, stickerInput(target.sticker), 'copy');
    await gdb.bump(chat.id);
    app.stats.count('group.add');
    await reply(app, message, { text: app.t('grp.added', { title: pack.title, n: pack.sticker_count }) }, 'group_added');
    return 'group_added';
  }
  const src = target ? mediaSource(target) : null;
  if (!src || !app.flag('studio')) {
    await reply(app, message, { text: app.t('grp.usage_add') }, 'group_usage');
    return 'group_usage';
  }
  // a photo / video: the person finishes it in the Studio (private chat), aimed at this group's pack
  const job = await app.transfer.createJob(row, src);
  await reply(app, message, { text: app.t('grp.make'), keyboard: markup([[urlBtn(app.tp('grp.btn_make'), botLink(`gj_${job.id}_${pack.id}`))]]) }, 'group_make');
  return 'group_make';
}

/** /start gj_<job>_<pack>: the Studio button for a group-pack sticker (private chat). */
export async function onGroupJob(app, jobId, packId) {
  const job = await app.transfer.job(u(app), jobId);
  const gp = await gdb.byPack(packId);
  const pack = gp ? await pdb.get(gp.pack_id) : null;
  if (!pack) throw new UserError('grp.err.gone');
  const url = `${APP_URL}?job=${job.id}&gpack=${pack.id}&gt=${b64url(pack.title)}`;
  await app.tg.send(u(app).tg_id, { text: app.t('grp.open_studio', { title: pack.title }), keyboard: markup([[{ text: app.tp('grp.btn_studio'), web_app: { url } }]]) }, 'group_job');
  return 'group_job';
}

/** The bot was added to a group: one short introduction. */
export async function onAddedToGroup(app, chat) {
  if (!app.flag('groups')) return false;
  await app.tg.send(chat.id, { text: app.t('grp.hello') }, 'group_hello');
  return true;
}

/* ------------------------------------------------------------------ routes */

export const routes = {
  'st:file': { args: [], run: async (app) => stickerFile(app) },
  'pk:zip': { args: ['uint'], run: async (app, [id]) => packZip(app, id) },
  'ch:view': { args: [], run: async (app, _a, cq) => show(app, cq, await challengeView(app), 'challenge') },
  'ch:pick': { args: [], run: async (app, _a, cq) => show(app, cq, await pickView(app), 'challenge_pick') },
  'ch:join': {
    args: ['uint'],
    run: async (app, [id], cq) => {
      await join(app, id);
      await show(app, cq, await challengeView(app), 'challenge');
      return { toast: app.tp('ch.joined') };
    },
  },
  'a:chl': { args: [], perm: 'admin', run: async (app, _a, cq) => { assertOwner(app); await show(app, cq, await ownerView(app), 'admin_challenge'); } },
  'a:chlnew': {
    args: [], perm: 'admin',
    run: async (app) => {
      assertOwner(app);
      if (await cdb.open()) throw new UserError('adm.err.chl_open');
      await app.state.set(app.user.tg_id, 'a_chl', {});
      await app.tg.send(app.user.tg_id, { text: app.t('adm.ask_chl') }, 'ask_challenge');
    },
  },
  'a:chlend': {
    args: ['uint'], perm: 'admin',
    run: async (app, [id], cq) => {
      assertOwner(app);
      const winners = await endChallenge(app, id);
      await show(app, cq, { text: app.t('adm.chl_closed', { n: winners.length }), keyboard: markup([[btn(app.tp('adm.btn_chl_results'), 'a', 'chlres', id)], [btn(app.tp('common.back'), 'a', 'chl')]]) }, 'admin_challenge');
    },
  },
  'a:chlpost': {
    args: ['uint'], perm: 'admin',
    run: async (app, [id]) => {
      assertOwner(app);
      const c = await cdb.get(id);
      if (!c || c.status !== 'open') throw new UserError('common.expired');
      await postToChannel(app, c, 'open');
      return { toast: app.tp('adm.chl_posted') };
    },
  },
  'a:chlres': {
    args: ['uint'], perm: 'admin',
    run: async (app, [id]) => {
      assertOwner(app);
      const c = await cdb.get(id);
      if (!c || c.status !== 'closed') throw new UserError('common.expired');
      await postToChannel(app, c, 'results');
      return { toast: app.tp('adm.chl_posted') };
    },
  },
};
