// __TITLE__: this bot's own features. Everything shared (users, the owner panel /admin, forced join, broadcasts,
// the mother bot, the Bot API with traces, Persian and English) comes from the Wanger core in lib/core/, a
// generated copy of the repository's core/ folder: never edit lib/core/ here.
//
// Every feature gets `c`, the update's context:
//   c.userId, c.chatId, c.firstName, c.lang ('fa' / 'en'), c.isOwner, c.isNew, c.user
//   c.t(key, vars)          this bot's or the core's text in the user's language
//   c.show(view, text, kb)  replaces the pressed message (after a button), else sends a new one
//   c.send(view, text, kb, chatId?)   always a new message; c.answer(text, alert?) answers the button
//   c.ask(state, data)      the user's next message goes to states[state](c, message, data); c.clear()
//   c.btn(label, data), c.urlBtn(label, url), c.menuBtn(), c.langBtn(), c.esc(text), c.num(n), c.call(method, params, view)
// Texts are HTML: escape whatever a user wrote with c.esc(). callback_data and states starting with "~"
// belong to the core.
import { createBot } from './core/app.js';
import { OWNERS } from './config.js';

const texts = {
  fa: {
    menu: '👋 سلام {name}!\nاین <b>__TITLE__</b> است.',
    help: 'ℹ️ <b>راهنما</b>\n\n/start منوی اصلی\n/lang تغییر زبان\n\nهر متنی بفرستید، ربات همان را برمی‌گرداند.',
    about: 'ℹ️ این ربات روی Telegram Serverless اجرا می‌شود و با هسته‌ی مشترک Wanger ساخته شده است.',
    btn_about: 'ℹ️ درباره',
    btn_feedback: '✍️ ارسال نظر',
    feedback_ask: '✍️ نظرتان را در یک پیام بفرستید:',
    feedback_text_only: '⚠️ لطفاً نظرتان را به‌صورت متن بفرستید:',
    feedback_sent: '✅ پیامتان به مدیر رسید. ممنون!',
    feedback_to_owner: '📝 <b>نظر تازه</b> از {name} (<code>{id}</code>):\n\n{text}',
    echo: 'شما نوشتید: {text}',
  },
  en: {
    menu: '👋 Hi {name}!\nThis is <b>__TITLE__</b>.',
    help: 'ℹ️ <b>Help</b>\n\n/start main menu\n/lang change the language\n\nSend any text and the bot sends it back.',
    about: 'ℹ️ This bot runs on Telegram Serverless and is built on the shared Wanger core.',
    btn_about: 'ℹ️ About',
    btn_feedback: '✍️ Send feedback',
    feedback_ask: '✍️ Send your feedback in one message:',
    feedback_text_only: '⚠️ Please send your feedback as text:',
    feedback_sent: '✅ Your message reached the owner. Thank you!',
    feedback_to_owner: '📝 <b>New feedback</b> from {name} (<code>{id}</code>):\n\n{text}',
    echo: 'You wrote: {text}',
  },
};

function menu(c) {
  return c.show('menu', c.t('menu', { name: c.esc(c.firstName || '') }), [
    [c.btn(c.t('btn_about'), 'about'), c.btn(c.t('btn_feedback'), 'fb')],
    [c.langBtn()],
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
