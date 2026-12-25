// Groups, people and time for this bot's tests, on top of the core's harness: a strict mock of the group
// methods the bot uses, three copies in bot.json's place, and the real handlers.
import { createHarness, screens } from './core/harness.mjs';
import { db, sql } from './core/sdk/db.mjs';

export const COPIES = ['traveler_one_bot', 'traveler_two_bot', 'traveler_three_bot'];
export const HOUR = 3600;
export const DAY = 86400;

export async function createWorld(opts = {}) {
  const { INSTANCES } = await import('../tgcloud/lib/core/instances.js');
  INSTANCES.splice(0, INSTANCES.length, ...COPIES);
  const h = await createHarness(new URL('..', import.meta.url), opts);
  const { ok, err, handlers, state, botId } = h.tg;
  const hub = h.mother.HUB_CHAT ? h.tg.addChat('bot_hub', { id: h.mother.HUB_CHAT, title: 'Bot hub' }) : null;
  const groups = new Map(); // chat id -> { count, admins: Set, kicked, moved }
  state.files = new Map();
  const at = (p) => groups.get(Number(p.chat_id));
  /** What Telegram would refuse in this chat, or null. */
  const refuse = (p) => {
    const g = at(p);
    if (!g) return Number(p.chat_id) > 0 || Number(p.chat_id) === Number(h.mother.HUB_CHAT) ? null : err(400, 'Bad Request: chat not found');
    if (g.moved) return err(400, 'Bad Request: group chat was upgraded to a supergroup chat', { migrate_to_chat_id: g.moved });
    if (g.kicked) return err(403, 'Forbidden: bot was kicked from the supergroup chat');
    return null;
  };
  for (const m of ['sendMessage', 'editMessageText']) {
    const base = handlers[m];
    handlers[m] = (p) => refuse(p) || base(p);
  }
  handlers.getChatMemberCount = (p) => refuse(p) || ok(at(p).count + 1);
  handlers.getChatAdministrators = (p) => refuse(p) || ok([...at(p).admins].map((id) => ({ status: 'administrator', user: { id } })));
  handlers.editMessageReplyMarkup = (p) => refuse(p) || ok(true);
  handlers.setMessageReaction = (p) => refuse(p) || ok(true);
  handlers.pinChatMessage = (p) => {
    const sent = state.calls.filter((c) => c.method === 'sendMessage' && c.result.ok && c.result.result.message_id === p.message_id).at(-1);
    hub.pinned_message = { message_id: p.message_id, text: sent.params.text };
    state.chats.set('@bot_hub', { ...state.chats.get('@bot_hub'), pinned_message: hub.pinned_message });
    return ok(true);
  };
  handlers.sendDocument = (p) => {
    state.files.set('backup', p.document.text);
    return ok({ message_id: state.nextMessageId++, document: { file_id: 'backup' } });
  };

  const person = (id, lang = 'fa') => ({ id, is_bot: false, first_name: `User${id}`, language_code: lang });
  let mid = 100000;

  /** A group with `count` people; admin 1 is its admin (user id = base + 1). */
  function group(chatId, { count = 8, lang = 'fa', base = Math.abs(chatId) * 100 } = {}) {
    const info = { count, admins: new Set([base + 1]), kicked: false, moved: 0 };
    groups.set(chatId, info);
    const G = {
      chatId, info, admin: base + 1, p: (i) => base + i,
      chat: () => ({ id: G.chatId, type: 'supergroup', title: `SECRET-NAME-${Math.abs(chatId)}` }),
      member: (from, to, by = base + 1) => h.run('my_chat_member', { chat: G.chat(), from: person(by, lang), date: h.nowSec(), old_chat_member: { status: from, user: { id: botId } }, new_chat_member: { status: to, user: { id: botId } } }),
      add: () => {
        info.kicked = false;
        return G.member('left', 'member');
      },
      kick: () => {
        info.kicked = true;
        return G.member('member', 'kicked');
      },
      say: (userId, text, extra = {}) => h.run('message', { message_id: mid++, from: person(userId, lang), chat: G.chat(), date: h.nowSec(), text, ...extra }),
      reply: (userId, to, text) => G.say(userId, text, { reply_to_message: { message_id: to, from: { id: botId, is_bot: true }, chat: G.chat() } }),
      press: (userId, data, messageId = 999) => h.run('callback_query', { id: `q${mid++}`, from: person(userId, lang), chat_instance: '1', data, message: { message_id: messageId, date: h.nowSec(), chat: G.chat(), text: '.' } }),
      row: () => db.get(sql`SELECT * FROM tv_groups WHERE chat_id = ${G.chatId}`),
      async light(language = lang) {
        await G.add();
        await G.press(G.admin, `g:l:${language}`);
        return G.press(G.admin, 'g:lamp');
      },
    };
    return G;
  }

  /** The traveler's row, and every group where one is. */
  const T = (lang) => db.get(sql`SELECT * FROM tv_travelers WHERE lang = ${lang}`);
  /** An update that belongs to nobody's visit, so only the clock works. */
  const nudge = () => h.run('channel_post', { message_id: 1, chat: { id: -100555, type: 'channel' }, date: h.nowSec(), text: 'x' });
  /** Moves time in small steps until fn() is true. */
  async function until(fn, { step = 600, max = 40 * DAY } = {}) {
    for (let s = 0; s <= max; s += step) {
      if (await fn()) return;
      h.advance(step);
      await nudge();
    }
    throw new Error('it never happened');
  }
  const sentTo = (chatId, calls = state.calls) => screens(calls).filter((s) => s.chat === chatId);
  const message = async (id) => Number((await db.get(sql`SELECT message_id AS m FROM tv_msgs WHERE id = ${id}`)).m);
  return { h, group, groups, T, nudge, until, sentTo, message, db, sql, refuse };
}
