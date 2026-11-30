// Custom anonymous links: t.me/<bot>?start=a_<name> instead of the random code. The name takes the
// place of the code in users.anon_code (lowercase, unique), so everything that opens a link works as
// before and the old link stops working at once — like "🔄 new link". 4–24 characters: English
// letters, digits and _, starting with a letter; reserved and offensive names are refused.
import { VANITY_RE, VANITY_RESERVED } from './config.js';
import { showAnonLink } from './anon.js';
import { setAnonCode } from './astore.js';
import { botInfo } from './bot.js';
import { isOffensive, normalize } from './filter.js';
import { t } from './i18n.js';
import { clearState, setState } from './store.js';
import {
  answer, btn, send, show,
} from './tg.js';
import { esc, toAsciiDigits } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);

export async function ask(ctx, user, kv) {
  await setState(user.id, 'a_vanity');
  await answer(ctx);
  const bot = await botInfo(ctx, kv);
  return show(ctx, 'vanity_ask', T(ctx, 'a.vanity_ask', { example: esc(`t.me/${bot.username || 'bot'}?start=a_kimia_99`) }),
    [[btn(T(ctx, 'btn.cancel'), 'al')]]);
}

/** Why `name` can't be a link, or null. */
export function refusal(name) {
  if (!VANITY_RE.test(name)) return 'a.vanity_bad';
  if (VANITY_RESERVED.includes(name)) return 'a.vanity_reserved';
  if (isOffensive(normalize(name.replace(/_/g, ' '))) || isOffensive(normalize(name))) return 'a.vanity_offensive';
  return null;
}

/** The name they typed (state a_vanity). */
export async function onInput(ctx, user, kv, text) {
  const name = toAsciiDigits(String(text || '').trim()).replace(/^@/, '').replace(/^a_/i, '').toLowerCase();
  const again = [[btn(T(ctx, 'btn.cancel'), 'al')]];
  const why = refusal(name);
  if (why) return send(ctx, 'vanity_refused', T(ctx, why), again);
  if (user.anonCode === name) {
    await clearState(user.id);
    return showAnonLink(ctx, user, kv, T(ctx, 'a.vanity_same'));
  }
  if (!(await setAnonCode(user.id, name))) return send(ctx, 'vanity_taken', T(ctx, 'a.vanity_taken'), again);
  user.anonCode = name;
  await clearState(user.id);
  ctx.messageId = null;
  return showAnonLink(ctx, user, kv, T(ctx, 'a.vanity_done'));
}
