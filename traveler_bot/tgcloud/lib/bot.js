// Wanger Traveler: a fictional traveler that is in only one group at a time (docs/DESIGN.md). Users, /admin,
// forced join, broadcasts, the mother bot, the three copies and the Bot API come from the Wanger core in
// lib/core/ (generated: never edited here). The handlers call the functions at the end of this file, which
// see what the core doesn't: the bot's membership in groups, supergroup migration and anonymous admins.
import { createBot } from './core/app.js';
import { kvGet } from './core/store.js';
import * as mother from './core/mother.js';
import { migrate, newCtx, parse } from './base.js';
import { clock } from './clock.js';
import * as desk from './desk.js';
import * as groups from './groups.js';
import * as items from './items.js';
import * as role from './role.js';
import { whoAmI } from './core/peers.js';
import { texts } from './texts.js';
import { voice } from './voices.js';

async function menu(c) {
  const lit = await groups.pendingLamp(c, c.userId); // they came from a group to join the channels first
  const r = await role.role(c);
  const main = r.main ? r.me : r.username;
  const kb = [];
  if (main) kb.push([c.urlBtn(c.t('btn_add'), `https://t.me/${main}?startgroup=lamp`)]);
  kb.push([c.btn(c.t('btn_mine'), 'mine'), c.btn(c.t('btn_help'), 'help')], [c.backupBtn(), c.langBtn()]);
  const v = voice(c.lang);
  const note = lit === 'lit' || lit === 'already' ? `${c.t('lamp_lit')}\n\n` : lit === 'few' ? `${c.t('few_members')}\n\n` : '';
  return c.show('menu', `${note}${c.t('menu', { name: v.name })}${r.main ? '' : `\n\n${c.t('standby', { bot: main ? `@${main}` : '…' })}`}`, kb);
}

const STATUS = { ballot: 'st_ballot', pending: 'st_pending', approved: 'st_bag', bag: 'st_bag', shelf: 'st_shelf', frozen: 'st_pending' };
async function mine(c) {
  const list = await items.mine(c.userId);
  const lines = list.map((it, i) => `${c.num(i + 1)}. ${items.quote(it.lang, it.text)}\n${c.t(STATUS[it.status] || 'st_pending')}`);
  const kb = list.map((it, i) => [c.btn(`${c.t('btn_take_back')} ${c.num(i + 1)}`, `back:${it.id}`)]);
  return c.show('mine', `${c.t('mine_title')}\n\n${lines.join('\n\n') || c.t('mine_empty')}`, [...kb, [c.menuBtn()]]);
}
const help = (c) => c.show('help', c.t('help'), [[c.menuBtn()]]);

export const bot = createBot({
  texts,
  start: (c) => menu(c),
  commands: {
    help,
    mine,
    desk: (c) => desk.command(c),
    traveler: async (c) => c.send('diary', await groups.diaryText(c.lang), [[c.menuBtn()]]),
    diary: async (c) => c.send('diary', await groups.diaryText(c.lang), [[c.menuBtn()]]),
    shelf: help,
    settings: help,
    clue: help,
  },
  callbacks: {
    help,
    mine,
    back: async (c, [id]) => {
      const it = await items.getItem(Number(id));
      if (!it || it.authorId !== c.userId) return mine(c);
      return c.show('back_ask', `${items.quote(it.lang, it.text)}\n\n${c.t('back_ask')}`, [[c.btn(c.t('btn_take_back'), `back2:${it.id}`)], [c.btn(c.t('btn_no'), 'mine')]]);
    },
    back2: async (c, [id]) => {
      const it = await items.getItem(Number(id));
      if (it && it.authorId === c.userId) {
        await items.erase(c, it);
        await c.answer(c.t('taken_back'), true);
      }
      return mine(c);
    },
    d: (c, args) => desk.callback(c, args),
  },
  states: desk.states,
  text: (c) => menu(c),
  message: (c) => menu(c),
  group: (c, msg) => groups.message(c, msg),
  otherCallback: (c, q) => groups.callback(c, q),
});

// ---------- the handlers ----------

const isGroup = (chat) => !!chat && (chat.type === 'group' || chat.type === 'supergroup');

/** The update's own work, then whatever the clock has due. */
async function withClock(fn) {
  const c = newCtx();
  let r;
  try {
    r = await fn(c);
  } catch (err) {
    console.error('update failed:', err);
    await mother.reportError('traveler update', err);
    r = { error: true };
  }
  const steps = await clock(c);
  return { ...(r || {}), trace: [...((r && r.trace) || []), ...c.trace], clock: steps };
}

export const onMessage = (msg) => withClock(async (c) => {
  if (msg && isGroup(msg.chat)) {
    if (msg.migrate_to_chat_id) return migrate(msg.chat.id, msg.migrate_to_chat_id);
    if (msg.migrate_from_chat_id) return migrate(msg.migrate_from_chat_id, msg.chat.id);
    if (!parse(await kvGet('me'), null)) await whoAmI(c);
    // An anonymous admin writes as @GroupAnonymousBot, which the core ignores like any bot.
    if (msg.from && msg.from.is_bot && msg.sender_chat && msg.sender_chat.id === msg.chat.id && typeof msg.text === 'string' && msg.text.startsWith('/')) {
      return bot.message({ ...msg, from: { ...msg.from, is_bot: false } });
    }
  }
  return bot.message(msg);
});
export const onCallback = (q) => withClock(() => bot.callback_query(q));
export const onMember = (u) => withClock((c) => (u && isGroup(u.chat) ? groups.member(c, u) : bot.my_chat_member(u)));
export const onChannelPost = (post) => withClock(async () => ((await role.onPost(post)) ? { register: true } : bot.channel_post(post)));
