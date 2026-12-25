// The Wanger core: one createBot() call gives a bot its handlers with the order every Wanger bot follows.
//
// For every private message and button press:
//   load the user (created on first contact) -> the mother bot's gate (its ban, maintenance and slow mode;
//   owners pass) -> the owner panel (/admin and its inputs, owners only) -> forced join (everyone but the
//   owners) -> the bot's own feature -> activity counted for the mother bot. A thrown error is reported to
//   the mother bot and the user gets a friendly message (owners also see the technical reason).
// Channel posts go to the bot's other copies (peers.js) and the mother bot's hub reader first; a user who
// blocks the bot is marked and reported. The core also answers /lang (13 languages), /backup (the bot's
// other copies), /cancel and /admin itself.
//
// The bot describes only its features (see the template's tgcloud/lib/bot.js):
//   createBot({
//     texts: { fa: {...}, en: {...} },       // its texts; a core key overrides the core's text
//     start(c, arg),                         // /start (arg = the deep-link payload) and the main menu
//     commands: { help(c, arg, message) },   // other /commands
//     callbacks: { pick(c, args, query) },   // callback_data "pick" or "pick:a:b" (args = ['a', 'b'])
//     states: { title(c, message, data) },   // what the user sends after c.ask('title', data)
//     text(c, text, message),                // other text messages
//     message(c, message),                   // other messages (photos, files, ...)
//     inline(c, query),                      // inline queries (handlers/inline_query.js)
//     group(c, message),                     // messages in groups (default: ignored)
//     otherCallback(c, query),               // buttons on group or inline messages (default: just answered)
//     channelPost(post, c),                     // channel posts that aren't the mother bot's
//     open: ['delete_me'],                   // commands and callbacks that work before forced join (privacy)
//     panel(c),                              // extra button rows for the owner panel (/admin)
//     after(c),                              // after each served private update (small background work)
//   })
// Names starting with "~" (callback_data, states) belong to the core; createBot refuses them.
import * as config from '../config.js';
import * as admin from './admin.js';
import * as mother from './mother.js';
import * as peers from './peers.js';
import * as store from './store.js';
import { addTexts, dir, langPicker, LANGS, pickLang, t } from './i18n.js';
import { checkJoin, isOwner, joinScreen } from './join.js';
import { charLength, esc, normalize, num, parseCommand, short } from './text.js';
import { answer, btn, call, describeError, send, show, urlBtn } from './tg.js';

export const CORE_VERSION = admin.CORE_VERSION;

const STATE_TTL_SEC = Math.max(60, Number(config.STATE_TTL_SEC) || 30 * 60);
const own = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] === 'function';

/** The per-update context: who, where, in which language, the trace, and short helpers for the bot. */
function context({ userId, chatId, firstName = '', messageId = null, callbackId = null, lang }) {
  const c = {
    userId,
    chatId,
    firstName,
    messageId,
    callbackId,
    lang: lang || pickLang(null, null),
    isOwner: isOwner(userId),
    user: null,
    isNew: false,
    answered: false,
    trace: [],
  };
  c.t = (key, vars) => t(c.lang, key, vars);
  c.num = (v) => num(c.lang, v);
  c.esc = esc;
  c.short = short;
  c.normalize = normalize;
  c.charLength = charLength;
  c.btn = btn;
  c.urlBtn = urlBtn;
  c.call = (method, params, view) => call(c, method, params, view);
  c.send = (view, text, kb, chat) => send(c, view, text, kb, chat);
  c.show = (view, text, kb) => show(c, view, text, kb);
  c.answer = (text, alert) => answer(c, text, alert);
  /** Waits for the user's next message: states[name](c, message, data) gets it. */
  c.ask = (name, data = {}) => {
    if (String(name).startsWith('~')) throw new Error(`state names starting with "~" belong to the core: ${name}`);
    return store.setState(c.userId, name, data);
  };
  c.clear = () => store.clearState(c.userId);
  /** Erases the core's rows about this user (/delete_me); this update isn't counted afterwards either. */
  c.forgetUser = async () => {
    await store.forgetUser(c.userId);
    c.forgotten = true;
  };
  c.dir = (text) => dir(c.lang, text);
  c.menuBtn = () => btn(t(c.lang, 'btn_menu'), '~m');
  c.langBtn = () => btn(t(c.lang, 'btn_lang'), '~L');
  c.backupBtn = () => btn(t(c.lang, 'btn_backups'), '~bk');
  c.kv = { get: store.kvGet, set: store.kvSet, add: store.kvAdd, claim: store.kvClaim };
  return c;
}

