// A context for updates the core makes none for: the bot's membership in groups, the clock, the mail.
import { pickLang, t } from './core/i18n.js';
import { esc, num } from './core/text.js';
import * as tg from './core/tg.js';

/** A context like the core's, for updates the core has none for (my_chat_member in groups, the clock). */
export function plainContext(chatId, from) {
  const c = { chatId, userId: from ? from.id : 0, firstName: '', lang: pickLang(null, from && from.language_code), isOwner: false, trace: [], messageId: null, callbackId: null };
  c.t = (key, vars) => t(c.lang, key, vars);
  c.num = (v) => num(c.lang, v);
  c.esc = esc;
  c.btn = tg.btn;
  c.urlBtn = tg.urlBtn;
  c.call = (method, params, view) => tg.call(c, method, params, view);
  c.send = (view, text, kb, chat) => tg.send(c, view, text, kb, chat);
  c.show = (view, text, kb) => tg.show(c, view, text, kb);
  c.answer = async () => null;
  return c;
}
