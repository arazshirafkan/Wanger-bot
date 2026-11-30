// A strict stand-in for the Telegram Bot API, enough to drive the bot end to end. It rejects what
// Telegram rejects (bad HTML, callback_data over 64 bytes, alerts over 200 characters, double
// answers, unknown inline messages, "message is not modified") so those bugs fail locally.
import { Buffer } from 'node:buffer';
import http from 'node:http';

const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'a', 'code', 'pre', 'tg-spoiler', 'blockquote', 'span']);

/** Checks text the way parse_mode HTML does. Returns { error } or { plain } (the visible text). */
export function parseHtml(text) {
  const stack = [];
  let plain = '';
  let i = 0;
  const s = String(text);
  while (i < s.length) {
    const ch = s[i];
    if (ch === '<') {
      const end = s.indexOf('>', i);
      if (end < 0) return { error: `can't parse entities: unclosed start tag at byte offset ${i}` };
      const tag = s.slice(i + 1, end);
      const close = tag.startsWith('/');
      const name = (close ? tag.slice(1) : tag).split(/\s/)[0].toLowerCase();
      if (!ALLOWED_TAGS.has(name)) return { error: `can't parse entities: unsupported start tag "${name}" at byte offset ${i}` };
      if (close) {
        if (stack.pop() !== name) return { error: `can't parse entities: unmatched end tag "${name}"` };
      } else {
        if (name === 'a' && !/^a\s+href="[^"]+"$/.test(tag)) return { error: `can't parse entities: bad <a> tag "${tag}"` };
        stack.push(name);
      }
      i = end + 1;
    } else if (ch === '&') {
      const m = /^&(lt|gt|amp|quot|#\d+|#x[0-9a-f]+);/i.exec(s.slice(i));
      if (!m) return { error: `can't parse entities: unsupported entity at byte offset ${i}` };
      plain += '?';
      i += m[0].length;
    } else if (ch === '>') {
      return { error: `can't parse entities: unexpected ">" at byte offset ${i}` };
    } else {
      plain += ch;
      i += 1;
    }
  }
  if (stack.length) return { error: `can't parse entities: unclosed tag "${stack[stack.length - 1]}"` };
  return { plain };
}

// The emoji Telegram accepts in setMessageReaction (ReactionTypeEmoji), as of Bot API 9.
const ALLOWED_REACTIONS = new Set(['👍', '👎', '❤', '🔥', '🥰', '👏', '😁', '🤔', '🤯', '😱', '🤬', '😢', '🎉', '🤩', '🤮', '💩', '🙏',
  '👌', '🕊', '🤡', '🥱', '🥴', '😍', '🐳', '❤‍🔥', '🌚', '🌭', '💯', '🤣', '⚡', '🍌', '🏆', '💔', '🤨', '😐', '🍓', '🍾', '💋', '🖕',
  '😈', '😴', '😭', '🤓', '👻', '👨‍💻', '👀', '🎃', '🙈', '😇', '😨', '🤝', '✍', '🤗', '🫡', '🎅', '🎄', '☃', '💅', '🤪', '🗿', '🆒',
  '💘', '🙉', '🦄', '😘', '💊', '🙊', '😎', '👾', '🤷‍♂', '🤷', '🤷‍♀', '😡']);

function checkMarkup(markup) {
  if (!markup) return null;
  if (markup.remove_keyboard === true) return null;
  if (Array.isArray(markup.keyboard)) { // a reply keyboard (the random chat's controls)
    for (const row of markup.keyboard) {
      if (!Array.isArray(row) || !row.length) return 'keyboard row is empty';
      if (row.some((b) => !b || typeof b.text !== 'string' || !b.text)) return 'keyboard button text is empty';
    }
    if (String(markup.input_field_placeholder || '').length > 64) return 'input field placeholder is too long';
    return null;
  }
  const rows = markup.inline_keyboard;
  if (!Array.isArray(rows)) return 'reply markup is not an inline keyboard';
  for (const row of rows) {
    if (!Array.isArray(row) || !row.length) return 'keyboard row is empty';
    for (const b of row) {
      if (!b.text) return 'button text is empty';
      const kinds = ['callback_data', 'url', 'switch_inline_query', 'switch_inline_query_current_chat', 'web_app', 'copy_text'].filter((k) => b[k] !== undefined);
      if (kinds.length !== 1) return `button "${b.text}" must have exactly one action`;
      if (b.web_app && !/^https:\/\//.test(String(b.web_app.url || ''))) return 'BUTTON_URL_INVALID: web_app url must be https';
      if (b.callback_data !== undefined && (Buffer.byteLength(b.callback_data, 'utf8') > 64 || !b.callback_data)) return 'BUTTON_DATA_INVALID';
      if (b.url !== undefined && !/^(https?:\/\/[^\s/?#@]+\.[^\s/?#@]+(?:[/?#]\S*)?|tg:\/\/\S+)$/.test(b.url)) return `BUTTON_URL_INVALID: ${b.url}`;
    }
  }
  return null;
}

export function createMockTelegram({ botId, botUsername = 'whisper_test_bot' }) {
  const state = {
    calls: [],
    nextMessageId: 1000,
    chats: new Map(), // '@name' (lowercase) -> { id, title, username, type }
    botAdmin: new Set(), // chat keys where the bot is admin
    members: new Map(), // `${chatKey}:${userId}` -> ChatMember fields ({ status, is_member })
    unknownUsers: new Set(), // user ids Telegram doesn't know
    blocked: new Set(), // user ids that blocked the bot
    privateChats: new Set(), // user ids that started the bot (others can't be messaged: 403)
    rateLimitOnce: new Map(), // user id -> retry_after: their next copyMessage gets a 429
    messages: new Map(), // `${chat}:${message_id}` -> { text, markup }
    inline: new Map(), // inline_message_id -> { text, markup }
    answeredCallbacks: new Set(),
    answeredInline: new Set(),
    copied: [], // { chat_id, from_chat_id, message_id, reply_markup, new_id }
    uncopyable: new Set(), // `${chat}:${message_id}` that copyMessage refuses (like a service message)
    goneMessages: new Set(), // `${chat}:${message_id}` of users' messages they deleted (setMessageReaction fails)
    reactions: new Map(), // `${chat}:${message_id}` -> the emoji the bot set on it
    forbidden: new Set(), // chats the bot isn't a member of (403)
    deleted: [],
    media: [], // { chat_id, field, file, caption, upload: { filename, type, size, head } }
    botTexts: new Map(), // language_code ('' = default) -> { commands, description, short_description }
    chatCommands: new Map(), // private chat id -> its own command list (scope { type: 'chat' })
    noDelete: new Set(), // chats where the bot is an admin without the right to delete messages
    invoices: [], // sendInvoice / createInvoiceLink parameters
    precheckouts: [], // answerPreCheckoutQuery parameters
    charges: new Set(), // telegram_payment_charge_id of payments made (the test adds them)
    refunded: new Set(),
    stoppedPolls: [], // polls the bot stopped: each one is a `poll` update Telegram would send
  };
  const botText = (p) => {
    const lang = p.language_code || '';
    if (!state.botTexts.has(lang)) state.botTexts.set(lang, { commands: [], description: '', short_description: '' });
    return state.botTexts.get(lang);
  };
  const ownText = (p) => state.botTexts.get(p.language_code || '') || state.botTexts.get('') || { commands: [], description: '', short_description: '' };

  const key = (chatId) => {
    const s = String(chatId);
    if (s.startsWith('@')) return s.toLowerCase();
    for (const [k, c] of state.chats) if (String(c.id) === s) return k;
    return s;
  };

  function addChat(username, { title, admin = true, type = 'channel', canDelete = true } = {}) {
    const k = `@${username.toLowerCase()}`;
    const chat = { id: -1001000000000 - state.chats.size - 1, title: title || username, username, type };
    state.chats.set(k, chat);
    if (admin) state.botAdmin.add(k);
    if (!canDelete) state.noDelete.add(k);
    return chat;
  }

  /** A channel and its discussion group: getChat of either names the other (linked_chat_id). */
  function linkChats(channel, group) {
    channel.linked_chat_id = group.id;
    group.linked_chat_id = channel.id;
  }

  const ok = (result) => ({ ok: true, result });
  const err = (code, description, parameters) => ({ ok: false, error_code: code, description, ...(parameters ? { parameters } : {}) });

  /** Telegram's checks on a Stars invoice: XTR, one price, no provider token, sizes within limits. */
  function invoiceCheck(p) {
    if (!p.title || String(p.title).length > 32) return err(400, 'Bad Request: INVOICE_TITLE_INVALID');
    if (!p.description || String(p.description).length > 255) return err(400, 'Bad Request: INVOICE_DESCRIPTION_INVALID');
    if (!p.payload || Buffer.byteLength(String(p.payload), 'utf8') > 128) return err(400, 'Bad Request: INVOICE_PAYLOAD_INVALID');
    if (p.currency !== 'XTR') return err(400, 'test: expected Stars (XTR)');
    if (p.provider_token) return err(400, 'Bad Request: provider token must be empty for Stars');
    if (!Array.isArray(p.prices) || p.prices.length !== 1 || !Number.isInteger(p.prices[0].amount) || p.prices[0].amount < 1) return err(400, 'Bad Request: CURRENCY_TOTAL_AMOUNT_INVALID');
    return null;
  }

  /** Who can receive a message in a private chat. */
  function reachable(chatId) {
    const id = Number(chatId);
    if (state.unknownUsers.has(id)) return err(400, 'Bad Request: chat not found');
    if (state.forbidden.has(id)) return err(403, 'Forbidden: bot is not a member of the channel chat');
    if (state.blocked.has(id)) return err(403, 'Forbidden: bot was blocked by the user');
    if (id > 0 && !state.privateChats.has(id)) return err(403, "Forbidden: bot can't initiate conversation with a user");
    return null;
  }

  function checkText(p) {
    if (typeof p.text !== 'string' || !p.text) return err(400, 'Bad Request: message text is empty');
    let plain = p.text;
    if (p.parse_mode === 'HTML') {
      const h = parseHtml(p.text);
      if (h.error) return err(400, `Bad Request: ${h.error}`);
      plain = h.plain;
    }
    if (plain.length > 4096) return err(400, 'Bad Request: message is too long');
    const m = checkMarkup(p.reply_markup);
    if (m) return err(400, `Bad Request: ${m}`);
    return null;
  }

  /** A media send (by file_id, or an uploaded file): caption ≤ 1024 visible characters. */
  function media(field, captionable) {
    return (p) => {
      const r = reachable(p.chat_id);
      if (r) return r;
      if (!p[field]) return err(400, `Bad Request: there is no ${field} in the request`);
      if (/^BAD/.test(String(p[field]))) return err(400, 'Bad Request: wrong file identifier/HTTP URL specified'); // a file Telegram refuses
      if (p.caption !== undefined) {
        if (!captionable) return err(400, 'Bad Request: caption is not allowed');
        const h = p.parse_mode === 'HTML' ? parseHtml(p.caption) : { plain: p.caption };
        if (h.error) return err(400, `Bad Request: ${h.error}`);
        if (h.plain.length > 1024) return err(400, 'Bad Request: message caption is too long');
      }
      const m = checkMarkup(p.reply_markup);
      if (m) return err(400, `Bad Request: ${m}`);
      const message_id = state.nextMessageId++;
      state.messages.set(`${p.chat_id}:${message_id}`, { text: `<${field}>`, markup: JSON.stringify(p.reply_markup || null) });
      state.media.push({ chat_id: Number(p.chat_id), field, file: p[field], caption: p.caption, upload: p.__upload || null });
      // like Telegram: the sent message carries the file, with an id that can be sent again
      const fileId = typeof p[field] === 'string' && !p[field].startsWith('attach://') ? p[field] : `UP_${field}_${message_id}`;
      const file = { file_id: fileId, file_unique_id: `u${message_id}`, ...(p.duration ? { duration: Number(p.duration) } : {}) };
      return ok({ message_id, chat: { id: p.chat_id }, [field]: field === 'photo' ? [file] : file });
    };
  }

  const handlers = {
    sendPhoto: media('photo', true),
    sendVideo: media('video', true),
    sendAnimation: media('animation', true),
    sendVoice: media('voice', true),
    sendAudio: media('audio', true),
    sendDocument: media('document', true),
    sendSticker: media('sticker', false),
    sendVideoNote: media('video_note', false),
    setMyCommands: (p) => {
      if (!Array.isArray(p.commands) || !p.commands.every((c) => /^[a-z0-9_]{1,32}$/.test(c.command) && c.description && c.description.length <= 256)) return err(400, 'Bad Request: BOT_COMMAND_INVALID');
      if (p.commands.length > 100) return err(400, 'Bad Request: too many commands');
      if (p.scope && p.scope.type === 'chat') { // one chat's own list: it wins over the language lists there
        const r = reachable(p.scope.chat_id);
        if (r) return r;
        state.chatCommands.set(Number(p.scope.chat_id), p.commands);
        return ok(true);
      }
      if (p.scope && p.scope.type !== 'default') return err(400, 'test: unexpected command scope');
      botText(p).commands = p.commands;
      return ok(true);
    },
    setMyDescription: (p) => {
      if (String(p.description || '').length > 512) return err(400, 'Bad Request: description is too long');
      botText(p).description = p.description || '';
      return ok(true);
    },
    setMyShortDescription: (p) => {
      if (String(p.short_description || '').length > 120) return err(400, 'Bad Request: short description is too long');
      botText(p).short_description = p.short_description || '';
      return ok(true);
    },
    // Like Telegram: a language without its own value falls back to the default one.
    getMyCommands: (p) => ok((p.scope && p.scope.type === 'chat' && state.chatCommands.get(Number(p.scope.chat_id))) || ownText(p).commands),
    getMyDescription: (p) => ok({ description: ownText(p).description }),
    getMyShortDescription: (p) => ok({ short_description: ownText(p).short_description }),
    getMe: () => ok({ id: botId, is_bot: true, first_name: 'Whisper', username: botUsername, can_join_groups: true, supports_inline_queries: true }),
    answerCallbackQuery: (p) => {
      if (state.answeredCallbacks.has(p.callback_query_id)) return err(400, 'Bad Request: query is too old and response timeout expired or query ID is invalid');
      if (p.text && p.text.length > 200) return err(400, 'Bad Request: MESSAGE_TOO_LONG');
      if (p.url && !/^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=[A-Za-z0-9_-]{1,64}$/.test(p.url)) return err(400, 'Bad Request: URL_INVALID');
      if (state.rejectUrlOnce && p.url) {
        state.rejectUrlOnce = false;
        return err(400, 'Bad Request: URL_INVALID');
      }
      state.answeredCallbacks.add(p.callback_query_id);
      return ok(true);
    },
    answerInlineQuery: (p) => {
      if (state.answeredInline.has(p.inline_query_id)) return err(400, 'Bad Request: query is too old and response timeout expired or query ID is invalid');
      const results = p.results || [];
      if (results.length > 50) return err(400, 'Bad Request: RESULTS_TOO_MUCH');
      const ids = new Set();
      for (const r of results) {
        if (!r.id || Buffer.byteLength(r.id, 'utf8') > 64) return err(400, 'Bad Request: RESULT_ID_INVALID');
        if (ids.has(r.id)) return err(400, 'Bad Request: RESULT_ID_DUPLICATE');
        ids.add(r.id);
        if (r.type !== 'article' || !r.title) return err(400, 'Bad Request: result is invalid');
        const c = checkText({ text: r.input_message_content && r.input_message_content.message_text, parse_mode: r.input_message_content && r.input_message_content.parse_mode, reply_markup: r.reply_markup });
        if (c) return c;
      }
      if (p.button) {
        if (!p.button.text || !/^[A-Za-z0-9_-]{1,64}$/.test(p.button.start_parameter || '')) return err(400, 'Bad Request: BUTTON_INVALID');
      }
      if (p.cache_time !== 0 || p.is_personal !== true) return err(400, 'test: expected cache_time 0 and is_personal true');
      state.answeredInline.add(p.inline_query_id);
      return ok(true);
    },
    sendInvoice: (p) => {
      const r = reachable(p.chat_id);
      if (r) return r;
      const bad = invoiceCheck(p);
      if (bad) return bad;
      state.invoices.push(p);
      const message_id = state.nextMessageId++;
      state.messages.set(`${p.chat_id}:${message_id}`, { text: `<invoice ${p.title}>`, markup: 'null' });
      return ok({ message_id, chat: { id: p.chat_id }, invoice: { title: p.title, currency: p.currency, total_amount: p.prices[0].amount } });
    },
    createInvoiceLink: (p) => {
      const bad = invoiceCheck(p);
      if (bad) return bad;
      state.invoices.push(p);
      return ok(`https://t.me/$invoice${state.invoices.length}`);
    },
    answerPreCheckoutQuery: (p) => {
      if (!p.pre_checkout_query_id) return err(400, 'Bad Request: QUERY_ID_INVALID');
      if (p.ok === false && !p.error_message) return err(400, 'Bad Request: ERROR_MESSAGE_EMPTY');
      state.precheckouts.push(p);
      return ok(true);
    },
    refundStarPayment: (p) => {
      if (!state.charges.has(p.telegram_payment_charge_id)) return err(400, 'Bad Request: CHARGE_ID_INVALID');
      if (state.refunded.has(p.telegram_payment_charge_id)) return err(400, 'Bad Request: CHARGE_ALREADY_REFUNDED');
      state.refunded.add(p.telegram_payment_charge_id);
      return ok(true);
    },
    getChat: (p) => {
      const c = state.chats.get(key(p.chat_id));
      return c ? ok({ ...c }) : err(400, 'Bad Request: chat not found');
    },
    getChatMember: (p) => {
      const k = key(p.chat_id);
      if (!state.chats.has(k)) return err(400, 'Bad Request: chat not found');
      if (Number(p.user_id) === botId) {
        return ok(state.botAdmin.has(k)
          ? { status: 'administrator', can_delete_messages: !state.noDelete.has(k), user: { id: botId } }
          : { status: 'left', user: { id: botId } });
      }
      if (!state.botAdmin.has(k)) return err(400, 'Bad Request: member list is inaccessible');
      // the wording the real platform uses for someone who was never in the channel
      if (state.unknownUsers.has(Number(p.user_id))) return err(400, 'Bad Request: member not found');
      const m = state.members.get(`${k}:${p.user_id}`) || { status: 'left' };
      return ok({ ...m, user: { id: Number(p.user_id) } });
    },
    sendMessage: (p) => {
      const r = reachable(p.chat_id);
      if (r) return r;
      const c = checkText(p);
      if (c) return c;
      const message_id = state.nextMessageId++;
      state.messages.set(`${p.chat_id}:${message_id}`, { text: p.text, markup: JSON.stringify(p.reply_markup || null), reply_to: p.reply_parameters ? p.reply_parameters.message_id : null });
      return ok({ message_id, chat: { id: p.chat_id }, text: p.text });
    },
    // Polls: the bot wakes itself up by stopping its own poll (tgcloud/lib/wake.js). Telegram then sends
    // a `poll` update; the e2e test delivers it (state.stoppedPolls) the way the platform would.
    sendPoll: (p) => {
      const r = reachable(p.chat_id);
      if (r) return r;
      const q = String(p.question || '');
      if (!q || q.length > 300) return err(400, 'Bad Request: poll question length must be between 1 and 300');
      const options = Array.isArray(p.options) ? p.options : [];
      if (options.length < 2 || options.length > 10) return err(400, 'Bad Request: poll must have 2-10 options');
      if (options.some((o) => !o || typeof o.text !== 'string' || !o.text || o.text.length > 100)) return err(400, 'Bad Request: poll options must be InputPollOption objects with 1-100 characters of text');
      const message_id = state.nextMessageId++;
      const poll = {
        id: String(5770000000000000000n + BigInt(message_id)), question: q, options: options.map((o) => ({ text: o.text, voter_count: 0 })),
        total_voter_count: 0, is_closed: false, is_anonymous: p.is_anonymous !== false, type: 'regular', allows_multiple_answers: false,
      };
      state.messages.set(`${p.chat_id}:${message_id}`, { text: null, markup: 'null', poll });
      return ok({ message_id, chat: { id: p.chat_id }, poll });
    },
    stopPoll: (p) => {
      const m = state.messages.get(`${p.chat_id}:${p.message_id}`);
      if (!m || !m.poll) return err(400, 'Bad Request: message with poll to stop not found');
      if (m.poll.is_closed) return err(400, 'Bad Request: poll has already been closed');
      m.poll.is_closed = true;
      state.stoppedPolls.push({ ...m.poll });
      return ok({ ...m.poll });
    },
    copyMessage: (p) => {
      const chat = Number(p.chat_id);
      if (state.rateLimitOnce.has(chat)) {
        const wait = state.rateLimitOnce.get(chat);
        state.rateLimitOnce.delete(chat);
        return err(429, `Too Many Requests: retry after ${wait}`, { retry_after: wait });
      }
      if (state.forbidden.has(chat)) return err(403, 'Forbidden: bot is not a member of the channel chat');
      if (Number(p.chat_id) > 0 && state.blocked.has(chat)) return err(403, 'Forbidden: bot was blocked by the user');
      const r = reachable(chat);
      if (r) return r;
      if (!p.from_chat_id || !p.message_id) return err(400, 'Bad Request: message to copy not found');
      if (state.uncopyable.has(`${p.from_chat_id}:${p.message_id}`)) return err(400, "Bad Request: message can't be copied");
      const m = checkMarkup(p.reply_markup);
      if (m) return err(400, `Bad Request: ${m}`);
      const message_id = state.nextMessageId++;
      state.copied.push({ chat_id: chat, from_chat_id: p.from_chat_id, message_id: p.message_id, reply_markup: p.reply_markup, new_id: message_id });
      state.messages.set(`${chat}:${message_id}`, { text: `<copy of ${p.from_chat_id}:${p.message_id}>`, markup: JSON.stringify(p.reply_markup || null) });
      return ok({ message_id });
    },
    setMessageReaction: (p) => {
      const r = reachable(p.chat_id);
      if (r) return r;
      if (!Number.isInteger(Number(p.message_id)) || Number(p.message_id) <= 0) return err(400, 'Bad Request: MESSAGE_ID_INVALID');
      if (state.goneMessages.has(`${p.chat_id}:${p.message_id}`)) return err(400, 'Bad Request: message to react not found');
      const list = Array.isArray(p.reaction) ? p.reaction : [];
      if (list.length > 1) return err(400, 'Bad Request: REACTIONS_TOO_MANY');
      if (list.some((x) => !x || x.type !== 'emoji' || !ALLOWED_REACTIONS.has(x.emoji))) return err(400, 'Bad Request: REACTION_INVALID');
      state.reactions.set(`${p.chat_id}:${p.message_id}`, list.map((x) => x.emoji));
      return ok(true);
    },
    editMessageReplyMarkup: (p) => {
      const k = `${p.chat_id}:${p.message_id}`;
      const m = state.messages.get(k);
      if (!m) return err(400, 'Bad Request: message to edit not found');
      const bad = checkMarkup(p.reply_markup);
      if (bad) return err(400, `Bad Request: ${bad}`);
      const markup = JSON.stringify(p.reply_markup || null);
      if (m.markup === markup) return err(400, 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message');
      state.messages.set(k, { ...m, markup });
      return ok(true);
    },
    deleteMessage: (p) => {
      const k = `${p.chat_id}:${p.message_id}`;
      if (!state.messages.has(k)) return err(400, 'Bad Request: message to delete not found');
      state.messages.delete(k);
      state.deleted.push(k);
      return ok(true);
    },
    editMessageText: (p) => {
      const c = checkText(p);
      if (c) return c;
      const markup = JSON.stringify(p.reply_markup || null);
      if (p.inline_message_id) {
        const m = state.inline.get(p.inline_message_id);
        if (!m) return err(400, 'Bad Request: MESSAGE_ID_INVALID');
        if (m.text === p.text && m.markup === markup) return err(400, 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message');
        state.inline.set(p.inline_message_id, { text: p.text, markup });
        return ok(true);
      }
      const k = `${p.chat_id}:${p.message_id}`;
      const m = state.messages.get(k);
      if (!m) return err(400, 'Bad Request: message to edit not found');
      if (m.text === p.text && m.markup === markup) return err(400, 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message');
      state.messages.set(k, { text: p.text, markup });
      return ok({ message_id: p.message_id, chat: { id: p.chat_id }, text: p.text });
    },
  };

  /** Minimal multipart/form-data reader: fields as strings (JSON-decoded when possible), files as uploads. */
  function parseMultipart(body, type) {
    const boundary = /boundary=([^;]+)/.exec(type)[1];
    const params = {};
    const sep = Buffer.from(`--${boundary}`);
    let pos = body.indexOf(sep);
    while (pos >= 0) {
      const next = body.indexOf(sep, pos + sep.length);
      if (next < 0) break;
      const part = body.subarray(pos + sep.length + 2, next - 2);
      const headEnd = part.indexOf('\r\n\r\n');
      const head = part.subarray(0, headEnd).toString('utf8');
      const data = part.subarray(headEnd + 4);
      const name = /name="([^"]+)"/.exec(head)[1];
      const file = /filename="([^"]*)"/.exec(head);
      if (file) {
        params[name] = `attach://${file[1]}`;
        params.__upload = { filename: file[1], type: (/Content-Type: (\S+)/i.exec(head) || [])[1], size: data.length, head: [...data.subarray(0, 4)] };
      } else {
        const v = data.toString('utf8');
        try { params[name] = JSON.parse(v); } catch { params[name] = v; }
      }
      pos = next;
    }
    return params;
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const m = req.url.match(/^\/bot([^/]+)\/(\w+)/);
      const raw = Buffer.concat(chunks);
      const type = req.headers['content-type'] || '';
      const params = type.startsWith('multipart/') ? parseMultipart(raw, type) : JSON.parse(raw.toString('utf8') || '{}');
      const method = m && m[2];
      const handler = handlers[method];
      const result = handler ? handler(params) : err(404, `Not Found: method ${method} not mocked`);
      state.calls.push({ method, params, result });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    });
  });

  return {
    state,
    addChat,
    linkChats,
    setMember: (username, userId, member) => state.members.set(`@${username.toLowerCase()}:${userId}`, member),
    /** The client posted an inline result: Telegram now has a message with that content. */
    postInline: (inlineId, result) => state.inline.set(inlineId, {
      text: result.input_message_content.message_text,
      markup: JSON.stringify(result.reply_markup || null),
    }),
    /** A message the bot sent earlier, so the test can press its buttons (edits need it to exist). */
    seedMessage: (chatId, messageId, text = '…') => state.messages.set(`${chatId}:${messageId}`, { text, markup: 'null' }),
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