const done = (c, extra) => ({ trace: c.trace, ...(extra || {}) });

/** Users only see the friendly text; owners also get the technical reason, to diagnose from Telegram. */
async function failed(c, where, err) {
  console.error(`${where} failed:`, err);
  await mother.reportError(where, err);
  const details = dir(c.lang, `${t(c.lang, 'error_details')}\n<code>${esc(short(describeError(err), 300))}</code>`);
  if (c.callbackId && !c.answered) {
    await c.answer(t(c.lang, 'error'), true);
    if (c.isOwner) await c.send('error', details);
  } else {
    await c.send('error', c.isOwner ? `${t(c.lang, 'error')}\n\n${details}` : t(c.lang, 'error'));
  }
}

/** Loads the user and asks the mother bot's gate. False (and the user is told why) when they must wait. */
async function admit(c, from) {
  const { user, isNew } = await store.touchUser(from);
  c.user = user;
  c.isNew = isNew;
  c.lang = pickLang(user.lang, from.language_code);
  const gate = await mother.gate(from.id, { admin: c.isOwner });
  if (gate.ok) return true;
  const say = await gateText(c.lang, gate);
  if (c.callbackId) await c.answer(say.plain, true);
  else await c.send('mother_gate', say.html);
  return false;
}

/** Why the mother bot's gate stopped the user, in their language; the owner's own words when they wrote some. */
async function gateText(lang, gate) {
  let cfg = null;
  if (gate.reason !== 'ban') cfg = await mother.config();
  if (cfg && cfg.msg) return { plain: gate.text, html: esc(gate.text) };
  let s = null;
  if (gate.reason === 'ban') s = t(lang, 'gate_ban');
  else if (gate.reason === 'closed') s = t(lang, 'gate_closed');
  else if (gate.reason === 'slow') s = t(lang, 'gate_slow', { n: num(lang, Math.max(5, Number(cfg && cfg.slow) || 30)) });
  return s ? { plain: s, html: s } : { plain: gate.text, html: esc(gate.text) };
}

async function showBackups(c) {
  const others = await peers.backups(c);
  const kb = others.map((u) => [urlBtn(`🤖 @${u}`, `https://t.me/${u}?start=backup`)]);
  kb.push([c.menuBtn()]);
  return c.show('backups', `${t(c.lang, 'bk_title')}\n\n${t(c.lang, others.length ? 'bk_text' : 'bk_none')}`, kb);
}

function showLanguages(c) {
  const p = langPicker(c.lang);
  p.kb.push([c.menuBtn()]);
  return c.show('languages', p.text, p.kb);
}

/** Forced join for everyone but the owners; shows the join screen and returns false while it's missing. */
async function joined(c) {
  if (c.isOwner) return true;
  const join = await checkJoin(c, c.userId);
  if (join.ok) return true;
  const screen = joinScreen(c.lang, join.missing);
  await c.show('join', screen.text, screen.kb);
  if (c.callbackId) await c.answer(t(c.lang, 'join_still'));
  return false;
}

