// A strict stand-in for the Telegram Bot API, enough to drive a core bot end to end. A method it doesn't
// know answers 404, so a test fails loudly instead of passing on a call nobody checked.
import { Buffer } from 'node:buffer';
import http from 'node:http';

export function createMockTelegram({ botId = 7000000001, botUsername = 'core_test_bot' } = {}) {
  const state = {
    calls: [],
    nextMessageId: 1000,
    chats: new Map(), // '@name' (lowercase) -> { id, title, username, type }
    botAdmin: new Set(), // chat keys where the bot is an admin
    members: new Map(), // `${chatKey}:${userId}` -> ChatMember fields ({ status, is_member })
    unknownUsers: new Set(), // user ids Telegram doesn't know ("user not found")
    blocked: new Set(), // private chats that blocked the bot
    rateLimitOnce: new Set(), // chat ids whose next copyMessage gets a 429
    failOnce: new Map(), // method -> { error_code, description } for its next call
  };

  const key = (chatId) => {
    const s = String(chatId);
    if (s.startsWith('@')) return s.toLowerCase();
    for (const [k, c] of state.chats) if (String(c.id) === s) return k;
    return s;
  };

  /** A channel (or group) the bot can see; admin: whether the bot is an admin there. */
  function addChat(username, { title, admin = true, type = 'channel', id } = {}) {
    const k = `@${username.toLowerCase()}`;
    const chat = { id: id || -1001000000000 - state.chats.size - 1, title: title || username, username, type };
    state.chats.set(k, chat);
    if (admin) state.botAdmin.add(k);
    return chat;
  }

  const ok = (result) => ({ ok: true, result });
  const err = (code, description, parameters) => ({ ok: false, error_code: code, description, ...(parameters ? { parameters } : {}) });
  const isPrivate = (id) => Number(id) > 0;

  const handlers = {
    getMe: () => ok({ id: botId, is_bot: true, first_name: 'Core Test Bot', username: botUsername }),
    answerCallbackQuery: () => ok(true),
    answerInlineQuery: () => ok(true),
    getChat: (p) => {
      const c = state.chats.get(key(p.chat_id));
      return c ? ok({ ...c }) : err(400, 'Bad Request: chat not found');
    },
    getChatMember: (p) => {
      const k = key(p.chat_id);
      if (!state.chats.has(k)) return err(400, 'Bad Request: chat not found');
      if (Number(p.user_id) === botId) return ok({ status: state.botAdmin.has(k) ? 'administrator' : 'left', user: { id: botId } });
      if (!state.botAdmin.has(k)) return err(400, 'Bad Request: member list is inaccessible');
      if (state.unknownUsers.has(Number(p.user_id))) return err(400, 'Bad Request: user not found');
      const m = state.members.get(`${k}:${p.user_id}`) || { status: 'left' };
      return ok({ ...m, user: { id: Number(p.user_id) } });
    },
    sendMessage: (p) => {
      if (isPrivate(p.chat_id) && state.blocked.has(Number(p.chat_id))) return err(403, 'Forbidden: bot was blocked by the user');
      if (typeof p.text !== 'string' || !p.text.length) return err(400, 'Bad Request: message text is empty');
      if (p.text.length > 4096) return err(400, 'Bad Request: message is too long');
      return ok({ message_id: state.nextMessageId++, chat: { id: p.chat_id }, date: 0, text: p.text });
    },
    editMessageText: (p) => {
      if (typeof p.text !== 'string' || !p.text.length) return err(400, 'Bad Request: message text is empty');
      for (const c of state.chats.values()) if (Number(c.id) === Number(p.chat_id) && c.pinned_message && c.pinned_message.message_id === Number(p.message_id)) c.pinned_message.text = p.text;
      return ok({ message_id: p.message_id, chat: { id: p.chat_id }, date: 0, text: p.text });
    },
    copyMessage: (p) => {
      const chat = Number(p.chat_id);
      if (state.rateLimitOnce.delete(chat)) return err(429, 'Too Many Requests: retry after 3', { retry_after: 3 });
      if (state.blocked.has(chat)) return err(403, 'Forbidden: bot was blocked by the user');
      if (state.unknownUsers.has(chat)) return err(400, 'Bad Request: chat not found');
      return ok({ message_id: state.nextMessageId++ });
    },
    deleteMessage: () => ok(true),
    getChatMemberCount: (p) => {
      const c = state.chats.get(key(p.chat_id));
      return c ? ok(c.members ?? 100) : err(400, 'Bad Request: chat not found');
    },
    // Pinning, as a later getChat of that chat shows it (a chat without a username is found by its id).
    pinChatMessage: (p) => {
      const c = state.chats.get(key(p.chat_id));
      if (!c) return err(400, 'Bad Request: chat not found');
      const sent = state.calls.find((x) => x.method === 'sendMessage' && x.result.ok && x.result.result.message_id === Number(p.message_id));
      c.pinned_message = { message_id: Number(p.message_id), text: sent ? sent.params.text : '' };
      return ok(true);
    },
    sendDocument: (p) => (isPrivate(p.chat_id) && state.blocked.has(Number(p.chat_id))
      ? err(403, 'Forbidden: bot was blocked by the user')
      : ok({ message_id: state.nextMessageId++, chat: { id: p.chat_id }, document: { file_id: `file${state.nextMessageId}` } })),
  };

  /** The fields of an upload; a file comes out as { name, text }. */
  function parseMultipart(body) {
    const text = body.toString('utf8');
    const boundary = text.slice(0, text.indexOf('\r\n'));
    const out = {};
    for (const part of text.split(boundary).slice(1, -1)) {
      const i = part.indexOf('\r\n\r\n');
      const head = part.slice(0, i);
      const value = part.slice(i + 4, -2);
      const file = /filename="([^"]*)"/.exec(head);
      out[/name="([^"]*)"/.exec(head)[1]] = file ? { name: file[1], text: value } : value;
    }
    return out;
  }

  // HTML the bot sends must be well-formed for parse_mode HTML: only Telegram's tags, all closed.
  const TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'a', 'code', 'pre', 'blockquote', 'tg-spoiler', 'span', 'tg-emoji']);
  function htmlProblem(text) {
    const stack = [];
    const re = /<(\/?)([a-zA-Z-]+)[^>]*>|&(?!amp;|lt;|gt;|quot;|#\d+;)|<(?![a-zA-Z/])/g;
    let m;
    while ((m = re.exec(text))) {
      if (!m[2]) return `unescaped ${m[0]} at ${m.index}`;
      const tag = m[2].toLowerCase();
      if (!TAGS.has(tag)) return `unsupported tag <${tag}>`;
      if (m[1]) {
        if (stack.pop() !== tag) return `misnested </${tag}>`;
      } else stack.push(tag);
    }
    return stack.length ? `unclosed <${stack.pop()}>` : null;
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const m = req.url.match(/^\/bot([^/]+)\/(\w+)/);
      const body = Buffer.concat(chunks);
      const params = /^multipart/.test(req.headers['content-type'] || '') ? parseMultipart(body) : JSON.parse(body.toString('utf8') || '{}');
      const method = m && m[2];
      let result;
      const forced = state.failOnce.get(method);
      if (forced) {
        state.failOnce.delete(method);
        result = { ok: false, ...forced };
      } else if (params.parse_mode === 'HTML' && typeof params.text === 'string' && htmlProblem(params.text)) {
        result = err(400, `Bad Request: can't parse entities: ${htmlProblem(params.text)}`);
      } else {
        const handler = handlers[method];
        result = handler ? handler(params) : err(404, `Not Found: method ${method} is not mocked`);
      }
      state.calls.push({ method, params, result });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    });
  });

  return {
    state,
    botId,
    addChat,
    /** Adds (or replaces) a Bot API method: fn(params) gives ok(result) or err(code, description, parameters). */
    on: (method, fn) => { handlers[method] = fn; },
    ok,
    err,
    setMember: (username, userId, member) => state.members.set(`@${username.toLowerCase()}:${userId}`, member),
    join: (username, userId) => state.members.set(`@${username.toLowerCase()}:${userId}`, { status: 'member' }),
    leave: (username, userId) => state.members.set(`@${username.toLowerCase()}:${userId}`, { status: 'left' }),
    /** The next call of `method` fails with this error ({ error_code, description, parameters }). */
    failNext: (method, error) => state.failOnce.set(method, error),
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
