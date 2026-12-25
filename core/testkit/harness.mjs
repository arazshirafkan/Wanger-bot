// Drives a core bot end to end in Node: its real handlers (tgcloud/handlers/*.js) run against the SDK
// emulator (test/core/sdk: node:sqlite + a Bot API client) and the strict mock Bot API (mock-telegram.mjs),
// in a bare V8-like global scope, with a clock the test moves. Run the tests with
//   node --no-warnings --import ./test/core/sdk/register.mjs test/e2e.mjs
// so `import … from 'sdk'` resolves to the emulator.
import { createMockTelegram } from './mock-telegram.mjs';
import fs from 'node:fs';
import { setupDatabase } from './sdk/db.mjs';
import { known, queue } from './sdk/tasks.mjs';

// Telegram runs modules in a bare V8 isolate: ECMAScript built-ins, `console` and the `sdk` only.
const WEB_GLOBALS = ['TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'Blob', 'File', 'FormData', 'Headers', 'Request',
  'Response', 'fetch', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'setImmediate', 'queueMicrotask',
  'structuredClone', 'atob', 'btoa', 'crypto', 'AbortController', 'AbortSignal', 'Buffer', 'performance', 'navigator'];

/**
 * Starts the mock Bot API, creates the bot's tables (what `npx tgcloud migrate` does) and loads its handlers.
 * botDir: the bot's folder as a file URL ending in "/" (new URL('..', import.meta.url) from test/e2e.mjs).
 */
