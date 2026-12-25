// The owner panel (/admin): statistics, the forced-join channels (list / add / remove, on / off) and
// broadcasts to every user. Only the ids in config.OWNERS reach it (by numeric from.id, never a username),
// and every entry point checks again, so a forged callback or a stale pending input can't act for anyone
// else. Its callback_data all start with "~" (the core's prefix): ~a panel · ~c channels · ~ca add ·
// ~cr:<id> / ~cy:<id> remove (ask / yes) · ~ct forced join on/off · ~b broadcast · ~bs:<id> start ·
// ~bn:<id> next batch · ~bx:<id> stop or cancel · ~x cancel an input. Pending inputs: ~ch (a channel),
// ~bc (the message to broadcast).
import * as config from '../config.js';
import * as mother from './mother.js';
import * as peers from './peers.js';
import * as store from './store.js';
import { isOwner, requiredChannels } from './join.js';
import { dir, t } from './i18n.js';
import { asciiDigits, esc, num } from './text.js';
import { answer, btn, call, describeError, isApiError, retryAfter, send, show } from './tg.js';

export const CORE_VERSION = '1.1.0';

const MAX_CHANNELS = Math.max(1, Number(config.MAX_CHANNELS) || 10);
const BATCH = Math.min(50, Math.max(1, Number(config.BROADCAST_BATCH) || 25)); // well under Telegram's ~30 messages a second

const withNotice = (notice, text) => (notice ? `${notice}\n\n${text}` : text);
const isAdminStatus = (m) => !!m && (m.status === 'administrator' || m.status === 'creator');

async function botId(ctx) {
  if (!ctx.botId) ctx.botId = (await call(ctx, 'getMe', {})).id;
  return ctx.botId;
}

// ---------- the panel ----------

export async function showPanel(ctx, notice) {
  if (!isOwner(ctx.userId)) return null;
  const L = ctx.lang;
  const [stats, channels, joinFlag, cfg] = await Promise.all([store.userStats(), store.countChannels(), store.kvGet('join'), mother.config()]);
  let motherState = t(L, 'mother_off');
  if (mother.HUB_CHAT && mother.BOT_KEY !== 'change_me') motherState = t(L, cfg ? 'mother_ok' : 'mother_wait', { key: esc(mother.BOT_KEY) });
  const text = `${t(L, 'adm_title')}\n\n${t(L, 'adm_stats', {
    users: num(L, stats.users),
    active: num(L, stats.active),
    blocked: num(L, stats.blocked),
    channels: num(L, channels),
    join: t(L, joinFlag === '0' ? 'off' : 'on'),
    mother: motherState,
    core: CORE_VERSION,
  })}${await copiesLines(ctx)}`;
  const kb = [
    [btn(t(L, 'btn_channels'), '~c'), btn(t(L, 'btn_broadcast'), '~b')],
    ...(typeof ctx.panelRows === 'function' ? await ctx.panelRows() : []), // the bot's own (createBot({ panel }))
    [btn(t(L, 'btn_refresh'), '~a'), btn(t(L, 'btn_menu'), '~m')],
  ];
  return show(ctx, 'admin_panel', dir(L, withNotice(notice, text)), kb);
}

/** The panel's lines about the bot's copies (empty for a bot with one copy). */
async function copiesLines(ctx) {
  const L = ctx.lang;
  const me = await peers.whoAmI(ctx);
  const total = Number(me.total) || 0;
  if (total < 2) return '';
  const at = (u) => `@${esc(u)}`;
  const first = me.index >= 0
    ? t(L, 'adm_copy', { n: num(L, me.index + 1), total: num(L, total), me: at(me.username) })
    : t(L, 'adm_copy_unknown', { me: at(me.username || '?') });
  const others = await peers.backups(ctx);
  return `\n\n${first}\n${t(L, 'adm_backups', { list: others.map(at).join(' · ') })}\n${t(L, 'adm_copy_note')}`;
}

