// Custom anonymous links: t.me/<bot>?start=a_<name> instead of the random code. The name takes the
// place of the code in users.anon_code (lowercase; no two people have it in any letter case), so
// everything that opens a link works as before and the old link stops working at once — like
// "🔄 new link". Any name Telegram allows in a link: English letters, digits, _ and -, up to VANITY_MAX
// characters. A pasted link, an @username, spaces and dots are tidied into a name; reserved and
// offensive names are refused, and so is a name someone else already has. The new link is shown first
// and set only with its button, so a message sent later for something else never changes it.
import { VANITY_MAX, VANITY_RESERVED } from './config.js';
import { linkOf, showAnonLink } from './anon.js';
import { codeTaken, setAnonCode } from './astore.js';
import { botInfo } from './bot.js';
import { isOffensive, normalize } from './filter.js';
import { num, t } from './i18n.js';
import { clearState, getState, setState } from './store.js';
import {
  answer, btn, send, show,
} from './tg.js';
import { esc, hash32, toAsciiDigits } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const cancelRow = (ctx) => [[btn(T(ctx, 'btn.cancel'), 'al')]];
const tagOf = (name) => hash32(name).toString(36); // which preview a ✅ belongs to (al:vy:<tag>)

/** The name in what they typed: a pasted link's start=a_…, an @username, any letter case; spaces and dots become _. */
export function nameOf(text) {
  let s = toAsciiDigits(String(text || '')).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
  const pasted = /[?&]start=([^\s&#]*)/i.exec(s);
  if (pasted) s = pasted[1];
  return s.replace(/^@/, '').replace(/^a_/i, '').replace(/[\s.]+/g, '_').toLowerCase();
}

/** Why `name` (nameOf) can't be a link, or null. */
export function refusal(name) {
  if (/[^a-z0-9_-]/.test(name)) return 'a.vanity_chars'; // Telegram's rule for a link
  if (!/[a-z0-9]/.test(name)) return 'a.vanity_bad';
  if (name.length > VANITY_MAX) return 'a.vanity_long';
  if (VANITY_RESERVED.includes(name)) return 'a.vanity_reserved';
  if (isOffensive(normalize(name.replace(/[_-]/g, ' '))) || isOffensive(normalize(name))) return 'a.vanity_offensive';
  return null;
}

export async function ask(ctx, user, kv) {
  await setState(user.id, 'a_vanity');
  await answer(ctx);
  const bot = await botInfo(ctx, kv);
  const own = nameOf(user.username || ''); // their username is the usual pick
  const example = `t.me/${bot.username || 'bot'}?start=a_${own && !refusal(own) ? own : 'kimia'}`;
  return show(ctx, 'vanity_ask', T(ctx, 'a.vanity_ask', { example: esc(example), max: num(ctx.lang, VANITY_MAX) }), cancelRow(ctx));
}

/** The name they typed (state a_vanity): the new link with its ✅, or why not. */
export async function onInput(ctx, user, kv, text) {
  const name = nameOf(text);
  const why = refusal(name);
  if (why) return send(ctx, 'vanity_refused', T(ctx, why, { n: num(ctx.lang, name.length), max: num(ctx.lang, VANITY_MAX) }), cancelRow(ctx));
  if (user.anonCode === name) {
    await clearState(user.id);
    return showAnonLink(ctx, user, kv, T(ctx, 'a.vanity_same'));
  }
  if (await codeTaken(user.id, name)) return send(ctx, 'vanity_taken', T(ctx, 'a.vanity_taken'), cancelRow(ctx));
  await setState(user.id, 'a_vanity', { name });
  const bot = await botInfo(ctx, kv);
  return send(ctx, 'vanity_confirm', T(ctx, 'a.vanity_confirm', { link: esc(linkOf(bot.username, name)) }),
    [[btn(T(ctx, 'a.btn_vanity_ok'), `al:vy:${tagOf(name)}`)], ...cancelRow(ctx)]);
}

/** "al:vy:<tag>", ✅ under a new link: sets it, unless someone else took the name in the meantime. */
export async function confirm(ctx, user, kv, tag) {
  const st = await getState(user.id);
  const name = st && st.state === 'a_vanity' && st.data ? st.data.name : null;
  if (!name || tagOf(name) !== tag) {
    await answer(ctx, T(ctx, 'a.vanity_old'), { alert: true });
    return name ? null : ask(ctx, user, kv); // gone (cancelled, or 30 minutes): ask again; else the newer one stands
  }
  if (!(await setAnonCode(user.id, name, { anyCase: true }))) {
    await answer(ctx, T(ctx, 'a.vanity_taken'), { alert: true });
    await setState(user.id, 'a_vanity'); // they can send another name
    return show(ctx, 'vanity_taken', T(ctx, 'a.vanity_taken'), cancelRow(ctx));
  }
  user.anonCode = name;
  await clearState(user.id);
  await answer(ctx);
  return showAnonLink(ctx, user, kv, T(ctx, 'a.vanity_done'));
}
