// __TITLE__: this bot's own features. Everything shared (users, the owner panel /admin, forced join, broadcasts,
// the mother bot, the bot's three copies, 13 languages, the Bot API with traces) comes from the Wanger core in
// lib/core/, a generated copy of the repository's core/ folder: never edit lib/core/ here.
//
// Every feature gets `c`, the update's context:
//   c.userId, c.chatId, c.firstName, c.lang (one of 13), c.isOwner, c.isNew, c.user
//   c.t(key, vars)          this bot's or the core's text in the user's language (texts.js has this bot's)
//   c.show(view, text, kb)  replaces the pressed message (after a button), else sends a new one
//   c.send(view, text, kb, chatId?)   always a new message; c.answer(text, alert?) answers the button
//   c.ask(state, data)      the user's next message goes to states[state](c, message, data); c.clear()
//   c.btn(label, data), c.urlBtn(label, url), c.menuBtn(), c.langBtn(), c.backupBtn(),
//   c.esc(text), c.num(n), c.dir(text), c.call(method, params, view)
// Texts are HTML: escape whatever a user wrote with c.esc(). callback_data and states starting with "~"
// belong to the core. The core answers /lang, /backup, /cancel and /admin itself.
import { createBot } from './core/app.js';
import { OWNERS } from './config.js';
import { texts } from './texts.js';

function menu(c) {
  return c.show('menu', c.t('menu', { name: c.esc(c.firstName || '') }), [
    [c.btn(c.t('btn_about'), 'about'), c.btn(c.t('btn_feedback'), 'fb')],
    [c.backupBtn(), c.langBtn()],
  ]);
}

export const bot = createBot({
  texts,

  start: (c) => menu(c),

  commands: {
    help: (c) => c.send('help', c.t('help'), [[c.menuBtn()]]),
  },

  callbacks: {
    about: (c) => c.show('about', c.t('about'), [[c.menuBtn()]]),
    fb: async (c) => {
      await c.ask('feedback');
      return c.show('feedback_ask', c.t('feedback_ask'), [[c.btn(c.t('btn_cancel'), '~m')]]);
    },
  },

  states: {
    feedback: async (c, message) => {
      if (typeof message.text !== 'string' || !message.text.trim()) return c.send('feedback_text_only', c.t('feedback_text_only'));
      await c.clear();
      const text = c.esc(c.short(c.normalize(message.text), 1000));
      await c.send('feedback_owner', c.t('feedback_to_owner', { name: c.esc(c.firstName || '-'), id: c.userId, text }), null, OWNERS[0]);
      return c.send('feedback_sent', c.t('feedback_sent'), [[c.menuBtn()]]);
    },
  },

  text: (c, text) => c.send('echo', c.t('echo', { text: c.esc(c.short(text, 500)) }), [[c.menuBtn()]]),
});