// ---------- channels ----------

export async function showChannels(ctx, notice) {
  if (!isOwner(ctx.userId)) return null;
  const L = ctx.lang;
  const [own, joinFlag, all] = await Promise.all([store.listChannels(MAX_CHANNELS + 5), store.kvGet('join'), requiredChannels()]);
  const central = all.filter((c) => c.kind === 'central');
  const lines = own.length
    ? own.map((c, i) => `${num(L, i + 1)}. ${esc(c.title)} (@${esc(c.username)})`).join('\n')
    : t(L, 'ch_none');
  let text = `${t(L, 'ch_title')}\n${t(L, 'ch_state', { state: t(L, joinFlag === '0' ? 'off' : 'on'), max: num(L, MAX_CHANNELS) })}\n\n${lines}`;
  if (central.length) text += `\n\n${t(L, 'ch_central')}\n${central.map((c) => `• ${esc(c.title)}`).join('\n')}`;
  const kb = own.map((c) => [btn(`🗑 ${c.title}`.slice(0, 60), `~cr:${c.id}`)]);
  kb.push([btn(t(L, 'btn_ch_add'), '~ca')]);
  kb.push([btn(t(L, joinFlag === '0' ? 'btn_join_on' : 'btn_join_off'), '~ct')]);
  kb.push([btn(t(L, 'btn_panel'), '~a')]);
  return show(ctx, 'admin_channels', dir(L, withNotice(notice, text)), kb);
}

async function promptAddChannel(ctx) {
  if ((await store.countChannels()) >= MAX_CHANNELS) return showChannels(ctx, t(ctx.lang, 'ch_add_limit', { max: num(ctx.lang, MAX_CHANNELS) }));
  await store.setState(ctx.userId, '~ch');
  return show(ctx, 'admin_channel_prompt', t(ctx.lang, 'ch_add_prompt'), [[btn(t(ctx.lang, 'btn_cancel'), '~x')]]);
}

/**
 * @username, username, t.me/username or https://t.me/s/username -> { username }.
 * Invite links (t.me/+..., t.me/joinchat/...) -> { error: 'private' }; anything else -> { error: 'invalid' }.
 */
