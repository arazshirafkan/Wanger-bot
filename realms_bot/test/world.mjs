// Groups for the game's tests: Telegram groups with members and admins on top of the core's test kit
// (test/core/), driven through the bot's real handlers.
import { callsOf, createHarness, lastScreen, screens, toast } from './core/harness.mjs';
import { db, sql } from './core/sdk/db.mjs';

export { callsOf, db, lastScreen, screens, sql, toast };

export async function createWorld() {
  const h = await createHarness(new URL('..', import.meta.url));
  const groups = new Map(); // chat id -> { members: Map(user id -> status), kicked }
  const { tg } = h;
  const { ok, err } = tg;
  const base = (id) => groups.get(Number(id));
  const channelMember = {};
  let polls = 0;
  tg.on('getChatMember', (p) => {
    const g = base(p.chat_id);
    if (!g) return channelMember.fn ? channelMember.fn(p) : err(400, 'Bad Request: chat not found');
    if (g.kicked) return err(403, 'Forbidden: bot was kicked from the supergroup chat');
    const status = g.members.get(Number(p.user_id));
    return status ? ok({ status, user: { id: Number(p.user_id), first_name: `U${p.user_id}` } }) : err(400, 'Bad Request: member not found');
  });
  tg.on('getChatMemberCount', (p) => (base(p.chat_id) ? ok(base(p.chat_id).count || base(p.chat_id).members.size + 1) : err(400, 'Bad Request: chat not found')));
  tg.on('getChatAdministrators', (p) => ok([...base(p.chat_id).members].filter(([, s]) => s !== 'member').map(([id, status]) => ({ status, user: { id } }))));
  const slow = new Map(); // chat id -> errors the next messages get
  tg.on('sendMessage', (p) => {
    const id = Number(p.chat_id);
    const g = base(id);
    const queue = slow.get(id);
    if (queue && queue.length) return queue.shift();
    if (g && g.kicked) return err(403, 'Forbidden: bot was kicked from the supergroup chat');
    if (id > 0 && tg.state.blocked.has(id)) return err(403, 'Forbidden: bot was blocked by the user');
    if (!p.text || p.text.length > 4096) return err(400, 'Bad Request: message is too long');
    return ok({ message_id: tg.state.nextMessageId++, chat: { id }, text: p.text });
  });
  tg.on('sendPoll', (p) => { polls += 1; return ok({ message_id: tg.state.nextMessageId++, chat: { id: p.chat_id }, poll: { id: `poll${polls}` } }); });
  tg.on('editMessageReplyMarkup', (p) => ok({ message_id: p.message_id }));
  tg.on('stopPoll', () => ok({ id: `poll${polls}`, is_closed: true }));

  let mid = 1;
  let cq = 1;
  const from = (id, lang = 'fa') => ({ id, is_bot: false, first_name: `U${id}`, language_code: lang });

  function group(id, { admin, members = [], lang = 'fa', count } = {}) {
    const g = { members: new Map([[admin, 'administrator'], ...members.map((m) => [m, 'member'])]), kicked: false, count };
    groups.set(id, g);
    let last = 900;
    const api = {
      id,
      g,
      lang,
      get chat() { return { id: api.id, type: 'supergroup', title: `G${id}` }; },
      remember(out) { for (const c of out.calls) if (c.method === 'sendMessage' && c.result.ok && Number(c.params.chat_id) === api.id) last = c.result.result.message_id; return out; },
      say: async (user, text, extra = {}) => api.remember(await h.run('message', { message_id: mid++, from: from(user, lang), chat: api.chat, date: h.nowSec(), text, ...extra })),
      press: async (user, data, message = last) => api.remember(await h.run('callback_query', { id: `g${cq++}`, from: from(user, lang), data, message: { message_id: message, chat: api.chat, date: h.nowSec() } })),
      member: async (status, by = admin) => {
        const old = g.kicked ? 'left' : g.here ? 'member' : 'left';
        g.kicked = status === 'kicked' || status === 'left';
        g.here = !g.kicked;
        return api.remember(await h.run('my_chat_member', { chat: api.chat, from: from(by, lang), date: h.nowSec(), old_chat_member: { status: old }, new_chat_member: { status } }));
      },
      /** Telegram makes the group a supergroup: a new id, two service messages. */
      upgrade: async (to, { anonymous = false } = {}) => {
        const old = api.id;
        const who = anonymous ? { id: 777, is_bot: true, first_name: 'Group' } : from(admin);
        const bye = { message_id: mid++, from: who, chat: { id: old, type: 'group' }, migrate_to_chat_id: to };
        const hi = { message_id: mid++, from: who, chat: { id: to, type: 'supergroup' }, migrate_from_chat_id: old };
        groups.delete(old);
        groups.set(to, g);
        api.id = to;
        await h.run('message', bye);
        await h.run('message', hi);
      },
      country: () => db.get(sql`SELECT * FROM r_countries WHERE chat_id = ${api.id}`),
      /** Founds the country: its admin, then its first citizens. */
      found: async (name) => {
        await api.member('member');
        await api.press(admin, 'new');
        if (name) await api.say(admin, `/name ${name}`);
        await api.press(admin, 'okc');
        let out;
        for (const m of g.members.keys()) out = await api.press(m, 'cit');
        return out;
      },
    };
    return api;
  }
  /** `n` ready countries of five people each, ids from `at`. */
  async function many(n, { at = 1, people = 5 } = {}) {
    const out = [];
    for (let i = 0; i < n; i += 1) {
      const u = (at + i) * 1000;
      const g = group(-(1000 + at + i), { admin: u, members: Array.from({ length: people - 1 }, (_, k) => u + k + 1) });
      await g.found(`Land ${String.fromCharCode(65 + ((at + i) % 26))}${String.fromCharCode(97 + Math.floor((at + i) / 26))}`);
      out.push(g);
    }
    return out;
  }
  return { ...h, group, groups, many, slow, channelMember, from };
}

/** A tiny test runner: scenarios share one database and run in order. */
export function runner() {
  const results = [];
  const errors = [];
  console.error = (...a) => errors.push(a.map((x) => (x && x.stack) || String(x)).join(' '));
  console.warn = () => {};
  return {
    errors,
    async scenario(name, fn) {
      const before = errors.length;
      try {
        await fn();
        if (errors.length > before) throw new Error(`unexpected console.error: ${errors.slice(before).join(' | ')}`);
        results.push({ name });
      } catch (e) {
        results.push({ name, e });
      }
    },
    finish() {
      for (const r of results) console.log(`${r.e ? '✗' : '✓'} ${r.name}${r.e ? `\n    ${String(r.e.stack || r.e).split('\n').slice(0, 9).join('\n    ')}` : ''}`);
      const bad = results.filter((r) => r.e).length;
      console.log(`\n${results.length - bad}/${results.length} scenarios passed`);
      process.exit(bad ? 1 : 0);
    },
  };
}
