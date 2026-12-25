// Wanger Realms: every group is a country on a shared, invented map. The shared things (users, /admin, forced
// join, broadcasts, the mother bot, three copies, 13 languages) come from the Wanger core in lib/core/, a
// generated copy: never edit it here. The game: lib/game.js (screens), lib/night.js (the rules of a night),
// lib/rules.js (every number), lib/worlds.js and lib/countries.js (the database).
import { createBot } from './core/app.js';
import * as mother from './core/mother.js';
import { pickLang, t } from './core/i18n.js';
import { migrate } from './countries.js';
import * as game from './game.js';
import { texts } from './texts.js';
import * as tg from './core/tg.js';
import { esc, num } from './core/text.js';

const each = (list, wrap) => Object.fromEntries(Object.entries(list).map(([k, fn]) => [k, wrap(fn)]));

const core = createBot({
  texts,
  start: game.start,
  commands: each(game.commands, game.inPrivate),
  callbacks: each(game.actions, game.inPrivate),
  group: game.onGroupMessage,
  otherCallback: game.onGroupButton,
});

/** A context like the core's, for updates the core has none for (my_chat_member in groups, the clock). */
export function plainContext(chatId, from) {
  const c = { chatId, userId: from ? from.id : 0, firstName: '', lang: pickLang(null, from && from.language_code), isOwner: false, trace: [], messageId: null, callbackId: null };
  c.t = (key, vars) => t(c.lang, key, vars);
  c.num = (v) => num(c.lang, v);
  c.esc = esc;
  c.btn = tg.btn;
  c.call = (method, params, view) => tg.call(c, method, params, view);
  c.send = (view, text, kb, chat) => tg.send(c, view, text, kb, chat);
  c.show = (view, text, kb) => tg.show(c, view, text, kb);
  c.answer = async () => null;
  return c;
}

export const bot = {
  ...core,
  async message(m) {
    // before the core, which leaves out messages "from" bots: an anonymous admin's upgrade comes from one
    if (m && m.chat && (m.migrate_to_chat_id || m.migrate_from_chat_id)) {
      await migrate(m.migrate_from_chat_id || m.chat.id, m.migrate_to_chat_id || m.chat.id);
      return { migrated: true };
    }
    return core.message(m);
  },
  async my_chat_member(u) {
    if (!u || !u.chat || u.chat.type === 'private') return core.my_chat_member(u);
    const c = plainContext(u.chat.id, u.from);
    try {
      await game.onGroupMembership(c, u);
    } catch (err) {
      console.error('group membership failed:', err);
      await mother.reportError('handlers/my_chat_member (group)', err);
    }
    return { trace: c.trace };
  },
};