export async function createHarness(botDir, { botId = 7000000001, start = Date.UTC(2026, 11, 1, 8, 0), bare = true, copy = 1 } = {}) {
  const KINDS = ['message', 'callback_query', 'channel_post', 'my_chat_member', 'inline_query', 'chosen_inline_result', 'poll'];
  const paths = {
    schema: new URL('tgcloud/schema.js', botDir).href,
    mother: new URL('tgcloud/lib/core/mother.js', botDir).href,
    config: new URL('tgcloud/lib/config.js', botDir).href,
    instances: new URL('tgcloud/lib/core/instances.js', botDir).href,
  };
  // The mock Bot API is this bot's copy number `copy` (bot.json "instances"): getMe answers with its username.
  const { INSTANCES } = await import(paths.instances);
  const tg = createMockTelegram({ botId, botUsername: INSTANCES[copy - 1] || 'core_test_bot' });
  process.env.TG_MOCK_URL = `http://127.0.0.1:${await tg.listen()}`;
  for (const kind of KINDS) paths[kind] = new URL(`tgcloud/handlers/${kind}.js`, botDir).href; // before the web globals go
  const schema = await import(paths.schema);
  setupDatabase(schema);
  const tasksDir = new URL('tgcloud/tasks/', botDir);
  const taskPaths = {};
  if (fs.existsSync(tasksDir)) for (const f of fs.readdirSync(tasksDir)) if (f.endsWith('.js')) taskPaths[f.slice(0, -3)] = new URL(f, tasksDir).href;
  for (const name of Object.keys(taskPaths)) known.add(name);
  if (bare) for (const name of WEB_GLOBALS) delete globalThis[name];

  let clock = start;
  Date.now = () => clock;
  const nowSec = () => Math.floor(clock / 1000);

  const load = async (kind) => {
    try {
      return (await import(paths[kind])).default;
    } catch (err) {
      if (err && err.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes(`handlers/${kind}.js`)) return null;
      throw err;
    }
  };
  const handlers = {};
  for (const kind of KINDS) handlers[kind] = await load(kind);
  const mother = await import(paths.mother);
  const config = await import(paths.config);

  // Posts in the mother bot's hub channel are kept apart: every scenario sees only what the users get.
  const isHub = (call) => !!mother.HUB_CHAT && Number(call.params && call.params.chat_id) === Number(mother.HUB_CHAT);
  let mark = 0;
  let messageId = 1;
  let updateId = 1;

  /** Calls since the last look (hub posts left out). */
  function since() {
    const calls = tg.state.calls.slice(mark).filter((c) => !isHub(c));
    mark = tg.state.calls.length;
    return calls;
  }

  async function run(kind, payload) {
    if (!handlers[kind]) throw new Error(`the bot has no tgcloud/handlers/${kind}.js`);
    since();
    const result = await handlers[kind](payload, { update: { update_id: updateId++, [kind]: payload } });
    return { result, calls: since() };
  }

  function user(id, { firstName = `User${id}`, languageCode = 'fa', username } = {}) {
    const from = { id, is_bot: false, first_name: firstName, language_code: languageCode, ...(username ? { username } : {}) };
    const chat = { id, type: 'private', first_name: firstName };
    let lastBotMessage = 500;
    let lastText = '.';
    const remember = (out) => {
      for (const c of out.calls) {
        if ((c.method !== 'sendMessage' && c.method !== 'editMessageText') || !c.result.ok || Number(c.params.chat_id) !== id) continue;
        lastBotMessage = c.method === 'sendMessage' ? c.result.result.message_id : Number(c.params.message_id);
        lastText = plainText(c.params.text);
      }
      return out;
    };
    return {
      id,
      from,
      /** The user sends a text (or a message with other fields: { photo: [...] }, { text: undefined, ... }). */
      async send(text, extra = {}) {
        const message = { message_id: messageId++, from, chat, date: nowSec(), text, ...extra };
        if (message.text === undefined) delete message.text;
        return remember(await run('message', message));
      },
      /** The user presses a button with this callback_data on the bot's last message to them. */
      async press(data, { messageIdOverride, chatType = 'private', text = lastText } = {}) {
        const query = {
          id: `cq${updateId}`,
          from,
          chat_instance: '42',
          data,
          message: { message_id: messageIdOverride || lastBotMessage, date: nowSec() - 5, chat: chatType === 'private' ? chat : { id: -100777, type: chatType }, text },
        };
        return remember(await run('callback_query', query));
      },
      async inline(queryText, offset = '') {
        return run('inline_query', { id: `iq${updateId}`, from, query: queryText, offset });
      },
      /** The user blocks (or unblocks) the bot: Telegram sends my_chat_member and refuses messages. */
      async block() {
        tg.state.blocked.add(id);
        return run('my_chat_member', { chat, from, date: nowSec(), old_chat_member: { status: 'member', user: { id: botId } }, new_chat_member: { status: 'kicked', user: { id: botId } } });
      },
      async unblock() {
        tg.state.blocked.delete(id);
        return run('my_chat_member', { chat, from, date: nowSec(), old_chat_member: { status: 'kicked', user: { id: botId } }, new_chat_member: { status: 'member', user: { id: botId } } });
      },
    };
  }

  const hubPost = (text) => run('channel_post', { message_id: messageId++, chat: { id: mother.HUB_CHAT, type: 'channel', title: 'Bot hub' }, date: nowSec(), text });
  const hub = {
    /** The mother bot posts to this bot in the hub: kind 'cfg' (with d.join = channels), 'ban', 'unban', ... */
    async post(kind, d, to = mother.BOT_KEY) {
      return hubPost(`#wg1 ${JSON.stringify({ b: 'mother', k: kind, to, t: nowSec(), d })}`);
    },
    /** Another copy of this bot posts in the hub (peers.js): kind 'set' (d = { v, join, ch }) or 'ask'. */
    async peer(kind, d = {}, { b = mother.BOT_KEY, from = 'other_copy_bot' } = {}) {
      return hubPost(`#wc1 ${JSON.stringify({ b, k: kind, from, t: nowSec(), d })}`);
    },
    /** What this copy posted for its other copies: [{ k, d, from }], optionally of one kind. */
    peers(kind) {
      return tg.state.calls
        .filter((c) => isHub(c) && c.method === 'sendMessage' && c.result.ok && String(c.params.text).startsWith('#wc1 '))
        .map((c) => JSON.parse(String(c.params.text).slice(5)))
        .filter((doc) => !kind || doc.k === kind);
    },
    /** What this bot posted to the hub: [{ k, d }], optionally of one kind. */
    sent(kind) {
      return tg.state.calls
        .filter((c) => isHub(c) && c.method === 'sendMessage' && String(c.params.text).startsWith('#wg1 '))
        .map((c) => JSON.parse(String(c.params.text).slice(5)))
        .filter((doc) => !kind || doc.k === kind);
    },
  };

  return {
    tg,
    hub,
    mother,
    config,
    instances: INSTANCES,
    handlers,
    user,
    run,
    since,
    nowSec,
    /** Runs the queued tasks that are due now (one round, at most `max`); returns their names and the calls. */
    async runTasks(max = 20) {
      since();
      const ran = [];
      const due = queue.filter((q) => q.runAt <= nowSec()).slice(0, max);
      for (const q of due) {
        queue.splice(queue.indexOf(q), 1);
        await (await import(taskPaths[q.name])).default(q.input, { task: { name: q.name, enqueued_at: q.enqueuedAt, run_at: q.runAt } });
        ran.push(q.name);
      }
      return { ran, calls: since() };
    },
    queue,
    /** Moves the clock forward. */
    advance(seconds) {
      clock += seconds * 1000;
    },
    close: () => tg.close(),
  };
}

/** A message's text as Telegram gives it back: without the HTML tags. */
const plainText = (html) => String(html).replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"');

// ---------- reading what the bot did ----------

/** Text and buttons of the messages sent or edited, in order: [{ method, chat, text, buttons: [[label]], data: [[cb]] }]. */
export function screens(calls) {
  return calls
    .filter((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && c.result.ok)
    .map((c) => {
      const rows = (c.params.reply_markup && c.params.reply_markup.inline_keyboard) || [];
      return {
        method: c.method,
        chat: Number(c.params.chat_id),
        text: c.params.text,
        buttons: rows.map((r) => r.map((b) => b.text)),
        data: rows.map((r) => r.map((b) => b.callback_data || b.url)),
      };
    });
}

/** The last screen in these calls (throws if there is none). */
export function lastScreen(calls) {
  const all = screens(calls);
  if (!all.length) throw new Error(`no message was sent or edited; calls: ${calls.map((c) => c.method).join(', ') || 'none'}`);
  return all[all.length - 1];
}

/** Every callback_data / url on a screen, flattened. */
export const allData = (screen) => screen.data.flat();

/** The alert or toast of the button press in these calls ('' if none). */
export function toast(calls) {
  const a = calls.find((c) => c.method === 'answerCallbackQuery');
  return (a && a.params.text) || '';
}

/** Calls of one method. */
export const callsOf = (calls, method) => calls.filter((c) => c.method === method);