export function createBot(spec) {
  if (!spec || typeof spec.start !== 'function') throw new Error('createBot: start(c, arg) is required');
  for (const group of ['callbacks', 'states', 'commands']) {
    for (const name of Object.keys(spec[group] || {})) {
      if (name.startsWith('~') || name.includes(':')) throw new Error(`createBot: ${group}.${name}: names may not start with "~" or contain ":"`);
    }
  }
  addTexts(spec.texts);
  const isOpen = (name) => Array.isArray(spec.open) && spec.open.includes(name);

  /** What follows every served private update: the bot's own background work, the mother bot, the copies. */
  async function finish(c) {
    if (typeof spec.after === 'function' && !c.forgotten) {
      try {
        await spec.after(c);
      } catch (err) {
        console.error('after failed:', err);
        await mother.reportError('after', err);
      }
    }
    if (!c.forgotten) await mother.track(c.userId, c.isNew);
    await peers.keepInSync(c);
  }

  async function start(c, arg = '') {
    return spec.start(c, arg);
  }

  async function runCommand(c, cmd, message) {
    if (cmd.name === 'start') return start(c, cmd.arg);
    if (own(spec.commands, cmd.name)) return spec.commands[cmd.name](c, cmd.arg, message);
    if (cmd.name === 'cancel') return c.send('cancelled', t(c.lang, 'cancelled'), [[c.menuBtn()]]);
    if (cmd.name === 'lang' || cmd.name === 'language') return showLanguages(c);
    if (cmd.name === 'backup' || cmd.name === 'backups') return showBackups(c);
    return c.send('unknown_command', t(c.lang, 'unknown_command'), [[c.menuBtn()]]);
  }

  async function setLanguage(c, lang) {
    await store.setLang(c.userId, lang);
    c.lang = lang;
  }

  // ---------- handlers/message ----------
  async function message(msg) {
    const from = msg && msg.from;
    if (!from || from.is_bot || !msg.chat) return { ignored: true };
    if (msg.chat.type !== 'private') return groupMessage(msg);
    const c = context({ userId: from.id, chatId: msg.chat.id, firstName: from.first_name || '' });
    let served = false;
    try {
      if (!(await admit(c, from))) return done(c);
      served = true;
      const text = typeof msg.text === 'string' ? msg.text : null;
      const cmd = parseCommand(text);
      let state = await store.getState(from.id);
      if (state && store.nowSec() - state.at > STATE_TTL_SEC) {
        await store.clearState(from.id);
        state = null;
      }
      if (c.isOwner && cmd && cmd.name === 'admin') {
        if (state) await store.clearState(from.id);
        if (typeof spec.panel === 'function') c.panelRows = () => spec.panel(c);
        await admin.showPanel(c);
        return done(c);
      }
      if (state && state.name.startsWith('~')) {
        if (!cmd && c.isOwner && (await admin.onInput(c, state, msg))) return done(c);
        await store.clearState(from.id); // a command, or someone who is no longer an owner: drop the panel's input
        state = null;
      }
      if (!(cmd && isOpen(cmd.name)) && !(await joined(c))) return done(c);
      if (cmd) {
        if (state) await store.clearState(from.id);
        await runCommand(c, cmd, msg);
      } else if (state && own(spec.states, state.name)) {
        await spec.states[state.name](c, msg, state.data);
      } else {
        if (state) await store.clearState(from.id); // a state this version of the bot doesn't know
        if (text !== null && typeof spec.text === 'function') await spec.text(c, text, msg);
        else if (typeof spec.message === 'function') await spec.message(c, msg);
        else await c.send('unknown_input', t(c.lang, 'unknown_input'), [[c.menuBtn()]]);
      }
    } catch (err) {
      await failed(c, 'handlers/message', err);
    } finally {
      if (served) await finish(c);
    }
    return done(c);
  }

  async function groupMessage(msg) {
    if (typeof spec.group !== 'function') return { ignored: true };
    const c = context({ userId: msg.from.id, chatId: msg.chat.id, firstName: msg.from.first_name || '', lang: pickLang(null, msg.from.language_code) });
    try {
      await spec.group(c, msg);
    } catch (err) {
      console.error('group message failed:', err);
      await mother.reportError('handlers/message (group)', err);
    }
    return done(c);
  }

  // ---------- handlers/callback_query ----------
  async function coreCallback(c, data) {
    const [code, arg] = data.split(':');
    if (code === '~n') return c.answer();
    if (code === '~j') {
      if (!(await joined(c))) return null;
      await c.answer(t(c.lang, 'join_ok'));
      return start(c, '');
    }
    if (code === '~m') {
      await store.clearState(c.userId);
      if (!(await joined(c))) return null;
      return start(c, '');
    }
    if (code === '~L') return showLanguages(c); // open to everyone, before forced join too
    if (code === '~bk') return showBackups(c);
    if (code === '~l') {
      if (!LANGS.includes(arg)) return c.answer(t(c.lang, 'expired'), true);
      await setLanguage(c, arg);
      if (!(await joined(c))) return null;
      await c.answer(t(c.lang, 'lang_set'));
      return start(c, '');
    }
    if (await admin.onCallback(c, data)) return null;
    return c.answer(t(c.lang, 'expired'), true);
  }

  async function callback_query(q) {
    const from = q && q.from;
    if (!from) return { ignored: true };
    const m = q.message;
    const c = context({ userId: from.id, chatId: m && m.chat ? m.chat.id : from.id, firstName: from.first_name || '', messageId: m ? m.message_id : null, callbackId: q.id });
    let served = false;
    try {
      if (!m || !m.chat || m.chat.type !== 'private') {
        // A button on a group or inline message: the bot's otherCallback, if it has one (no gate, no join).
        c.lang = pickLang(null, from.language_code);
        if (typeof spec.otherCallback === 'function') await spec.otherCallback(c, q);
        return done(c);
      }
      if (!(await admit(c, from))) return done(c);
      served = true;
      const data = String(q.data || '');
      if (data.startsWith('~')) {
        if (typeof spec.panel === 'function') c.panelRows = () => spec.panel(c);
        await coreCallback(c, data);
      } else if (isOpen(data.split(':')[0]) || (await joined(c))) {
        const [prefix, ...args] = data.split(':');
        if (own(spec.callbacks, prefix)) await spec.callbacks[prefix](c, args, q);
        else await c.answer(t(c.lang, 'expired'), true);
      }
    } catch (err) {
      await failed(c, 'handlers/callback_query', err);
    } finally {
      if (!c.answered) await c.answer();
      if (served) await finish(c);
    }
    return done(c);
  }

  // ---------- handlers/channel_post ----------
  async function channel_post(post) {
    const c = context({ userId: 0, chatId: post && post.chat ? post.chat.id : 0 });
    if (await peers.onPeerPost(c, post)) return done(c, { peer: true });
    if (await mother.onHubPost(post)) return { hub: true };
    if (typeof spec.channelPost !== 'function') return { ignored: true };
    try {
      return (await spec.channelPost(post, c)) || { ok: true };
    } catch (err) {
      console.error('channel post failed:', err);
      await mother.reportError('handlers/channel_post', err);
      return { error: true };
    }
  }

  // ---------- handlers/my_chat_member: a user blocked or unblocked the bot ----------
  async function my_chat_member(u) {
    if (!u || !u.chat || u.chat.type !== 'private' || !u.from) return { ignored: true };
    const status = u.new_chat_member && u.new_chat_member.status;
    try {
      if (status === 'kicked') {
        await store.markBlocked(u.from.id, true);
        await mother.reportBlocked(u.from.id);
        return { blocked: true };
      }
      if (status === 'member') await store.markBlocked(u.from.id, false);
    } catch (err) {
      console.error('my_chat_member failed:', err);
      await mother.reportError('handlers/my_chat_member', err);
      return { error: true };
    }
    return { blocked: false };
  }

  // ---------- handlers/inline_query (only if the bot adds that handler file) ----------
  async function inline_query(q) {
    if (!q || !q.from) return { ignored: true };
    const c = context({ userId: q.from.id, chatId: null, firstName: q.from.first_name || '', lang: pickLang(null, q.from.language_code) });
    try {
      const gate = await mother.peek(q.from.id, { admin: c.isOwner }); // one read, no writes: queries come per keystroke
      if (!gate.ok || typeof spec.inline !== 'function') {
        await c.call('answerInlineQuery', { inline_query_id: q.id, results: [], cache_time: 30, is_personal: true }, 'inline_none');
      } else {
        await spec.inline(c, q);
      }
    } catch (err) {
      console.error('inline query failed:', err);
      await mother.reportError('handlers/inline_query', err);
    }
    return done(c);
  }

  return { message, callback_query, channel_post, my_chat_member, inline_query };
}
