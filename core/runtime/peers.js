// A bot runs as three copies: three Telegram bots (bot.json "instances", each with its own token) with the
// same code, so that when one is cut off its users carry on in another. Each copy finds itself with getMe,
// shows users the other copies ("🛟 Backup bots", /backup), and shares the owner's forced-join settings
// with them through the mother bot's hub channel, where every copy is an admin: a change made in one copy's
// /admin is posted as "#wc1 {json}", and the other copies apply the newest version they see. A copy that has
// no settings yet asks the others ("ask"); every copy repeats its settings at most every few hours, and
// deletes its previous post, so the hub keeps one post per copy. Users, their data and broadcasts stay per
// copy: on the platform every bot has its own database. With HUB_CHAT 0 nothing is shared.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { INSTANCES } from './instances.js';
import { BOT_KEY, HUB_CHAT } from './mother.js';
import * as store from './store.js';
import { call } from './tg.js';

const PREFIX = '#wc1';
const ME_EVERY_SEC = 24 * 3600; // getMe again after a day (a bot's username can change)
const REPEAT_EVERY_SEC = 6 * 3600; // a copy repeats its settings at most this often
const ASK_EVERY_SEC = 3600; // a copy without settings asks the others at most this often
const MAX_CHANNELS = 30;

const on = () => !!HUB_CHAT && BOT_KEY !== 'change_me';
const lower = (s) => String(s || '').toLowerCase();

/** This copy: { username, id, index (0-based in INSTANCES, -1 if it isn't listed), total }. */
export async function whoAmI(ctx) {
  let me = null;
  try {
    me = JSON.parse((await store.kvGet('me')) || 'null');
  } catch {
    me = null;
  }
  if (!me || !me.u || Number(me.at || 0) <= store.nowSec() - ME_EVERY_SEC) {
    try {
      const r = await call(ctx, 'getMe', {}, 'whoami');
      me = { u: r.username || '', id: Number(r.id), at: store.nowSec() };
      await store.kvSet('me', JSON.stringify(me));
    } catch {
      me = me || { u: '', id: 0, at: 0 };
    }
  }
  const index = INSTANCES.findIndex((u) => lower(u) === lower(me.u));
  return { username: me.u, id: me.id, index, total: INSTANCES.length };
}

/** The usernames of the other copies (all of INSTANCES when this copy can't tell which one it is). */
export async function backups(ctx) {
  const me = await whoAmI(ctx);
  return INSTANCES.filter((u) => lower(u) !== lower(me.username));
}

// ---------- shared settings ----------

async function settingsDoc() {
  const [v, join, channels] = await Promise.all([store.kvGet('set_v'), store.kvGet('join'), store.listChannels(MAX_CHANNELS)]);
  return { v: Number(v || 0), join: join === '0' ? '0' : '1', ch: channels.map((c) => [c.username, c.chatId, c.title]) };
}

async function post(ctx, kind, d) {
  const me = await whoAmI(ctx);
  const text = `${PREFIX} ${JSON.stringify({ b: BOT_KEY, k: kind, from: me.username, t: store.nowSec(), d })}`;
  if (text.length > 4000) return false;
  const old = await store.kvGet('wc_msg');
  try {
    const r = await call(ctx, 'sendMessage', { chat_id: HUB_CHAT, text, disable_notification: true, link_preview_options: { is_disabled: true } }, 'peers');
    await store.kvSet('wc_msg', String(r.message_id));
  } catch (err) {
    console.warn(`peers: hub post failed: ${String((err && err.description) || err)}`);
    return false;
  }
  if (old) {
    try {
      await call(ctx, 'deleteMessage', { chat_id: HUB_CHAT, message_id: Number(old) }, 'peers_clean');
    } catch {
      /* already gone, or too old to delete: harmless */
    }
  }
  return true;
}

/** The owner changed the shared settings in this copy: a new version, sent to the other copies. */
export async function changed(ctx) {
  await store.kvSet('set_v', String(Date.now()));
  if (!on() || INSTANCES.length < 2) return;
  await store.kvSet('wc_at', String(store.nowSec())); // just posted: the next repeat waits its turn
  await post(ctx, 'set', await settingsDoc());
}

/** True when this bot has other copies to share settings with. */
export const shared = () => on() && INSTANCES.length > 1;

/**
 * Called after serving an update: repeats this copy's settings now and then, so a copy that was down or
 * new catches up, and asks for them when this copy has none. Never throws.
 */
export async function keepInSync(ctx) {
  try {
    if (!on() || INSTANCES.length < 2) return;
    const v = Number((await store.kvGet('set_v')) || 0);
    if (v) {
      if (await store.kvClaim('wc_at', REPEAT_EVERY_SEC)) await post(ctx, 'set', await settingsDoc());
    } else if (await store.kvClaim('wc_ask_at', ASK_EVERY_SEC)) {
      await post(ctx, 'ask', {});
    }
  } catch (err) {
    console.warn(`peers: sync failed: ${String((err && err.message) || err)}`);
  }
}

/**
 * A channel post: if it is another copy's "#wc1" post in the hub, apply it and return true (stop there).
 * A copy never receives its own posts, so every one of them comes from another copy.
 */
export async function onPeerPost(ctx, p) {
  try {
    if (!on() || !p || !p.chat || Number(p.chat.id) !== Number(HUB_CHAT)) return false;
    const s = String(p.text || '');
    if (!s.startsWith(`${PREFIX} `)) return false;
    let doc = null;
    try {
      doc = JSON.parse(s.slice(PREFIX.length + 1));
    } catch {
      doc = null;
    }
    if (!doc || doc.b !== BOT_KEY) return true; // another bot's copies: not ours
    const d = doc.d && typeof doc.d === 'object' ? doc.d : {};
    if (doc.k === 'ask') {
      if (Number((await store.kvGet('set_v')) || 0) && (await store.kvClaim('wc_answer_at', 60))) await post(ctx, 'set', await settingsDoc());
    } else if (doc.k === 'set') {
      await apply(d);
    }
    return true;
  } catch (err) {
    console.warn(`peers: reading a hub post failed: ${String((err && err.message) || err)}`);
    return true;
  }
}

/** Takes another copy's settings if they are newer than ours: the forced-join switch and channels. */
async function apply(d) {
  const v = Number(d.v || 0);
  if (!v || v <= Number((await store.kvGet('set_v')) || 0)) return false;
  const rows = (Array.isArray(d.ch) ? d.ch : []).slice(0, MAX_CHANNELS)
    .filter((c) => Array.isArray(c) && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(String(c[0] || '')));
  await db.run(sql`DELETE FROM core_channels`);
  for (const [username, chatId, title] of rows) {
    await store.addChannel({ username: String(username), chatId: Number.isSafeInteger(Number(chatId)) ? Number(chatId) : null, title: title ? String(title).slice(0, 128) : null });
  }
  await store.kvSet('join', d.join === '0' ? '0' : '1');
  await store.kvSet('set_v', String(v));
  await store.kvSet('wc_at', String(store.nowSec())); // the copy that sent it has just shared this version
  return true;
}