export function parseChannelInput(input) {
  let s = asciiDigits(String(input || '')).trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const link = s.match(/^(?:t\.me|telegram\.me|telegram\.dog)\/(.*)$/i);
  if (link) {
    let path = link[1].split(/[?#]/)[0];
    if (/^(\+|joinchat\/)/i.test(path)) return { error: 'private' };
    if (/^s\//i.test(path)) path = path.slice(2);
    s = path.split('/')[0];
  } else if (s.startsWith('@')) {
    s = s.slice(1);
  }
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s) ? { username: s } : { error: 'invalid' };
}

/** The owner sent a channel while the panel waits for one: check it with Telegram, then save it. */
async function addChannelInput(ctx, text) {
  const L = ctx.lang;
  const retry = [[btn(t(L, 'btn_cancel'), '~x')]];
  const parsed = parseChannelInput(text);
  if (parsed.error) return send(ctx, 'admin_channel_invalid', t(L, parsed.error === 'private' ? 'ch_add_private' : 'ch_add_invalid'), retry);
  const { username } = parsed;
  if ((await store.countChannels()) >= MAX_CHANNELS) {
    await store.clearState(ctx.userId);
    return send(ctx, 'admin_channel_limit', t(L, 'ch_add_limit', { max: num(L, MAX_CHANNELS) }), [[btn(t(L, 'btn_panel'), '~c')]]);
  }
  if (await store.findChannel(username)) {
    await store.clearState(ctx.userId);
    return send(ctx, 'admin_channel_exists', t(L, 'ch_add_exists', { u: esc(username) }), [[btn(t(L, 'btn_channels'), '~c')]]);
  }
  let chat;
  try {
    chat = await call(ctx, 'getChat', { chat_id: `@${username}` });
  } catch {
    return send(ctx, 'admin_channel_not_found', t(L, 'ch_add_not_found', { u: esc(username) }), retry);
  }
  if (chat.type !== 'channel' && chat.type !== 'supergroup') {
    return send(ctx, 'admin_channel_not_channel', t(L, 'ch_add_not_channel', { u: esc(username) }), retry);
  }
  const title = chat.title || username;
  let member = null;
  try {
    member = await call(ctx, 'getChatMember', { chat_id: chat.id, user_id: await botId(ctx) });
  } catch {
    member = null;
  }
  if (!isAdminStatus(member)) return send(ctx, 'admin_channel_not_admin', t(L, 'ch_add_not_admin', { title: esc(title) }), retry);
  const saved = await store.addChannel({ username: chat.username || username, chatId: chat.id, title });
  await store.clearState(ctx.userId);
  ctx.messageId = null; // the list goes out as a new message under the owner's input
  if (!saved) return showChannels(ctx, t(L, 'ch_add_exists', { u: esc(username) }));
  await peers.changed(ctx);
  return showChannels(ctx, sharedNotice(ctx, t(L, 'ch_added', { title: esc(title) })));
}

async function confirmRemoveChannel(ctx, id) {
  const ch = await store.getChannel(id);
  if (!ch) {
    await answer(ctx, t(ctx.lang, 'ch_gone'), true);
    return showChannels(ctx);
  }
  return show(ctx, 'admin_channel_remove', t(ctx.lang, 'ch_remove_ask', { title: esc(ch.title), u: esc(ch.username) }), [
    [btn(t(ctx.lang, 'btn_ch_remove_yes'), `~cy:${ch.id}`), btn(t(ctx.lang, 'btn_cancel'), '~c')],
  ]);
}

async function removeChannel(ctx, id) {
  const removed = await store.removeChannel(id);
  if (!removed) {
    await answer(ctx, t(ctx.lang, 'ch_gone'), true);
    return showChannels(ctx);
  }
  await peers.changed(ctx);
  return showChannels(ctx, sharedNotice(ctx, t(ctx.lang, 'ch_removed')));
}

async function toggleJoin(ctx) {
  const off = (await store.kvGet('join')) === '0';
  await store.kvSet('join', off ? '1' : '0');
  await peers.changed(ctx);
  await answer(ctx, t(ctx.lang, off ? 'join_turned_on' : 'join_turned_off'));
  return showChannels(ctx, peers.shared() ? t(ctx.lang, 'ch_shared') : null);
}

/** A settings notice, plus "the other copies get it too" when the bot has copies to share with. */
function sharedNotice(ctx, notice) {
  return peers.shared() ? `${notice}\n${t(ctx.lang, 'ch_shared')}` : notice;
}

// ---------- broadcasts ----------
// The platform has no scheduler, so a broadcast goes out in batches: every press of "next batch" copies
// the message to the next BATCH users (in user-id order) and saves where it stopped.

function broadcastScreen(ctx, bc, notice) {
  const L = ctx.lang;
  const handled = bc.sent + bc.failed;
  const pct = bc.total ? Math.min(100, Math.round((handled * 100) / bc.total)) : (bc.status === 'done' ? 100 : 0);
  const filled = Math.round(pct / 10);
  const text = `${t(L, 'bc_title')}\n\n${t(L, 'bc_status', {
    status: t(L, `bc_${bc.status}`),
    sent: num(L, bc.sent),
    failed: num(L, bc.failed),
    total: num(L, bc.total),
    bar: `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}`,
    pct: num(L, pct),
  })}\n\n${t(L, 'bc_failed_note')}`;
  let kb;
  if (bc.status === 'running') {
    kb = [[btn(t(L, 'btn_bc_next', { n: num(L, BATCH) }), `~bn:${bc.id}`)], [btn(t(L, 'btn_bc_stop'), `~bx:${bc.id}`), btn(t(L, 'btn_panel'), '~a')]];
  } else if (bc.status === 'draft') {
    kb = [[btn(t(L, 'btn_bc_start'), `~bs:${bc.id}`), btn(t(L, 'btn_cancel'), `~bx:${bc.id}`)]];
  } else {
    kb = [[btn(t(L, 'btn_bc_new'), '~b'), btn(t(L, 'btn_panel'), '~a')]];
  }
  return show(ctx, 'admin_broadcast', dir(L, withNotice(notice, text)), kb);
}

/** "📣 Broadcast": the running broadcast if there is one, else ask for the message. */
async function openBroadcast(ctx) {
  const bc = await store.latestBroadcast();
  if (bc && bc.status === 'running') return broadcastScreen(ctx, bc, t(ctx.lang, 'bc_running_now'));
  await store.setState(ctx.userId, '~bc');
  const note = (await peers.backups(ctx)).length ? `\n\n${t(ctx.lang, 'bc_copies_note')}` : '';
  return show(ctx, 'admin_broadcast_prompt', `${t(ctx.lang, 'bc_title')}\n\n${t(ctx.lang, 'bc_prompt')}${note}`, [[btn(t(ctx.lang, 'btn_cancel'), '~x')]]);
}

/** The owner sent the message to broadcast: keep it as a draft and ask for confirmation. */
async function broadcastInput(ctx, message) {
  const L = ctx.lang;
  if (message.media_group_id) return send(ctx, 'admin_broadcast_album', t(L, 'bc_album'), [[btn(t(L, 'btn_cancel'), '~x')]]);
  await store.clearState(ctx.userId);
  const stats = await store.userStats();
  let owners = 0;
  for (const o of config.OWNERS || []) if (await store.isReachable(o)) owners += 1;
  const total = Math.max(0, stats.reachable - owners);
  if (!total) return send(ctx, 'admin_broadcast_empty', t(L, 'bc_no_users'), [[btn(t(L, 'btn_panel'), '~a')]]);
  const id = await store.createBroadcast(message.chat.id, message.message_id, total);
  return send(ctx, 'admin_broadcast_confirm', t(L, 'bc_confirm', { total: num(L, total), n: num(L, BATCH) }), [
    [btn(t(L, 'btn_bc_start'), `~bs:${id}`), btn(t(L, 'btn_cancel'), `~bx:${id}`)],
  ]);
}

async function broadcastGone(ctx) {
  await answer(ctx, t(ctx.lang, 'bc_gone'), true);
  return showPanel(ctx);
}

async function beginBroadcast(ctx, id) {
  const bc = await store.getBroadcast(id);
  if (!bc) return broadcastGone(ctx);
  if (bc.status === 'draft') await store.startBroadcast(id);
  return sendBatch(ctx, id);
}

/**
 * Sends the next batch. Users who blocked the bot count as failed (and are marked, so later broadcasts
 * skip them); a 429 or a network error stops the batch at that user, so the next press resumes there and
 * nobody gets the message twice.
 */
async function sendBatch(ctx, id) {
  const L = ctx.lang;
  let bc = await store.getBroadcast(id);
  if (!bc) return broadcastGone(ctx);
  if (bc.status !== 'running') {
    await answer(ctx, t(L, 'bc_not_running'));
    return broadcastScreen(ctx, bc);
  }
  if (!(await store.lockBroadcast(id))) {
    await answer(ctx, t(L, 'bc_busy'), true);
    return null;
  }
  bc = await store.getBroadcast(id); // read again under the lock
  const users = await store.usersAfter(bc.lastUser, BATCH + 1);
  const batch = users.slice(0, BATCH);
  let { lastUser, sent, failed } = bc;
  let interrupted = false;
  let wait = 0;
  for (const uid of batch) {
    if (!isOwner(uid)) {
      try {
        await call(ctx, 'copyMessage', { chat_id: uid, from_chat_id: bc.fromChat, message_id: bc.messageId });
        sent += 1;
      } catch (err) {
        wait = retryAfter(err);
        if (wait || !isApiError(err)) {
          if (!wait) console.warn(`broadcast to ${uid} failed: ${describeError(err)}`);
          interrupted = true;
          break;
        }
        failed += 1; // blocked, deactivated, chat not found: this user can't get it
        if (err.code === 403) {
          await store.markBlocked(uid, true);
          await mother.reportBlocked(uid);
        }
      }
    }
    lastUser = uid;
  }
  const done = !interrupted && users.length <= BATCH;
  await store.saveBroadcastProgress(id, { lastUser, sent, failed, done });
  if (wait) await answer(ctx, t(L, 'bc_rate', { n: num(L, wait) }), true);
  else if (interrupted) await answer(ctx, t(L, 'bc_partial'), true);
  else await answer(ctx, done ? t(L, 'bc_all_done') : t(L, 'bc_batch_done', { n: num(L, sent + failed - bc.sent - bc.failed) }));
  return broadcastScreen(ctx, await store.getBroadcast(id));
}

async function stopBroadcast(ctx, id) {
  const bc = await store.getBroadcast(id);
  if (!bc) return broadcastGone(ctx);
  const stopped = await store.stopBroadcast(id);
  if (stopped && bc.status === 'draft') {
    await answer(ctx, t(ctx.lang, 'cancelled'));
    return showPanel(ctx, t(ctx.lang, 'bc_cancelled'));
  }
  await answer(ctx, stopped ? t(ctx.lang, 'bc_stopped_now') : t(ctx.lang, 'bc_not_running'));
  return broadcastScreen(ctx, await store.getBroadcast(id));
}

// ---------- entry points (app.js calls these for owners only, and they check again) ----------

const int = (s) => (/^\d{1,15}$/.test(s || '') ? Number(s) : 0);

/** A "~…" owner callback. Returns true if it was one of the panel's. */
export async function onCallback(ctx, data) {
  const [code, arg] = data.split(':');
  const known = ['~a', '~c', '~ca', '~cr', '~cy', '~ct', '~b', '~bs', '~bn', '~bx', '~x'];
  if (!known.includes(code)) return false;
  if (!isOwner(ctx.userId)) {
    await answer(ctx, t(ctx.lang, 'not_owner'), true);
    return true;
  }
  switch (code) {
    case '~a':
      await showPanel(ctx);
      break;
    case '~x':
      await store.clearState(ctx.userId);
      await answer(ctx, t(ctx.lang, 'cancelled'));
      await showPanel(ctx);
      break;
    case '~c':
      await store.clearState(ctx.userId);
      await showChannels(ctx);
      break;
    case '~ca':
      await promptAddChannel(ctx);
      break;
    case '~cr':
      await confirmRemoveChannel(ctx, int(arg));
      break;
    case '~cy':
      await removeChannel(ctx, int(arg));
      break;
    case '~ct':
      await toggleJoin(ctx);
      break;
    case '~b':
      await openBroadcast(ctx);
      break;
    case '~bs':
      await beginBroadcast(ctx, int(arg));
      break;
    case '~bn':
      await sendBatch(ctx, int(arg));
      break;
    case '~bx':
      await stopBroadcast(ctx, int(arg));
      break;
    default:
      return false;
  }
  return true;
}

/** A message while the panel waits for an input (state ~ch or ~bc). Returns true if it was handled. */
export async function onInput(ctx, state, message) {
  if (!isOwner(ctx.userId)) return false;
  if (state.name === '~ch') {
    if (typeof message.text !== 'string') {
      await send(ctx, 'admin_channel_invalid', t(ctx.lang, 'ch_add_invalid'), [[btn(t(ctx.lang, 'btn_cancel'), '~x')]]);
      return true;
    }
    await addChannelInput(ctx, message.text);
    return true;
  }
  if (state.name === '~bc') {
    await broadcastInput(ctx, message);
    return true;
  }
  return false;
}
