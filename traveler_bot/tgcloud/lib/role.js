// Which of the bot's three copies has the travelers: exactly one, the main copy; the others are on standby.
// By default it is copy 1 of bot.json. /desk can make another copy the main one: a higher number ("epoch") in
// a pinned "#wt1" post of the mother bot's hub, which every copy reads before it moves anything (a read is
// trusted for ROLE_TTL_SEC; a new main copy waits ROLE_WAIT_SEC, longer than that). A copy that can't read
// the register, or doesn't know its own name, moves nothing: a paused traveler is better than two of them.
import { INSTANCES } from './core/instances.js';
import { BOT_KEY, HUB_CHAT } from './core/mother.js';
import { whoAmI } from './core/peers.js';
import { kvGet, kvSet } from './core/store.js';
import { call, describeError } from './core/tg.js';
import { n, nowSec, parse } from './base.js';
import { ROLE_TTL_SEC, ROLE_WAIT_SEC } from './config.js';

const PREFIX = '#wt1 ';
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

function read(text) {
  if (!String(text || '').startsWith(PREFIX)) return null;
  const d = parse(String(text).slice(PREFIX.length), null);
  return d && d.b === BOT_KEY && Number.isSafeInteger(d.e) && d.e > 0 && INSTANCES.some((u) => same(u, d.u)) ? { e: d.e, u: d.u } : null;
}

/** { e, u, at, from, err }: the epoch and main copy this copy knows, and when it last read the register. */
async function known() {
  return parse(await kvGet('tv_role'), { e: 0, u: INSTANCES[0] || '', at: 0, from: 0 });
}
async function learn(role, d) {
  if (!d || d.e < role.e || (d.e === role.e && same(d.u, role.u))) return role;
  if (d.e === role.e) return role; // two copies took one number: the first one known stays, the owner decides again
  return { ...role, e: d.e, u: d.u, from: nowSec() + ROLE_WAIT_SEC };
}

/** { main, username, ready, err }: is this copy the main one, right now? */
export async function role(c, { fresh = false } = {}) {
  const me = await whoAmI(c);
  let r = await known();
  if (!r.e && INSTANCES[0]) r.u = INSTANCES[0];
  if (HUB_CHAT && (fresh || r.at <= nowSec() - ROLE_TTL_SEC)) {
    try {
      const chat = await call(c, 'getChat', { chat_id: HUB_CHAT }, 'register');
      r = await learn(r, read(chat.pinned_message && chat.pinned_message.text));
      r = { ...r, at: nowSec(), err: '' };
    } catch (err) {
      r = { ...r, err: describeError(err) };
    }
    await kvSet('tv_role', JSON.stringify(r));
  }
  const mine = !!me.username && me.index >= 0 && same(me.username, r.u);
  const readOk = !HUB_CHAT || r.at > nowSec() - ROLE_TTL_SEC - 60;
  return { main: mine, ready: mine && readOk && n(r.from) <= nowSec(), username: r.u, me: me.username, index: me.index, err: r.err || '', wait: Math.max(0, n(r.from) - nowSec()), e: r.e };
}

/** Another copy's register post arrived in the hub. True if it was one. */
export async function onPost(post) {
  if (!HUB_CHAT || !post || !post.chat || n(post.chat.id) !== n(HUB_CHAT) || !String(post.text || '').startsWith(PREFIX)) return false;
  await kvSet('tv_role', JSON.stringify(await learn(await known(), read(post.text))));
  return true;
}

/** The owner makes this copy the main one: written and pinned in the hub first. Throws when that fails. */
export async function promote(c) {
  const r = await role(c, { fresh: true });
  if (r.main) return r;
  if (r.index < 0) throw new Error('this copy is not in bot.json');
  if (HUB_CHAT) {
    if (r.err) throw new Error(r.err);
    const text = `${PREFIX}${JSON.stringify({ b: BOT_KEY, e: r.e + 1, u: r.me })}`;
    const m = await call(c, 'sendMessage', { chat_id: HUB_CHAT, text, disable_notification: true }, 'register');
    await call(c, 'pinChatMessage', { chat_id: HUB_CHAT, message_id: m.message_id, disable_notification: true }, 'register');
  } else {
    throw new Error('no hub channel');
  }
  await kvSet('tv_role', JSON.stringify({ e: r.e + 1, u: r.me, at: nowSec(), from: nowSec() + ROLE_WAIT_SEC, err: '' }));
  return role(c);
}
