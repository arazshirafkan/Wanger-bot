/*
 * Fun features at work (Phase 9, fortune telling and fonts added after the release): the 36 features as commands (slash or the words of the funcmd
 * namespace — only as the whole message, or with valid arguments), the games and their answers,
 * buttons, birthdays greeted on the first message of the day, games ended lazily (sweep). Groups use
 * their own settings (engines/fun.js); private chats the defaults, for the features that make sense
 * alone. The panel section is panelFun below.
 *
 * Anti-abuse: a feature can be off or for admins only; a cooldown and a daily limit per member; a
 * limit per minute for the whole chat (silently ignored beyond it); games one of each kind at a
 * time; guesses at most every 3 s per member; the typing test refuses pasted text; duels must be
 * accepted; replies can delete themselves (fun_clean).
 *
 * Fortune telling (/fal and its six readings) and fonts: one message each, readings for the one who asked;
 * their buttons run the command again for whoever presses (with that member's own limits).
 *
 * callback_data: fn:<game>:c:<i> quick click · fn:<game>:a accept · fn:<game>:x cancel (the challenger)
 *   · fn:<game>:r|p|s rock-paper-scissors · fn:<game>:t:<cell> tic-tac-toe
 *   · fn:f:<code>[:<arg>] run a fortune command (tarot 1|3, horo <sign 0–11>, yalda k = the jug fortune) · fn:f:horo:p the sign buttons
 *   · fn:d:<a|b|e…> the decision helper's answers so far (only the one who asked)
 *   · fn:<game>:q a clue (crime case, who am I) · fn:<game>:g:<i> an accusation · fn:<game>:d:<square> a dig for the treasure
 *   · fn:<game>:h:<i> a hangman letter · fn:mm:<sequence>:<taps> the memory test · fn:gn:<answers> the genie · fn:er:<node> the escape room
 *   · fn:dl:i|c|y|n the dream journal (private) · fn:q:<test>[:<answers>] · fn:q:m:<self|spirit> a questionnaire (only the one who asked) · fn:m / fn:k:<A's answers>[:j|:<id>:<answers>] /match, /knowme
 *   · fn:r:<m|u|b>[:g|l|a:<page>|p:<r|g<i>|l<i>|a<i>>] film, music and book recommendations (menu, lists, a pick), for the one who asked
 *   · fn:t:<page>[:<part>] a page of /font (combo, mix, tg, uni, look, mark, fa, frame, extra), for the one who asked
 *   · fn:<game>:mj|ml|ms|mx · fn:<game>:mn:<round>:<player> · fn:<game>:mv:<round>:<player|0> Mafia (see its section)
 *   · fn:<game>:sj|sl|ss|sx · fn:<game>:sv:<player> · fn:<game>:sg:<option> Spy (see its section)
 *   · fn:cu:r|p|s:<currency> prices (refresh, pick, keep) · fn:wx:r|i|s:<place id> the weather (refresh, another place, keep as my city); in a group, the asker only
 *   · fn:rz:<minutes|0> snooze a delivered reminder / done · fn:rx:<timer id> cancel a reminder (the member's own only; see «tools»)
 * Panel: g:c:fn  ·  g:c:fn:s:<key>  ·  g:c:fn:c:<cat>  ·  g:c:fn:m:<cat> (who may use the group: a → s → d)  ·  g:c:fn:f:<code>[:o|w|c|d|r]
 * /special, /unspecial (a reply, an id or @username; the chat's owner and admins): the «fun» list of special members.
 */
import { InputFile } from 'sdk';
import { outFetch } from '../core/dedupe.js';
import { AI_DAILY_MAX, AI_QUESTION_MAX, LIST_MAX_ENTRIES } from '../config.js';
import * as audit from '../core/audit.js';
import * as errors from '../core/errors.js';
import * as kv from '../core/kv.js';
import { asciiDigits, dateOf, parseDuration, toJalali, tzOf } from '../core/clock.js';
import { answer, btn, edit, markup, me, screen, send, tryCall, urlBtn } from '../core/tg.js';
import { base64 } from '../core/files.js';
import * as img from '../core/image.js';
import { esc, foldApos, fullName, iso, normalizeWord, nowSec, parseJson, short, toInt } from '../core/util.js';
import * as admins from '../engines/admins.js';
import * as chats from '../engines/chats.js';
import * as fun from '../engines/fun.js';
import * as lists from '../engines/lists.js';
import * as msglog from '../engines/msglog.js';
import * as settings from '../engines/settings.js';
import { stats } from '../engines/social.js';
import * as users from '../engines/users.js';
import { LANGS, dur, isRtl, num, pickLang, t, wordCommand, wordsOf } from '../i18n/index.js';
import { isAdmin } from './enforce.js';
import { back, needLevel, pairs } from './guard.js';
import { toggle } from './panel_channel.js';

const flag = settings.flag;
const RLM = /[\u200F\u200E]/g;
/* A content list from funlist (one item per line), without direction marks. */
const list = (lang, key, ns = 'funlist') => t(lang, `${ns}.${key}`).split('\n').map((x) => x.replace(RLM, '').trim()).filter(Boolean);
/* The same for the fortune-telling lists (fallist). */
/* a t() string used inside a line (its right-to-left mark belongs at the line's start, not here) */
const inline = (lang, key, vars) => t(lang, key, vars).replace(RLM, '');
const flist = (lang, key) => t(lang, `fallist.${key}`).split('\n').map((x) => x.replace(RLM, '').trim()).filter(Boolean);
/* Turkish: «İ» lowercases to «i» + a combining dot and «ı» is often typed as «i», so both fold to «i» */
const norm = (s) => foldApos(normalizeWord(String(s || '').replace(RLM, '').replace(new RegExp(fun.PASTE_MARK, 'g'), '')).replace(/\u0307/g, '').replace(/ı/g, 'i'));
/* Capitals as the language writes them: Turkish «i» is «İ» (there is no Intl here for toLocaleUpperCase) */
const upper = (lang, s) => (lang === 'tr' ? String(s).replace(/i/g, 'İ') : String(s)).toUpperCase();
const { GROUP_ONLY, PRIVATE_OK } = fun;
const KEY_CODE = { hug: 'act', pat: 'act', highfive: 'act', wave: 'act', cheer: 'act', birthday: 'bday', birthdays: 'bday', fun: 'fun', fal: 'fal', kuzeh: 'yalda', reminders: 'remind' };
const MENUS = new Set(['fun', 'fal']);
/* not features: an admin marks or unmarks a fun special member (a reply, an id or @username) */
const MANAGE = new Set(['special', 'unspecial']);
/* not features either: a member leaves or rejoins those «مسخره بازی» may tag (/notag, /tagme) */
const SELF = new Set(['notag', 'tagme']);
const ECHO_MAX = 4000;
const FONT_MAX = 40;
const LRI = (x) => `\u2068${x}\u2069`;
/* Lines built here (not by t()) get the right-to-left mark a Persian line needs. */
const rtl = (lang, text) => (isRtl(lang) ? text.split('\n').map((l) => (l && l[0] !== '\u200F' ? `\u200F${l}` : l)).join('\n') : text);
const CLICK = ['🍕', '🍔', '🍟', '🌭', '🍿', '🍩', '🍪', '🍉', '🍓', '🍒', '🍍', '🥝', '🥑', '🌶', '🥕', '🧀', '🍦', '🍫'];
const RPS_ICON = { r: '✊', p: '✋', s: '✌\uFE0F' };
const reply = (message) => ({ reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true } });
const nameOf = (u) => iso(fullName(u), 32);

/* ---------- parsing ---------- */

export function parseCommand(text) {
  const s = String(text || '').trim();
  if (!s || s.length > ECHO_MAX) return null; /* longer than 300 characters: only /echo */
  const tokens = s.split(/\s+/);
  const m = /^\/([A-Za-z_]{2,20})(?:@([A-Za-z0-9_]+))?$/.exec(tokens[0]);
  if (m) {
    const name = m[1].toLowerCase();
    const code = MENUS.has(name) || MANAGE.has(name) || SELF.has(name) ? name : fun.SLASH[name];
    if (!code || (s.length > 300 && code !== 'echo')) return null;
    return { code, sub: name, args: tokens.slice(1), slash: true, mention: m[2] ? m[2].toLowerCase() : null, words: 1 };
  }
  for (let n = Math.min(4, tokens.length); n >= 1; n -= 1) {
    const key = wordCommand('funcmd', tokens.slice(0, n).join(' '));
    if (!key) continue;
    const code = KEY_CODE[key] || key;
    const args = tokens.slice(n);
    const f = fun.byCode(code);
    if (args.length && !(f && f.args) && !MANAGE.has(code) && !(code === 'bday' && key === 'birthday')) continue;
    if (s.length > 300 && code !== 'echo') return null;
    return { code, sub: key, args, slash: false, mention: null, words: n };
  }
  return null;
}

/*
 * The text after the command's first `words` words, as typed (line breaks kept), and where it starts
 * (UTF-16 units, as Telegram counts entity offsets).
 */
export function restOf(text, words) {
  const raw = String(text || '');
  const m = new RegExp(`^\\s*\\S+(?:\\s+\\S+){${Math.max(0, words - 1)}}\\s*`).exec(raw);
  const start = m ? m[0].length : raw.length;
  return { text: raw.slice(start).replace(/\s+$/, ''), start };
}

/* ---------- helpers ---------- */

function dayOf(s, lang, now = nowSec()) {
  const tz = tzOf(s ? s.tz : 'auto', lang);
  return Math.floor((now + tz * 60) / 86400);
}

async function say(ctx, chatId, s, text, rows, view, extra = {}) {
  const m = await send(ctx, chatId, text, rows, view, extra);
  if (m && s && Number(s.fun_clean) && chatId < 0) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
  return m;
}

/* Points for a win (groups with points on and rewards on). Gives the line to add, or ''. */
async function reward(chatId, s, userId, n, lang) {
  if (!s || chatId > 0 || !n || !flag(s, 'pts_on') || !flag(s, 'fun_reward')) return '';
  const r = await stats.adjust(chatId, userId, n);
  return `\n${t(lang, 'fun.reward', { n: num(lang, n), total: num(lang, r.after) })}`;
}

/* ---------- commands ---------- */

/*
 * Gives true when the message was a fun command (handled, or ignored on purpose).
 * press: set when a button runs the command ({ answered }); its notices become the button's alert.
 */
/*
 * «Ask the bot» is called by the bot's name: «Aegis», «ایجیس» … are in the funcmd words; here the bot's
 * @username or its Telegram name at the start stands for «Aegis» too, and a name written without a space
 * before the verb (Chinese: «Aegis你知道…») is split. Only when that makes an «ask» command.
 */
const NAME_END = /^[\s,\u060C\uFF0C:\uFF1A]/;
let CJK_ASK = null;
async function byBotName(ctx, message) {
  const text = String(message.text || '');
  if (!text || text[0] === '/' || text.length > 600) return message;
  const low = text.toLowerCase();
  let out = null;
  if (message.chat && message.chat.type !== 'private' && /^[@\p{L}]/u.test(text)) {
    const bot = await me(ctx).catch(() => null);
    for (const nm of bot ? [`@${bot.username}`, bot.name] : []) {
      const n = String(nm || '').toLowerCase();
      if (n.length >= 2 && low.startsWith(n) && NAME_END.test(text.slice(n.length)) && n !== 'aegis') {
        out = `Aegis${text.slice(n.length)}`;
        break;
      }
    }
  }
  const base = out || text;
  const lowBase = base.toLowerCase();
  if (!CJK_ASK) CJK_ASK = wordsOf('funcmd', 'ask').filter((w) => /[\u3000-\u9FFF]$/.test(w));
  for (const w of CJK_ASK) {
    if (lowBase.startsWith(w) && base.length > w.length && !/\s/.test(base[w.length])) {
      out = `${base.slice(0, w.length)} ${base.slice(w.length)}`;
      break;
    }
  }
  if (!out || out === text) return message;
  const p = parseCommand(out);
  return p && p.code === 'ask' ? { ...message, text: out } : message;
}

export async function command(ctx, message, privUser = null, press = null) {
  message = await byBotName(ctx, message);
  const parsed = parseCommand(message.text);
  const from = message.from;
  if (!parsed || !from || from.is_bot || message.sender_chat) return false;
  /* a word that is also the answer of a game running here is an answer, not a command («ساعت» for a riddle, «Khayyam» for who am I) */
  if (!parsed.slash && !press && (await answersGame(message.chat.id, message.text))) return false;
  const priv = message.chat.type === 'private';
  let chat = null;
  let s = null;
  let lang;
  if (priv) {
    lang = privUser ? privUser.lang : pickLang(from.language_code);
    if (!MENUS.has(parsed.code) && !PRIVATE_OK.has(parsed.code)) {
      await send(ctx, from.id, t(lang, 'fun.groups_only'), null, 'fun-groups-only');
      return true;
    }
  } else {
    chat = await chats.get(message.chat.id);
    if (!chat || !Number(chat.registered)) return false;
    if (parsed.mention && parsed.mention !== String((await me(ctx)).username).toLowerCase()) return false;
    s = await settings.all(ctx, chat.chat_id);
    lang = chat.lang;
    if (!flag(s, 'fun_on')) return parsed.slash;
  }
  const chatId = message.chat.id;
  if (parsed.code === 'fun') {
    await say(ctx, chatId, s, funList(lang, s, priv), null, 'fun-list', reply(message));
    return true;
  }
  if (parsed.code === 'fal') {
    const menu = falMenu(lang, s, priv);
    await say(ctx, chatId, s, menu.text, menu.rows, 'fun-fal', reply(message));
    return true;
  }
  if (MANAGE.has(parsed.code)) {
    await special(ctx, message, chat, s, lang, parsed);
    return true;
  }
  if (SELF.has(parsed.code)) {
    await selfTag(ctx, message, chat, s, lang, parsed);
    return true;
  }
  if (!priv && SWITCHABLE.has(parsed.code) && parsed.args.length === 1 && switchOf(parsed.args[0]) !== null) {
    await switchInChat(ctx, message, chat, s, lang, parsed.code, switchOf(parsed.args[0]));
    return true;
  }
  const notice = async (text, view) => {
    if (!press) return say(ctx, chatId, s, text, null, view, reply(message));
    press.answered = true;
    return answer(ctx, text.replace(RLM, '').replace(/<[^>]+>/g, '').slice(0, 190), true);
  };
  const c = fun.conf(s, parsed.code);
  /* translation is off by default in groups (its texts go to Google); in a member's own private chat it is theirs to use */
  if (!c.on && !(priv && parsed.code === 'tr')) return parsed.slash;
  const admin = !priv && (await isAdmin(chatId, from.id));
  const f = fun.byCode(parsed.code);
  if (!priv && !admin) {
    /* the feature's own «who», then its group's: everyone, special members (and admins), or the owner and admins */
    const mode = fun.catMode(s, f.cat);
    const deny = c.who === 'd' || mode === 'd' ? 'admins' : (mode === 's' && !(await fun.isSpecial(chatId, from.id)) ? 'special' : null);
    if (deny) {
      if (!press) return parsed.slash;
      press.answered = true;
      await answer(ctx, inline(lang, `fun.only_${deny}`), true);
      return true;
    }
  }
  const pre = prepare(parsed, message, lang, s);
  if (pre && pre.bad) {
    if (parsed.slash) await notice(t(lang, pre.long ? 'fal.font_long' : `fun.usage_${parsed.code}`, { n: num(lang, FONT_MAX) }), 'fun-usage');
    return parsed.slash;
  }
  const free = admin && flag(s, 'fun_free');
  if (!priv && !free && !(await fun.claimRate(chatId, Number(s.fun_rate)))) return true;
  const day = dayOf(s, lang);
  const limits = parsed.code === 'daily' ? { ...c, cd: 0, daily: 1 } : c;
  /* a screen that only asks for input (sign buttons, «send your birth date») costs nothing; the reading does */
  const use = (await promptOnly(parsed, pre, priv, chatId, from.id)) ? 'ok'
    : await fun.claimUse(priv ? 0 : chatId, from.id, parsed.code, limits, day, { free: free && parsed.code !== 'daily' });
  if (use !== 'ok') {
    const text = use === 'daily' ? t(lang, parsed.code === 'daily' ? 'fun.daily_done' : 'fun.limit_daily', { n: num(lang, c.daily) })
      : t(lang, 'fun.limit_wait', { time: dur(lang, use.wait) });
    await notice(text, 'fun-limit');
    return true;
  }
  ctx.used = `f.${parsed.code}`;
  await run(ctx, { message, chat, chatId, s, lang, priv, parsed, f, c, pre, day });
  return true;
}

/* True when the command will only ask for input: no sign or saved birthday, no birth date or year. */
async function promptOnly(parsed, pre, priv, chatId, userId) {
  if (parsed.code === 'dreamlog') return true; /* the member's own journal, in private: no limits */
  if (parsed.code === 'remind' && pre.list) return true; /* the list of one's own reminders */
  if (['chinese', 'lifepath', 'weekday'].includes(parsed.code)) return !pre.date && !pre.year;
  if (['horo', 'birthmonth', 'weekly'].includes(parsed.code) && pre.sign === null) return priv || !(await fun.birthdayOf(chatId, userId));
  return false;
}

/* Arguments checked before anything is counted. Gives { bad } or the parsed values. */
function prepare(parsed, message, lang, s) {
  const a = parsed.args;
  const text = a.join(' ');
  const target = message.reply_to_message && message.reply_to_message.from;
  const human = target && !target.is_bot && target.id !== message.from.id ? target : null;
  switch (parsed.code) {
    case 'remind':
      return remindPrepare(parsed, message, s, lang);
    case 'afk': {
      const reason = restOf(message.text, parsed.words).text.trim();
      return [...reason].length > 200 ? { bad: true } : { reason };
    }
    case 'tr':
      return trPrepare(parsed, message);
    case 'hafez': {
      if (!a.length) return {};
      const n = toInt(asciiDigits(text));
      if (n !== null) return n >= 1 && n <= fun.fal.HAFEZ_COUNT ? { n } : { bad: true };
      return parsed.slash ? {} : { bad: true }; /* a slash command may carry an intention; a word, only a number */
    }
    case 'dialogue':
    case 'bookquote':
    case 'poem':
    case 'travel': {
      if (!a.length) return {};
      const n = toInt(asciiDigits(text));
      const max = parsed.code === 'travel' ? fun.puzzles.PLACES.length : fun.culture.count({ dialogue: 'dialogues', bookquote: 'excerpts', poem: 'verses' }[parsed.code]);
      if (n !== null) return n >= 1 && n <= max ? { n } : { bad: true };
      return parsed.slash ? {} : { bad: true };
    }
    case 'movie':
    case 'music':
    case 'book': {
      if (!a.length) return {};
      if (text.length > 60) return { bad: true };
      return recFind(lang, REC_KIND[parsed.code], text) || { none: text };
    }
    case 'yalda': {
      /* /yalda: Hafez for Yalda night; /kuzeh, «فال کوزه» or the button (k): the jug fortune, a dobeyti of Baba Taher */
      const kuzeh = parsed.sub === 'kuzeh' || (a.length === 1 && a[0] === 'k');
      if (!a.length || (a.length === 1 && a[0] === 'k')) return { kuzeh };
      const n = toInt(asciiDigits(text));
      const max = kuzeh ? fun.poems.count('babataher') : fun.fal.HAFEZ_COUNT;
      if (n !== null) return n >= 1 && n <= max ? { n, kuzeh } : { bad: true };
      return parsed.slash ? { kuzeh } : { bad: true };
    }
    case 'khayyam':
    case 'babataher': {
      if (!a.length) return {};
      const n = toInt(asciiDigits(text));
      if (n !== null) return n >= 1 && n <= fun.poems.count(parsed.code) ? { n } : { bad: true };
      return parsed.slash ? {} : { bad: true };
    }
    case 'tarot': {
      if (!a.length) return { mode: 'one' };
      const n = toInt(asciiDigits(text));
      if (n !== null) return n === 1 ? { mode: 'one' } : (n === 3 ? { mode: 'three' } : { bad: true });
      return text.length >= 2 && text.length <= 200 ? { mode: 'yesno', q: text } : { bad: true };
    }
    case 'horo': {
      if (!a.length) return { sign: null };
      const sign = signFrom(text, lang, s);
      return sign === null ? { bad: true } : { sign };
    }
    case 'abjad': {
      if (text.length > 60) return { bad: true };
      if (text) return { name: text };
      return { name: (human || message.from).first_name || '', self: !human };
    }
    case 'birthmonth': {
      if (!a.length) return { sign: null };
      const sign = signFrom(text, lang, s);
      return sign === null ? { bad: true } : { sign };
    }
    case 'chinese': {
      if (!a.length) return {};
      const digits0 = asciiDigits(text).trim();
      const date = fun.birth.parseDate(digits0);
      if (date) return { date };
      if (!/^\d{4}$/.test(digits0)) return { bad: true };
      const y = Number(digits0);
      if (y >= 1279 && y < 1479) return { year: y + 621, jalali: true };
      return y >= 1900 && y <= 2100 ? { year: y } : { bad: true };
    }
    case 'cards':
    case 'runes':
    case 'lenormand': {
      if (!a.length) return {};
      const n = toInt(asciiDigits(text));
      return n === 1 || n === 3 ? { n } : { bad: true };
    }
    case 'iching':
      if (!a.length) return {};
      return parsed.slash && text.length <= 200 ? { q: text } : { bad: true };
    case 'lifepath':
    case 'weekday': {
      if (!a.length) return {};
      const date = fun.birth.parseDate(asciiDigits(text));
      return date ? { date } : { bad: true };
    }
    case 'clock':
    case 'mirror':
    case 'reversed':
    case 'triple': {
      if (!a.length) return {};
      const time = fun.numbers.parseTime(asciiDigits(text));
      return time ? { time } : { bad: true };
    }
    case 'angel':
    case 'sequence':
    case 'repeat':
    case 'number': {
      if (!a.length) return {};
      const n = fun.numbers.parseNumber(asciiDigits(text).replace(/[:.٫]/g, ''));
      return n ? { num: n } : { bad: true };
    }
    case 'weather': {
      if (!a.length) return {};
      return text.length <= 60 && a.length <= (parsed.slash ? 5 : 3) ? { q: text } : { bad: true }; /* a word: a short place name, not a sentence */
    }
    case 'currency': {
      if (!a.length) return {};
      if (text.length > 40) return { bad: true };
      const m = /^([\d.,\u066B\u066C]+)\s*(.*)$/.exec(asciiDigits(text).trim());
      const amt = m ? fun.prices.amountOf(m[1]) : 1;
      const cur = curFrom(m ? m[2] : text);
      return amt && cur ? { amt, cur } : { bad: true };
    }
    case 'echo': {
      const r = restOf(message.text, parsed.words || 1);
      return r.text ? { text: r.text, start: r.start } : { bad: true };
    }
    case 'ask': {
      const q = restOf(message.text, parsed.words || 1).text.trim();
      return q && [...q].length <= AI_QUESTION_MAX ? { text: q } : { bad: true };
    }
    case 'whois': {
      const q = fun.whoGame.parse(restOf(message.text, parsed.words || 1).text);
      return q ? { q } : { bad: true };
    }
    case 'font': {
      const src = text || (message.reply_to_message && (message.reply_to_message.text || message.reply_to_message.caption)) || '';
      const clean = String(src).replace(/[\u0000-\u001F\u200E\u200F\u202A-\u202E\u2066-\u2069]+/g, ' ').replace(/ {2,}/g, ' ').trim();
      if (!clean) return { bad: true };
      return [...clean].length > FONT_MAX ? { bad: true, long: true } : { text: clean };
    }
    case 'rand': {
      const nums = a.map((x) => toInt(asciiDigits(x)));
      if (!a.length) return { lo: 1, hi: 100 };
      if (nums.some((x) => x === null || Math.abs(x) > 1e9)) return { bad: true };
      const [lo, hi] = nums.length === 1 ? [1, nums[0]] : [nums[0], nums[1]];
      return lo < hi ? { lo, hi } : { bad: true };
    }
    case 'coin': {
      const opts = text.split(/\s*(?:\||,|،|\s+or\s+|\s+یا\s+|\s+или\s+|\s+ou\s+|还是)\s*/i).map((x) => x.trim()).filter(Boolean);
      return opts.length === 2 && text.length <= 200 ? { opts } : {};
    }
    case 'shuffle': {
      const opts = text.split(/\s*(?:\||,|،|、|\n)\s*/).map((x) => x.trim()).filter(Boolean);
      return opts.length >= 2 && opts.length <= 20 && text.length <= 600 ? { opts } : { bad: true };
    }
    case 'lottery': {
      const m = /^(\d{1,2})(?:\s+|$)/.exec(asciiDigits(text));
      const n = m ? Number(m[1]) : 1;
      const what = (m ? text.slice(m[0].length) : text).trim();
      return n >= 1 && n <= 10 && what.length <= 80 ? { n, what } : { bad: true };
    }
    case 'vote': {
      const raw = restOf(message.text, parsed.words || 1).text;
      const parts = raw.split(/\s*(?:\||\n)\s*/).map((x) => x.trim()).filter(Boolean);
      const [q, ...opts] = parts;
      return q && q.length <= 255 && opts.length >= 2 && opts.length <= 10 && opts.every((o) => o.length <= 100) ? { q, opts } : { bad: true };
    }
    case 'decide': {
      const opts = text.split(/\s*(?:\||,|،|\s+or\s+|\s+یا\s+|\s+или\s+|\s+ou\s+|还是)\s*/i).map((x) => x.trim()).filter(Boolean);
      return opts.length === 2 && opts.every((o) => [...o].length <= 40) && opts[0] !== opts[1] ? { opts } : { bad: true };
    }
    case 'lie': {
      const raw = restOf(message.text, parsed.words || 1).text;
      const parts = raw.split(/\s*(?:\||\n)\s*/).map((x) => x.trim()).filter(Boolean);
      const starred = parts.map((x, i) => (/^[*٭✱]/.test(x) ? i : -1)).filter((i) => i >= 0);
      const opts = parts.map((x) => x.replace(/^[*٭✱]\s*/, ''));
      return parts.length >= 3 && parts.length <= 4 && starred.length === 1 && opts.every((o) => o && o.length <= 100) ? { opts, correct: starred[0] } : { bad: true };
    }
    case 'likely':
      return human ? { target: human } : {};
    case 'story': {
      const first = restOf(message.text, parsed.words || 1).text;
      return [...first].length <= 200 ? { first } : { bad: true };
    }
    case 'dream': {
      const body = restOf(message.text, parsed.words || 1).text;
      if (!body) return {};
      return [...body].length <= fun.DREAM_MAX ? { text: body } : { bad: true };
    }
    case 'dreamlog': {
      if (message.chat.type !== 'private') return { bad: true };
      const body = restOf(message.text, parsed.words || 1).text;
      return [...body].length <= fun.DREAM_MAX ? { text: body } : { bad: true };
    }
    case 'ptest':
    case 'spirit': {
      if (!a.length) return {};
      const code = norm(text);
      const t = fun.tests.of(code);
      return t && t.g === (parsed.code === 'ptest' ? 'self' : 'spirit') ? { test: code } : { bad: true };
    }
    case 'weekly': {
      if (!a.length) return { sign: null };
      const sign = signFrom(text, lang, s);
      return sign === null ? { bad: true } : { sign };
    }
    case 'choose': {
      const opts = text.split(/\s*(?:\||,|،|\s+or\s+|\s+یا\s+|\s+или\s+|\s+ou\s+|还是)\s*/i).map((x) => x.trim()).filter(Boolean);
      return opts.length >= 2 && opts.length <= 20 && text.length <= 300 ? { opts } : { bad: true };
    }
    case 'ball8':
      return text.length >= 2 ? {} : { bad: true };
    case 'rate':
      return text.length >= 1 && text.length <= 100 ? { what: text } : (human ? { what: fullName(human), user: human } : { bad: true });
    case 'love':
      return human ? { target: human } : { bad: true };
    case 'act':
      return { target: human };
    case 'truth':
    case 'dare':
      return { target: human };
    case 'rps':
      return { target: human };
    case 'ttt':
      return human ? { target: human } : { bad: true };
    case 'bday':
      return { text };
    default:
      return {};
  }
}

/* A zodiac sign from a name (any language), a symbol, a Persian (Jalali) or Gregorian month name, or a birth date. */
export function signFrom(text, lang, s) {
  const raw = asciiDigits(String(text || '').replace(RLM, '')).trim();
  const symbol = fun.fal.SIGNS.findIndex((x) => raw.includes(x));
  if (symbol >= 0) return symbol;
  if (/^\d{1,4}([/.-]\d{1,4}){1,2}$/.test(raw)) {
    /* y/m/d, d.m.y, or m/d without a year (in the group's birthday calendar); a first number above 12 is the day */
    const n = raw.split(/[/.-]/).map(Number);
    let [y, m, d] = n.length === 3 ? (n[0] > 31 ? n : [n[2], n[1], n[0]]) : [0, n[0], n[1]];
    if (m > 12 && d <= 12) [m, d] = [d, m];
    if (n.length === 3 && y < 100) return null;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return fun.fal.signOf(y ? (y < 1700 ? 'j' : 'g') : calOf(s, lang), m, d);
  }
  const words = new Set(norm(raw).split(/\s+/).filter(Boolean));
  const whole = norm(raw);
  const has = (w) => { const x = norm(w); return x && (words.has(x) || whole === x); };
  for (const l of LANGS) {
    const signs = flist(l, 'signs');
    for (let i = 0; i < 12; i += 1) if (String(signs[i] || '').split('|').some(has)) return i;
  }
  for (const l of LANGS) {
    for (let m = 1; m <= 12; m += 1) {
      if (has(t(l, `fun.month_j_${m}`))) return fun.fal.signOf('j', m, 1);
      if (has(t(l, `fun.month_g_${m}`))) return fun.fal.signOf('g', m, 1);
    }
  }
  return null;
}

/* categories with a menu of their own: one line in /fun */
const MENU_CAT = { fal: '/fal', hours: '/clock', numbers: '/number' };
function funList(lang, s, priv) {
  const lines = [t(lang, 'fun.list_title')];
  for (const cat of fun.CATS) {
    const feats = fun.FEATURES.filter((f) => f.cat === cat && (priv ? PRIVATE_OK.has(f.code) : fun.conf(s, f.code).on));
    if (!feats.length) continue;
    const mode = priv ? 'a' : fun.catMode(s, cat);
    const name = `${t(lang, `fun.cat_${cat}`)}${mode === 'a' ? '' : ` ${inline(lang, `fun.tag_${mode}`)}`}`;
    if (MENU_CAT[cat]) {
      lines.push('', t(lang, 'fun.list_menu', { cat: name, cmd: MENU_CAT[cat], n: num(lang, feats.length) }));
      continue;
    }
    lines.push('', rtl(lang, name));
    for (const f of feats) lines.push(rtl(lang, `${f.emoji} ${f.cmds.map((c) => `/${c}`).join(' ')} — ${t(lang, `fun.n_${f.code}`)}`));
  }
  if (!priv) lines.push('', t(lang, 'fun.list_words'));
  return lines.join('\n');
}

async function run(ctx, x) {
  const { message, chatId, s, lang, parsed, f, c, pre, day } = x;
  const from = message.from;
  const me = nameOf(from);
  const r = reply(message);
  const code = parsed.code;
  if (f.cat === 'dice') {
    const m = await tryCall(ctx, 'sendDice', { chat_id: chatId, emoji: f.dice, ...r }, `fun-${code}`);
    if (!m || !m.dice) return;
    if (s && Number(s.fun_clean)) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
    const v = Number(m.dice.value);
    const won = f.win(v);
    const extra = won ? await reward(chatId, s, from.id, c.reward, lang) : '';
    await say(ctx, chatId, s, t(lang, `fun.${code}_${won ? 'win' : 'lose'}`, { user: me, value: num(lang, v) }) + extra, null, `fun-${code}-result`,
      { reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } });
    return;
  }
  switch (code) {
    case 'remind':
      return remindCommand(ctx, x);
    case 'afk':
      return afkCommand(ctx, x);
    case 'tr':
      return trCommand(ctx, x);
    case 'coin': {
      const heads = Math.random() < 0.5;
      const side = t(lang, heads ? 'fun.coin_heads' : 'fun.coin_tails');
      if (pre.opts) return say(ctx, chatId, s, t(lang, 'fun.coin_pick', { user: me, side: inline(lang, heads ? 'fun.coin_heads' : 'fun.coin_tails'), choice: iso(pre.opts[heads ? 0 : 1], 100) }), null, 'fun-coin', r);
      return say(ctx, chatId, s, t(lang, 'fun.coin', { user: me, side }), null, 'fun-coin', r);
    }
    case 'universe':
    case 'challenge':
      /* the same all day for each member */
      return say(ctx, chatId, s, t(lang, `fun.${code}`, { user: me, text: esc(list(lang, code)[fun.hash(`${code}:${from.id}:${day}`) % list(lang, code).length]) }), null, `fun-${code}`, r);
    case 'lovefal':
    case 'jobfal':
      return say(ctx, chatId, s, t(lang, `fun.${code}`, { user: me, text: esc(fun.pick(list(lang, code))) }), [[btn(inline(lang, `fun.n_${code}`), `fn:f:${code}`)]], `fun-${code}`, r);
    case 'deepq':
    case 'dateidea':
      return say(ctx, chatId, s, t(lang, `fun.${code}`, { text: esc(fun.pick(list(lang, code))) }), null, `fun-${code}`, r);
    case 'weekly':
      return weeklyReading(ctx, x);
    case 'shuffle': {
      const order = [...pre.opts].sort(() => Math.random() - 0.5).map((o, i) => rtl(lang, `${num(lang, i + 1)}. ${iso(o, 60)}`));
      return say(ctx, chatId, s, t(lang, 'fun.shuffle', { list: order.join('\n') }), null, 'fun-shuffle', r);
    }
    case 'lottery':
      return lottery(ctx, x);
    case 'vote': {
      const m = await tryCall(ctx, 'sendPoll', { chat_id: chatId, question: pre.q, options: pre.opts.map((o) => ({ text: o })), is_anonymous: true, ...r }, 'fun-vote');
      if (m && s && Number(s.fun_clean)) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
      return m;
    }
    case 'decide': {
      const sc = decideScreen(lang, pre.opts[0], pre.opts[1], me, '');
      return say(ctx, chatId, s, sc.text, sc.rows, 'fun-decide', r);
    }
    case 'likely':
      return likely(ctx, x);
    case 'ptest':
    case 'spirit': {
      const g = parsed.code === 'ptest' ? 'self' : 'spirit';
      const sc = pre.test ? testScreen(lang, pre.test, '', me) : testMenu(lang, g);
      return say(ctx, chatId, s, sc.text, sc.rows, `fun-${parsed.code}`, r);
    }
    case 'memory': {
      const seq = fun.puzzles.sequence();
      return say(ctx, chatId, s, t(lang, 'fun.mem_show', { user: me, seq: [...seq].map((i) => fun.puzzles.MEMO[Number(i)]).join(' ') }),
        [[btn(inline(lang, 'fun.mem_ready'), `fn:mm:${seq}:s`)]], 'fun-memory', r);
    }
    case 'genie': {
      const sc = genieScreen(lang, '', me);
      return say(ctx, chatId, s, sc.text, sc.rows, 'fun-genie', r);
    }
    case 'escape': {
      const sc = escapeScreen(lang, 0);
      return say(ctx, chatId, s, sc.text, sc.rows, 'fun-escape', r);
    }
    case 'dream':
      return say(ctx, chatId, s, pre.text ? dreamText(lang, pre.text, me) : dreamList(lang), null, 'fun-dream', r);
    case 'lucid': {
      const ex = list(lang, 'lucid_ex', 'dreamlist');
      const text = [t(lang, 'fun.lucid_title'), '', ...list(lang, 'lucid', 'dreamlist').map((l) => rtl(lang, `• ${esc(l)}`)), '',
        t(lang, 'fun.lucid_ex', { text: esc(ex[fun.hash(`lucid:${from.id}:${day}`) % ex.length]) })].join('\n');
      return say(ctx, chatId, s, text, null, 'fun-lucid', r);
    }
    case 'dreamlog':
      return dreamJournal(ctx, x);
    case 'match':
    case 'knowme': {
      const sc = pairScreen(lang, code, '', null, '', me, null);
      return say(ctx, chatId, s, sc.text, sc.rows, `fun-${code}`, r);
    }
    case 'lie': {
      if (await tryCall(ctx, 'deleteMessage', { chat_id: chatId, message_id: message.message_id }, 'fun-lie-delete')) ctx.deletedCommand = message.message_id;
      const extra = message.is_topic_message && message.message_thread_id ? { message_thread_id: message.message_thread_id } : {};
      return tryCall(ctx, 'sendPoll', { chat_id: chatId, question: inline(lang, 'fun.lie_q', { user: [...fullName(from)].slice(0, 40).join('') }).replace(/[\u2068\u2069]/g, ''),
        options: pre.opts.map((o) => ({ text: o })), type: 'quiz', correct_option_id: pre.correct, explanation: inline(lang, 'fun.lie_explain'), is_anonymous: false, ...extra }, 'fun-lie');
    }
    case 'rand':
      return say(ctx, chatId, s, t(lang, 'fun.rand', { lo: num(lang, pre.lo), hi: num(lang, pre.hi), n: num(lang, fun.randInt(pre.lo, pre.hi)) }), null, 'fun-rand', r);
    case 'choose':
      return say(ctx, chatId, s, t(lang, 'fun.choose', { choice: iso(fun.pick(pre.opts), 100) }), null, 'fun-choose', r);
    case 'ball8':
      return say(ctx, chatId, s, t(lang, 'fun.ball8', { answer: esc(fun.pick(list(lang, 'ball8'))) }), null, 'fun-ball8', r);
    case 'fortune':
      return say(ctx, chatId, s, t(lang, 'fun.fortune', { user: me, text: esc(fun.pick(list(lang, 'fortune'))) }), null, 'fun-fortune', r);
    case 'quote':
      return say(ctx, chatId, s, t(lang, 'fun.quote', { text: esc(fun.pick(list(lang, 'quote'))) }), null, 'fun-quote', r);
    case 'hafez':
      return hafez(ctx, x);
    case 'yalda':
      return yalda(ctx, x);
    case 'khayyam':
    case 'babataher':
      return poemReading(ctx, x);
    case 'dialogue':
      return dialogueReading(ctx, x);
    case 'bookquote':
      return excerptReading(ctx, x);
    case 'poem':
      return verseReading(ctx, x);
    case 'travel': {
      const P = fun.puzzles;
      const place = P.PLACES[(pre.n || fun.randInt(1, P.PLACES.length)) - 1];
      const text = [t(lang, 'fun.tv_title', { user: me }), '', rtl(lang, `${P.flagOf(place[1])} <b>${esc(inline(lang, `gamelist.tp_n_${place[0]}`))}</b>`),
        rtl(lang, esc(inline(lang, `gamelist.tp_f_${place[0]}`)))].join('\n');
      return say(ctx, chatId, s, text, [[btn(inline(lang, 'fun.btn_travel'), 'fn:f:travel'), urlBtn(inline(lang, 'fun.btn_map'), P.mapUrl(place))]], 'fun-travel', r);
    }
    case 'parallel': {
      /* the same all day for each member: one item of each list */
      const part = (k) => { const items = inline(lang, `gamelist.pw_${k}`).split('|'); return esc(items[fun.hash(`parallel:${k}:${from.id}:${day}`) % items.length]); };
      return say(ctx, chatId, s, t(lang, 'fun.pw_text', { user: me, ...Object.fromEntries(fun.puzzles.PARALLEL.map((k) => [k, part(k)])) }), null, 'fun-parallel', r);
    }
    case 'movie':
    case 'music':
    case 'book':
      return recommend(ctx, x);
    case 'tarot':
      return tarot(ctx, x);
    case 'horo':
      return horoscope(ctx, x);
    case 'abjad':
      return abjad(ctx, x);
    case 'coffee':
      return coffee(ctx, x);
    case 'font':
      return font(ctx, x);
    case 'echo':
      return echo(ctx, x);
    case 'ask':
      return askAi(ctx, x);
    case 'whois':
      return whoAnswer(ctx, chatId, s, lang, message, pre.q);
    case 'bell':
      return bellCommand(ctx, x);
    case 'clock':
    case 'mirror':
    case 'reversed':
    case 'triple':
    case 'angel':
    case 'sequence':
    case 'repeat':
    case 'number':
      return hours(ctx, x);
    case 'birthmonth':
    case 'chinese':
    case 'lifepath':
    case 'weekday':
      return birthReading(ctx, x);
    case 'cards':
    case 'runes':
    case 'iching':
    case 'tas':
    case 'lenormand':
      return drawReading(ctx, x);
    case 'quran':
    case 'tasbih':
    case 'anbia':
      return faithReading(ctx, x);
    case 'currency':
      return pricesReply(ctx, x);
    case 'weather':
      return weatherReply(ctx, x);
    case 'truth':
    case 'dare':
      return say(ctx, chatId, s, t(lang, `fun.${code}`, { user: pre.target ? nameOf(pre.target) : me, text: esc(fun.pick(list(lang, code))) }), null, `fun-${code}`, r);
    case 'love': {
      const ids = [from.id, pre.target.id].sort((a, b) => a - b);
      const pct = fun.hash(`${ids.join(':')}:${day}`) % 101;
      const hearts = '❤\uFE0F'.repeat(Math.round(pct / 20)) + '🤍'.repeat(5 - Math.round(pct / 20));
      return say(ctx, chatId, s, t(lang, 'fun.love', { a: me, b: nameOf(pre.target), pct: num(lang, pct), hearts }), null, 'fun-love', r);
    }
    case 'rate': {
      const score = fun.hash(`${norm(pre.what)}:${day}`) % 11;
      return say(ctx, chatId, s, t(lang, 'fun.rate', { what: iso(pre.what, 100), score: num(lang, score) }), null, 'fun-rate', r);
    }
    case 'wyr': {
      const [a, b] = fun.pick(list(lang, 'wyr')).split('|').map((y) => y.trim());
      if (!a || !b) return null;
      const m = await tryCall(ctx, 'sendPoll', { chat_id: chatId, question: t(lang, 'fun.wyr_q').replace(RLM, ''), options: [{ text: a.slice(0, 100) }, { text: b.slice(0, 100) }],
        is_anonymous: chatId > 0, ...r }, 'fun-wyr');
      if (m && s && Number(s.fun_clean)) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
      return m;
    }
    case 'act':
      return say(ctx, chatId, s, t(lang, pre.target ? `fun.act_${parsed.sub}` : `fun.act_${parsed.sub}_all`, { a: me, b: pre.target ? nameOf(pre.target) : '' }), null, 'fun-act', r);
    case 'couple':
    case 'motd':
      return dailyPick(ctx, x);
    case 'bday':
      return birthday(ctx, x);
    case 'daily': {
      if (!flag(s, 'pts_on')) return say(ctx, chatId, s, t(lang, 'fun.daily_off'), null, 'fun-daily-off', r);
      const n = fun.randInt(1, 10);
      const res = await stats.adjust(chatId, from.id, n);
      return say(ctx, chatId, s, t(lang, 'fun.daily_got', { user: me, n: num(lang, n), total: num(lang, res.after) }), null, 'fun-daily', r);
    }
    default:
      return startGame(ctx, x);
  }
}

/* ---------- fortune telling ---------- */

/* The /fal menu: the readings that are on, with a button each. */
function falMenu(lang, s, priv) {
  const feats = fun.FEATURES.filter((f) => f.cat === 'fal' && (priv ? PRIVATE_OK.has(f.code) : fun.conf(s, f.code).on));
  const lines = [t(lang, 'fal.menu_title'), ''];
  for (const f of feats) lines.push(rtl(lang, `${f.emoji} ${f.cmds.map((c) => `/${c}`).join(' ')} — ${t(lang, `fun.d_${f.code}`)}`));
  lines.push('', feats.length ? t(lang, 'fal.menu_note') : t(lang, 'fal.menu_none'));
  const label = (f) => `${f.emoji} ${t(lang, `fun.n_${f.code}`)}`.replace(RLM, '');
  const rows = pairs(feats.flatMap((f) => {
    if (f.code === 'tarot') return [btn(t(lang, 'fal.btn_tarot1'), 'fn:f:tarot:1'), btn(t(lang, 'fal.btn_tarot3'), 'fn:f:tarot:3')];
    return [btn(label(f), `fn:f:${f.code}${f.code === 'horo' || f.code === 'weekly' ? ':p' : ''}`)];
  }));
  return { text: lines.join('\n'), rows };
}

function hafezText(lang, from, g, title = 'fal.hafez_title') {
  const verses = g.v.map(([a, b]) => `\u200F${esc(a)}\n\u200F${esc(b)}`).join('\n\n');
  return [t(lang, title, { user: nameOf(from), n: num(lang, g.n) }), `\u200F<blockquote expandable>${verses}</blockquote>`,
    t(lang, 'fal.hafez_meaning'), `\u200F${esc(g.f)}`, '', t(lang, 'fal.hafez_note')].join('\n');
}

async function hafez(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const g = fun.fal.ghazal(pre.n || fun.randInt(1, fun.fal.HAFEZ_COUNT));
  const rows = [[btn(t(lang, 'fal.btn_hafez_again'), 'fn:f:hafez'), urlBtn(t(lang, 'fal.btn_ganjoor'), `https://ganjoor.net/hafez/ghazal/sh${g.n}`)]];
  return say(ctx, chatId, s, hafezText(lang, message.from, g), rows, 'fun-hafez', reply(message));
}

/* Khayyam / Baba Taher: one quatrain (or dobeyti) with its interpretation, like the Hafez reading. */
function poemText(lang, from, code, p, title = `fal.${code}_title`) {
  const verses = p.v.map(([a, b]) => `\u200F${esc(a)}\n\u200F${esc(b)}`).join('\n');
  return [t(lang, title, { user: nameOf(from), n: num(lang, p.n) }), `\u200F<blockquote>${verses}</blockquote>`,
    t(lang, 'fal.hafez_meaning'), `\u200F${esc(p.f)}`, '', t(lang, `fal.${code}_note`)].join('\n');
}

async function poemReading(ctx, x) {
  const { chatId, s, lang, pre, message, parsed } = x;
  const code = parsed.code;
  const p = fun.poems.poem(code, pre.n || fun.randInt(1, fun.poems.count(code)));
  const rows = [[btn(t(lang, `fal.btn_${code}_again`), `fn:f:${code}`), urlBtn(t(lang, 'fal.btn_ganjoor'), p.url)]];
  return say(ctx, chatId, s, poemText(lang, message.from, code, p), rows, `fun-${code}`, reply(message));
}

/* 🍉 Yalda night (the eve of 1 Dey, the longest night): Hafez, as families read him that night, or the jug fortune
 * (fal-e kuzeh: a token drawn from a jug while a dobeyti is recited; here a dobeyti of Baba Taher). Works all year;
 * from 20 Aban it counts the days, and on 30 Azar it says tonight is the night. */
function yaldaWhen(lang, s) {
  const j = todayIn('j', s, lang);
  const days = fun.fal.toYalda(j.m, j.d);
  if (days === 0) return t(lang, 'fal.yl_tonight');
  return days > 0 && days <= 40 ? t(lang, 'fal.yl_days', { n: num(lang, days) }) : '';
}

async function yalda(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const when = yaldaWhen(lang, s);
  const intro = t(lang, pre.kuzeh ? 'fal.yl_kuzeh_how' : 'fal.yl_intro', { text: esc(fun.pick(flist(lang, 'yalda_intro'))) });
  const head = [t(lang, pre.kuzeh ? 'fal.yl_title_k' : 'fal.yl_title'), ...(when ? [when] : []), intro, ''];
  const tail = ['', t(lang, 'fal.yl_wish')];
  if (pre.kuzeh) {
    const p = fun.poems.poem('babataher', pre.n || fun.randInt(1, fun.poems.count('babataher')));
    const rows = [[btn(t(lang, 'fal.btn_yl_kuzeh_again'), 'fn:f:yalda:k'), btn(t(lang, 'fal.btn_yl_hafez'), 'fn:f:yalda')], [urlBtn(t(lang, 'fal.btn_ganjoor'), p.url)]];
    return say(ctx, chatId, s, [...head, poemText(lang, message.from, 'babataher', p, 'fal.yl_kuzeh_title'), ...tail].join('\n'), rows, 'fun-yalda', reply(message));
  }
  const g = fun.fal.ghazal(pre.n || fun.randInt(1, fun.fal.HAFEZ_COUNT));
  const rows = [[btn(t(lang, 'fal.btn_yl_again'), 'fn:f:yalda'), btn(t(lang, 'fal.btn_yl_kuzeh'), 'fn:f:yalda:k')], [urlBtn(t(lang, 'fal.btn_ganjoor'), `https://ganjoor.net/hafez/ghazal/sh${g.n}`)]];
  return say(ctx, chatId, s, [...head, hafezText(lang, message.from, g, 'fal.yl_hafez_title'), ...tail].join('\n'), rows, 'fun-yalda', reply(message));
}

/* A card's name and meaning in the language: { name, meaning } (a reversed card has its own meaning). */
function card(lang, c) {
  const name = flist(lang, 'tarot_names')[c.card] || '';
  const meaning = flist(lang, c.reversed ? 'tarot_rev' : 'tarot_up')[c.card] || '';
  return { name: t(lang, c.reversed ? 'fal.card_rev' : 'fal.card_up', { name: esc(name) }), meaning: esc(meaning) };
}

async function tarot(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const r = reply(message);
  const me = nameOf(message.from);
  const again = [[btn(t(lang, 'fal.btn_tarot1'), 'fn:f:tarot:1'), btn(t(lang, 'fal.btn_tarot3'), 'fn:f:tarot:3')]];
  if (pre.mode === 'three') {
    const lines = [t(lang, 'fal.tarot3_title', { user: me })];
    fun.fal.draw(3).forEach((c, i) => {
      const k = card(lang, c);
      lines.push('', t(lang, 'fal.tarot3_card', { pos: t(lang, `fal.pos_${i + 1}`), card: k.name }), rtl(lang, k.meaning));
    });
    lines.push('', t(lang, 'fal.tarot_note'));
    return say(ctx, chatId, s, lines.join('\n'), again, 'fun-tarot3', r);
  }
  const [c] = fun.fal.draw(1);
  const k = card(lang, c);
  const lines = [pre.mode === 'yesno' ? t(lang, 'fal.tarot_q', { user: me, q: iso(pre.q, 120) }) : t(lang, 'fal.tarot_title', { user: me }), '',
    t(lang, 'fal.tarot_card', { card: k.name }), rtl(lang, k.meaning)];
  if (pre.mode === 'yesno') lines.push('', t(lang, `fal.yn_${fun.fal.answer(c)}`));
  lines.push('', t(lang, 'fal.tarot_note'));
  const text = lines.join('\n');
  const turned = c.reversed ? await reversedPhoto(c.card) : null;
  const send1 = (photo) => tryCall(ctx, 'sendPhoto', { chat_id: chatId, photo, caption: text, parse_mode: 'HTML', reply_markup: markup(again), ...r }, 'fun-tarot');
  let m = turned ? await send1(turned.photo) : null;
  if (m && turned && !turned.cached) await rememberReversed(c.card, m);
  if (!m) m = await send1(fun.fal.image(c.card));
  if (!m) return say(ctx, chatId, s, text, again, 'fun-tarot', r);
  if (s && Number(s.fun_clean) && chatId < 0) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
  return m;
}

/*
 * A reversed card's picture, upside down. Telegram can't turn a picture, so the first time a card comes up
 * reversed its 500 px JPEG is downloaded, turned here and uploaded (well under a second of work); Telegram's
 * file_id is then kept (aegis_kv «tarot_rev»: card → file_id), so later readings send it at once. null when
 * the picture can't be had: the reading then shows the upright picture with the «reversed» label, as before.
 */
async function reversedPhoto(card) {
  const cache = parseJson(await kv.get('tarot_rev'), {}) || {};
  if (cache[card]) return { photo: cache[card], cached: true };
  try {
    const res = await outFetch(fun.fal.image(card), { headers: { 'User-Agent': 'AegisBot/1.0 (Telegram group bot; tarot card picture)' } }, { source: 'tarot', slowMs: 4000, rate: true });
    if (!res.ok) return null;
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      const b = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      size += b.length;
      if (size > 2000000) return null;
      chunks.push(b);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const b of chunks) {
      bytes.set(b, at);
      at += b.length;
    }
    const pic = img.rotate(img.decodeImage(bytes, { maxPixels: 1500000 }), 180);
    return { photo: new InputFile(img.encodeJpeg(pic, 86), `tarot-${card}-reversed.jpg`, { type: 'image/jpeg' }), cached: false };
  } catch (err) {
    console.warn(`tarot ${card} reversed: ${(err && err.message) || err}`);
    return null;
  }
}

async function rememberReversed(card, m) {
  const sizes = (m && m.photo) || [];
  const best = sizes[sizes.length - 1];
  if (!best || !best.file_id) return;
  const cache = parseJson(await kv.get('tarot_rev'), {}) || {};
  cache[card] = best.file_id;
  await kv.set(null, 'tarot_rev', JSON.stringify(cache));
}

const signName = (lang, i) => String(flist(lang, 'signs')[i] || '').split('|')[0].trim();
const signRows = (lang, code = 'horo') => [0, 1, 2, 3].map((r) => [0, 1, 2].map((c) => {
  const i = r * 3 + c;
  return btn(`${fun.fal.SIGNS[i]} ${signName(lang, i)}`, `fn:f:${code}:${i}`);
}));
const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

async function horoscope(ctx, x) {
  const { chatId, s, lang, pre, message, priv, day } = x;
  const r = reply(message);
  let sign = pre.sign;
  if (sign === null && !priv) {
    const b = await fun.birthdayOf(chatId, message.from.id);
    if (b) sign = fun.fal.signOf(b.cal, Number(b.month), Number(b.day));
  }
  if (sign === null) return say(ctx, chatId, s, t(lang, 'fal.horo_pick'), signRows(lang), 'fun-horo-pick', r);
  const pools = { love: flist(lang, 'horo_love'), work: flist(lang, 'horo_work'), health: flist(lang, 'horo_health'), advice: flist(lang, 'horo_advice'), color: flist(lang, 'colors') };
  const sizes = Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length]));
  const h = fun.fal.horoscope(sign, day, sizes);
  const rg = fun.fal.range(sign);
  const dates = isRtl(lang) ? t(lang, 'fal.horo_month', { month: t(lang, `fun.month_j_${sign + 1}`) })
    : t(lang, 'fal.horo_dates', { from: dateText(lang, 'g', rg.from[0], rg.from[1]), to: dateText(lang, 'g', rg.to[0], rg.to[1]) });
  const text = [t(lang, 'fal.horo_title', { symbol: fun.fal.SIGNS[sign], sign: esc(signName(lang, sign)), dates }),
    t(lang, 'fal.horo_element', { element: t(lang, `fal.el_${fun.fal.ELEMENTS[sign % 4]}`) }), '',
    t(lang, 'fal.horo_love', { stars: stars(h.stars.love), text: esc(pools.love[h.love]) }),
    t(lang, 'fal.horo_work', { stars: stars(h.stars.work), text: esc(pools.work[h.work]) }),
    t(lang, 'fal.horo_health', { stars: stars(h.stars.health), text: esc(pools.health[h.health]) }),
    t(lang, 'fal.horo_advice', { text: esc(pools.advice[h.advice]) }),
    t(lang, 'fal.horo_lucky', { color: esc(pools.color[h.color]), n: num(lang, h.number) }), '', t(lang, 'fal.horo_note')].join('\n');
  return say(ctx, chatId, s, text, [[btn(t(lang, 'fal.btn_signs'), 'fn:f:horo:p')]], 'fun-horo', r);
}

/* 1–9, then the master numbers 11 and 22 */
const NUMBER_ROW = { 11: 9, 22: 10 };
async function abjad(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const r = reply(message);
  const res = fun.fal.numerology(pre.name);
  if (!res) return say(ctx, chatId, s, t(lang, 'fal.abjad_none'), null, 'fun-abjad', r);
  const [title, meaning] = String(flist(lang, 'numbers')[NUMBER_ROW[res.number] ?? res.number - 1] || '|').split('|').map((y) => y.trim());
  const text = [t(lang, 'fal.abjad_title', { name: iso(pre.name, 40) }), t(lang, `fal.sys_${res.system}`, { total: num(lang, res.total) }),
    t(lang, 'fal.abjad_number', { n: num(lang, res.number), title: esc(title) }), rtl(lang, esc(meaning)), '', t(lang, 'fal.abjad_note')].join('\n');
  return say(ctx, chatId, s, text, null, 'fun-abjad', r);
}

async function coffee(ctx, x) {
  const { chatId, s, lang, message } = x;
  const shot = message.reply_to_message && message.reply_to_message.photo;
  if (Array.isArray(shot) && shot.length) return cupReading(ctx, x, cupSize(shot));
  const items = flist(lang, 'coffee');
  const lines = [t(lang, 'fal.coffee_title', { user: nameOf(message.from) }), ''];
  for (const i of fun.fal.symbols(items.length, 3)) {
    const [emoji, name, meaning] = items[i].split('|').map((y) => y.trim());
    lines.push(t(lang, 'fal.coffee_line', { emoji, name: esc(name), meaning: esc(meaning) }));
  }
  lines.push('', t(lang, 'fal.coffee_note'));
  if (await kv.get('gemini_model')) lines.push(t(lang, 'fal.cup_hint'));
  return say(ctx, chatId, s, lines.join('\n'), [[btn(t(lang, 'fal.btn_coffee'), 'fn:f:coffee')]], 'fun-coffee', reply(message));
}

/*
 * ☕ A reading of the member's own cup: /coffee (or the coffee word) as a reply to a photo of it, or «☕ Read my cup» under a
 * photo sent to Aegis in private. The photo goes to Gemini with the bot owner's key (the shared daily limit) and isn't kept;
 * a photo that isn't a coffee cup gets a friendly «that's not a cup». For fun only.
 */
const CUP_MAX_BYTES = 4 * 1024 * 1024;
const cupSystem = (name) => 'You read coffee cups (Turkish and Persian style) for fun. You get a photo. If it does not clearly show the inside of a cup '
  + 'or its saucer with coffee grounds, reply with the single word NOCUP. Otherwise name 3 to 5 shapes you can really see in the grounds and where they '
  + 'are (near the rim: soon; the bottom: later; the handle side: home and family), each with a short, warm, traditional meaning, then end with one '
  + `kind sentence. Never predict death, illness, accidents or anything frightening; no medical, money or legal advice. Write in ${name}, at most `
  + 'about 160 words, in plain sentences: no headings, no tables, no markdown.';

/* the size of a photo to send: the largest one up to 1280 px on its longer side */
function cupSize(sizes) {
  const fit = sizes.filter((p) => Math.max(Number(p.width) || 0, Number(p.height) || 0) <= 1280);
  const p = fit.length ? fit[fit.length - 1] : sizes[0];
  return { id: p.file_id, size: Number(p.file_size) || 0 };
}

async function cupReading(ctx, x, photo, extra = null) {
  const { message, chatId, s, lang } = x;
  const r = extra || reply(message);
  const bad = () => say(ctx, chatId, s, t(lang, 'fal.cup_bad'), null, 'fun-cup-bad', r);
  if (!photo || !photo.id || photo.size > CUP_MAX_BYTES) return bad();
  const bytes = await tryCall(ctx, 'getFileContent', { file_id: photo.id }, 'fun-cup-get');
  const kind = bytes && bytes.length ? img.sniff(bytes) : null;
  if (!kind || bytes.length > CUP_MAX_BYTES || (kind !== 'jpeg' && kind !== 'png')) return bad();
  const res = await aiCall(ctx, x, 'Read this coffee cup.', cupSystem(TR_LANGS[lang] || 'English'),
    'fun-cup', { image: { mime: `image/${kind}`, data: base64(bytes) }, max: 900 }, r);
  if (!res) return null;
  if (/^\W*NOCUP\b/i.test(res.text)) return say(ctx, chatId, s, t(lang, 'fal.cup_none'), null, 'fun-cup-none', r);
  const text = [t(lang, 'fal.cup_title', { user: nameOf(message.from) }), '', aiHtml(res.text), '', t(lang, 'fal.cup_note')].join('\n');
  return say(ctx, chatId, s, text, null, 'fun-cup', r);
}

/* «☕ Read my cup» under a photo sent in private (ui/media.js): the coffee reading's cooldown and daily limit, then the reading. */
export async function cupFromJob(ctx, user, fileId) {
  const lang = user.lang;
  const use = await fun.claimUse(0, user.user_id, 'coffee', fun.conf(null, 'coffee'), dayOf(null, lang));
  if (use !== 'ok') {
    const text = use === 'daily' ? t(lang, 'fun.limit_daily', { n: num(lang, fun.conf(null, 'coffee').daily) }) : t(lang, 'fun.limit_wait', { time: dur(lang, use.wait) });
    return send(ctx, user.user_id, text, null, 'fun-limit');
  }
  const from = { id: user.user_id, first_name: user.first_name || '', last_name: user.last_name || '' };
  return cupReading(ctx, { message: { from, chat: { id: user.user_id, type: 'private' } }, chatId: user.user_id, s: null, lang }, { id: fileId, size: 0 }, {});
}

/* ---------- 💱 prices ---------- */

const P = fun.prices;
/* a currency's name (the first of its words) */
const curName = (lang, code) => inline(lang, `fun.cur_${code}`).split('|')[0].trim();
/* a currency a member typed: its code or one of its names, in any of our languages */
function curFrom(text) {
  const w = norm(text);
  if (!w) return null;
  if (P.KNOWN.includes(w)) return w;
  for (const l of LANGS) for (const c of P.KNOWN) if (t(l, `fun.cur_${c}`).split('|').some((x) => norm(x) === w)) return c;
  return null;
}
const unitOf = (lang, code) => (code === 'irt' ? curName(lang, 'irt') : (P.SYM[code] || code.toUpperCase()));
const agoOf = (lang, sec) => dur(lang, Math.max(60, Math.round(Math.max(0, sec) / 60) * 60));

/* The price list (or a conversion) in `base`: { text, rows } */
async function priceView(lang, base, conv = null, now = nowSec()) {
  const from = conv && conv.cur;
  const ir = base === 'irt' || from === 'irt' ? await P.iran(now) : null;
  const w = base !== 'irt' || (from && from !== 'irt' && !(ir && ir.r[from])) ? await P.world(now) : null;
  const src = base === 'irt' ? ir : w;
  const foot = [];
  if (src && src.stale) foot.push(t(lang, 'fun.cu_stale', { ago: agoOf(lang, now - Number(src.at)) }));
  if (base === 'irt' && ir) foot.push(t(lang, 'fun.cu_src_ir', { ago: agoOf(lang, now - (Number(ir.ts) || Number(ir.at))) }));
  else if (w) foot.push(t(lang, 'fun.cu_src_w', { src: w.src === 'er' ? 'ExchangeRate-API' : 'currency-api', date: esc(String(w.date || '').replace(/\d/g, (d) => num(lang, Number(d)))) }));
  const change = [[btn(t(lang, 'fun.btn_cu_refresh'), `fn:cu:r:${base}`), btn(t(lang, 'fun.btn_cu_change', { cur: `${P.FLAG[base]} ${curName(lang, base)}` }), `fn:cu:p:${base}`)]];
  if (conv) {
    const to = from !== base ? base : (base === 'usd' ? 'eur' : 'usd');
    const v = P.convert(conv.amt, from, to, ir, w);
    if (!v) return { text: t(lang, src ? 'fun.cu_conv_none' : 'fun.cu_none', { from: esc(curName(lang, from)), to: esc(curName(lang, to)) }), rows: null };
    const value = v < 0.000001 ? `< ${num(lang, 0.000001)}` : num(lang, P.round(v)); /* never «3.4e-9» */
    return { text: [t(lang, 'fun.cu_conv', { amount: num(lang, P.round(conv.amt)), from: esc(curName(lang, from)), value, to: esc(curName(lang, to)) }), '', ...foot].join('\n'), rows: change };
  }
  const tb = P.table(base, ir, w);
  if (!tb) return { text: t(lang, 'fun.cu_none'), rows: change };
  const line = (r, kind) => t(lang, 'fun.cu_line', {
    flag: kind === 'gold' ? '🟡' : P.FLAG[r.code],
    name: esc(r.mult > 1 ? inline(lang, 'fun.cu_per', { n: num(lang, r.mult), name: curName(lang, r.code) }) : (kind === 'gold' ? inline(lang, `fun.cug_${r.code}`) : curName(lang, r.code))),
    price: num(lang, P.round(r.v)),
    unit: esc(unitOf(lang, r.unit)),
    change: r.ch ? ` ${inline(lang, r.ch > 0 ? 'fun.cu_up' : 'fun.cu_down', { n: num(lang, Math.abs(r.ch)) })}` : '',
  });
  const lines = [t(lang, 'fun.cu_title', { cur: `${P.FLAG[base]} ${esc(curName(lang, base))}` })];
  for (const kind of ['fx', 'gold', 'crypto']) {
    if (!tb[kind].length) continue;
    lines.push('', t(lang, `fun.cu_${kind}`), ...tb[kind].map((r) => line(r, kind)));
  }
  lines.push('', ...foot);
  return { text: lines.join('\n'), rows: change };
}

/* /currency: the list in the member's currency (their choice, else their language's), or «/currency 100 usd» */
async function pricesReply(ctx, x) {
  const { chatId, s, lang, message, pre } = x;
  const base = P.baseOf(await users.get(message.from.id), lang);
  const view = await priceView(lang, base, pre.cur ? pre : null);
  return say(ctx, chatId, s, view.text, view.rows, 'fun-currency', reply(message));
}

/*
 * fn:cu:r:<cur> refreshes the list · fn:cu:p:<cur> shows the currencies to choose from · fn:cu:s:<cur> shows the
 * list in that one — saved as the member's own in private; in a group only that message changes, and only the
 * member who asked may press.
 */
async function pricesButton(ctx, cq, parts) {
  const msg = cq.message;
  const [, , op, code] = parts;
  if (!msg || msg.chat.type === 'channel' || !['r', 'p', 's'].includes(op) || !P.CHOICES.includes(code)) return answer(ctx);
  const priv = msg.chat.type === 'private';
  const u = await users.get(cq.from.id);
  let lang = u && Number(u.lang_set) ? u.lang : pickLang(cq.from.language_code);
  if (!priv) {
    const chat = await chats.get(msg.chat.id);
    if (!chat || !Number(chat.registered)) return answer(ctx);
    const s = await settings.all(ctx, chat.chat_id);
    if (!flag(s, 'fun_on') || !fun.conf(s, 'currency').on) return answer(ctx, t(lang, 'fun.cu_off'), true);
    const asker = msg.reply_to_message && msg.reply_to_message.from;
    if (asker && asker.id !== cq.from.id) return answer(ctx, t(lang, 'fun.cu_not_yours'), true);
    lang = chat.lang;
  }
  const place = { chat_id: msg.chat.id, message_id: msg.message_id };
  if (op === 'p') {
    const rows = [];
    for (let i = 0; i < P.CHOICES.length; i += 3) rows.push(P.CHOICES.slice(i, i + 3).map((c) => btn(`${c === code ? '• ' : ''}${P.FLAG[c]} ${curName(lang, c)}`, `fn:cu:s:${c}`)));
    rows.push([btn(t(lang, 'common.back'), `fn:cu:r:${code}`)]);
    await tryCall(ctx, 'editMessageReplyMarkup', { ...place, reply_markup: markup(rows) }, 'fun-currency-pick');
    return answer(ctx);
  }
  if (op === 's' && priv) await users.setCurrency(cq.from.id, code);
  const view = await priceView(lang, code);
  await edit(ctx, place, view.text, view.rows, 'fun-currency');
  if (op !== 's') return answer(ctx);
  return answer(ctx, t(lang, priv ? 'fun.cu_saved' : 'fun.cu_here_only', { cur: curName(lang, code) }).replace(RLM, ''), !priv);
}

/* ---------- 🌤 the weather ---------- */

const W = fun.weather;
const placeName = (p, lang) => [p.n, p.a && p.a !== p.n ? p.a : '', p.c].filter(Boolean).join(isRtl(lang) ? '، ' : ', ');

/* Now and three days at a place: { text, rows }; others = more places of the same name, as buttons */
async function weatherView(lang, place, others = []) {
  const f = await W.forecast(place);
  if (!f) return { text: t(lang, 'fun.wx_down'), rows: null };
  const deg = (v) => num(lang, Math.round(v));
  const now = W.sky(f.code, f.day);
  const lines = [t(lang, 'fun.wx_title', { place: iso(placeName(place, lang), 120) }),
    t(lang, 'fun.wx_now', { e: now.e, sky: inline(lang, `fun.wx_k_${now.k}`), temp: deg(f.temp), feels: deg(f.feels === null ? f.temp : f.feels) })];
  if (f.hum !== null && f.wind !== null) lines.push(t(lang, 'fun.wx_air', { hum: deg(f.hum), wind: deg(f.wind) }));
  if (f.days[0] && f.days[0].sunrise && f.days[0].sunset) lines.push(t(lang, 'fun.wx_sun', { rise: digitsIn(lang, f.days[0].sunrise), set: digitsIn(lang, f.days[0].sunset) }));
  lines.push('');
  f.days.forEach((d, i) => {
    const k = W.sky(d.code);
    lines.push(t(lang, 'fun.wx_day', { day: inline(lang, `fun.wx_d${i}`), e: k.e, sky: inline(lang, `fun.wx_k_${k.k}`), min: deg(d.min), max: deg(d.max),
      rain: d.rain ? ` · ${inline(lang, 'fun.wx_rain', { n: num(lang, d.rain) })}` : '' }));
  });
  lines.push('', t(lang, 'fun.wx_src', { time: digitsIn(lang, f.time) }));
  const rows = place.id ? [[btn(t(lang, 'fun.btn_wx_refresh'), `fn:wx:r:${place.id}`), btn(t(lang, 'fun.btn_wx_save'), `fn:wx:s:${place.id}`)]] : [];
  const seen = new Set([placeName(place, lang)]); /* parts of a city often carry its name: one button per name */
  for (const o of others) {
    const name = placeName(o, lang);
    if (!o.id || seen.has(name) || seen.size > 3) continue;
    seen.add(name);
    rows.push([btn(`📍 ${short(name, 56)}`, `fn:wx:i:${o.id}`)]);
  }
  return { text: lines.join('\n'), rows };
}

/* /weather <place>, or the member's saved city. A word with a place nobody knows stays quiet (it may be ordinary chat). */
async function weatherReply(ctx, x) {
  const { chatId, s, lang, message, pre, parsed } = x;
  const r = reply(message);
  let place;
  let others = [];
  if (pre.q) {
    const found = await W.search(pre.q, lang);
    if (found === null) return say(ctx, chatId, s, t(lang, 'fun.wx_down'), null, 'fun-weather', r);
    if (!found.length) return parsed.slash ? say(ctx, chatId, s, t(lang, 'fun.wx_not_found', { q: esc(short(pre.q, 40)) }), null, 'fun-weather', r) : null;
    [place, ...others] = found;
  } else {
    place = W.saved((await users.get(message.from.id) || {}).city);
    if (!place) return say(ctx, chatId, s, t(lang, 'fun.usage_weather'), null, 'fun-weather', r);
  }
  const view = await weatherView(lang, place, others);
  return say(ctx, chatId, s, view.text, view.rows, 'fun-weather', r);
}

/* fn:wx:r:<id> refreshes · fn:wx:i:<id> shows another place of that name · fn:wx:s:<id> saves the place as the member's city. In a group only the asker presses. */
async function weatherButton(ctx, cq, parts) {
  const msg = cq.message;
  const [, , op, raw] = parts;
  const id = toInt(raw);
  if (!msg || msg.chat.type === 'channel' || !['r', 'i', 's'].includes(op) || !id || id <= 0) return answer(ctx);
  const u = await users.get(cq.from.id);
  let lang = u && Number(u.lang_set) ? u.lang : pickLang(cq.from.language_code);
  if (msg.chat.type !== 'private') {
    const chat = await chats.get(msg.chat.id);
    if (!chat || !Number(chat.registered)) return answer(ctx);
    const s = await settings.all(ctx, chat.chat_id);
    if (!flag(s, 'fun_on') || !fun.conf(s, 'weather').on) return answer(ctx, t(lang, 'fun.wx_off'), true);
    const asker = msg.reply_to_message && msg.reply_to_message.from;
    if (asker && asker.id !== cq.from.id) return answer(ctx, t(lang, 'fun.cu_not_yours'), true);
    lang = chat.lang;
  }
  const place = await W.byId(id, lang);
  if (!place) return answer(ctx, t(lang, 'fun.wx_down').replace(RLM, ''), true);
  if (op === 's') {
    await users.setCity(cq.from.id, place);
    return answer(ctx, t(lang, 'fun.wx_saved', { place: placeName(place, lang) }).replace(RLM, ''), true);
  }
  const view = await weatherView(lang, place);
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, view.text, view.rows, 'fun-weather');
  return answer(ctx);
}

/* ---------- religious readings ---------- */

async function faithReading(ctx, x) {
  const { chatId, s, lang, message, parsed } = x;
  const r = reply(message);
  const F = fun.faith;
  const me = nameOf(message.from);
  if (parsed.code === 'quran') {
    const v = F.istikhara();
    const tr = lang === 'ar' ? null : await F.translation(v.surah, v.ayah, lang); /* in Arabic the verse is its own text */
    const lines = [t(lang, 'fal.qr_title', { user: me, page: num(lang, v.page) }), '',
      /* in Arabic the name is already Arabic, so {arabic} carries the surah's number there */
      t(lang, 'fal.qr_ref', { surah: esc(F.surahName(v.surah, lang)), arabic: lang === 'ar' ? num(lang, v.surah) : esc(F.surahArabic(v.surah)), ayah: num(lang, v.ayah) }),
      `\u200F<blockquote>${esc(v.text)}</blockquote>`];
    if (tr) lines.push(t(lang, 'fal.qr_tr'), rtl(lang, esc(tr)));
    else if (lang !== 'ar') lines.push(t(lang, 'fal.qr_no_tr'));
    lines.push('', t(lang, 'fal.qr_guide'), '', t(lang, 'fal.qr_note'));
    return say(ctx, chatId, s, lines.join('\n'), [[urlBtn(t(lang, 'fal.btn_quran_com'), `https://quran.com/${v.surah}/${v.ayah}`)]], 'fun-quran', r);
  }
  if (parsed.code === 'tasbih') {
    const b = F.tasbih();
    const lines = [t(lang, 'fal.tb_title', { user: me }), '', t(lang, 'fal.tb_count', { n: num(lang, b.beads), left: num(lang, b.good ? 1 : 2) }),
      t(lang, b.good ? 'fal.tb_good' : 'fal.tb_bad'), '', t(lang, 'fal.tb_note')];
    return say(ctx, chatId, s, lines.join('\n'), null, 'fun-tasbih', r);
  }
  const i = fun.randInt(0, F.PROPHETS - 1);
  const [name, text] = String(flist(lang, 'anbia')[i] || '|').split('|').map((y) => esc(y.trim()));
  const lines = [t(lang, 'fal.an_title', { user: me }), '', rtl(lang, `<b>${name}</b>`), rtl(lang, text), '', t(lang, 'fal.an_note')];
  return say(ctx, chatId, s, lines.join('\n'), [[btn(t(lang, 'fal.btn_anbia'), 'fn:f:anbia')]], 'fun-anbia', r);
}

/* ---------- drawn readings ---------- */

async function drawReading(ctx, x) {
  const { chatId, s, lang, pre, message, parsed } = x;
  const r = reply(message);
  const D = fun.draw;
  const code = parsed.code;
  const me = nameOf(message.from);
  const two = (k) => String(k || '|').split('|').map((y) => esc(y.trim()));
  const out = (lines, view, rows) => say(ctx, chatId, s, [...lines, '', t(lang, `fal.${code}_note`)].join('\n'), rows, view, r);
  const pos = (i, n) => (n === 3 ? `${t(lang, `fal.pos_${i + 1}`)}: ` : '');
  if (code === 'cards') {
    const n = pre.n || 3;
    const ranks = flist(lang, 'cd_ranks');
    const suits = flist(lang, 'cd_suits');
    const lines = [t(lang, n === 3 ? 'fal.cards_title3' : 'fal.cards_title1', { user: me })];
    for (const [i, c] of D.picks(52, n).entries()) {
      lines.push('', rtl(lang, `${pos(i, n)}<b>${esc(inline(lang, 'fal.cd_name', { rank: ranks[c % 13], suit: suits[Math.floor(c / 13)] }))}</b> ${D.cardGlyph(c)}`),
        rtl(lang, esc(flist(lang, 'cd_mean')[c] || '')));
    }
    return out(lines, 'fun-cards', [[btn(t(lang, 'fal.btn_cards1'), 'fn:f:cards:1'), btn(t(lang, 'fal.btn_cards3'), 'fn:f:cards:3')]]);
  }
  if (code === 'runes') {
    const n = pre.n || 1;
    const lines = [t(lang, n === 3 ? 'fal.runes_title3' : 'fal.runes_title1', { user: me })];
    for (const [i, { rune, reversed }] of D.runes(n).entries()) {
      const [name, kw] = two(flist(lang, 'rune_names')[rune]);
      lines.push('', rtl(lang, `${pos(i, n)}<b>${D.RUNES[rune]} ${name}</b> — ${kw} ${inline(lang, reversed ? 'fal.rn_rev' : 'fal.rn_up')}`),
        rtl(lang, esc(flist(lang, reversed ? 'rune_rev' : 'rune_up')[rune] || '')));
    }
    return out(lines, 'fun-runes', [[btn(t(lang, 'fal.btn_rune1'), 'fn:f:runes:1'), btn(t(lang, 'fal.btn_rune3'), 'fn:f:runes:3')]]);
  }
  if (code === 'iching') {
    const c = D.iching();
    const hex = (h) => {
      const [name, text] = two(flist(lang, 'iching')[h - 1]);
      return { title: `<b>${D.hexGlyph(h)} ${num(lang, h)}. ${name}</b>`, text };
    };
    const a = hex(c.hex);
    const lines = [pre.q ? t(lang, 'fal.iching_q', { user: me, q: iso(pre.q, 120) }) : t(lang, 'fal.iching_title', { user: me }), '', rtl(lang, a.title)];
    for (let i = 5; i >= 0; i -= 1) {
      const mark = c.changing.includes(i + 1) ? (c.lines[i] ? ' ○' : ' ×') : '';
      lines.push(rtl(lang, `<code>${c.lines[i] ? '━━━━━━━' : '━━━ ━━━'}${mark}</code>`));
    }
    lines.push(rtl(lang, a.text), '');
    if (c.to) {
      const b = hex(c.to);
      lines.push(t(lang, 'fal.ic_changing', { lines: c.changing.map((v) => num(lang, v)).join(t(lang, 'common.sep')), hex: b.title }), rtl(lang, b.text));
    } else lines.push(t(lang, 'fal.ic_none'));
    return out(lines, 'fun-iching', [[btn(t(lang, 'fal.btn_iching'), 'fn:f:iching')]]);
  }
  if (code === 'tas') {
    const roll = D.dice();
    const sum = roll.reduce((a, b) => a + b, 0);
    const [title, text] = two(flist(lang, 'tas')[sum - 3]);
    return out([t(lang, 'fal.tas_title', { user: me, faces: roll.map((v) => D.FACES[v - 1]).join(' '), sum: num(lang, sum) }), '', t(lang, 'fal.tas_mean', { title, text })],
      'fun-tas', [[btn(t(lang, 'fal.btn_tas'), 'fn:f:tas')]]);
  }
  const n = pre.n || 3;
  const cards = D.picks(36, n);
  const lines = [t(lang, n === 3 ? 'fal.lenormand_title3' : 'fal.lenormand_title1', { user: me })];
  for (const [i, c] of cards.entries()) {
    const [name, text] = two(flist(lang, 'lenormand')[c]);
    lines.push('', rtl(lang, `${pos(i, n)}${D.LENORMAND[c]} <b>${num(lang, c + 1)}. ${name}</b>`), rtl(lang, text));
  }
  if (n === 3) lines.push('', t(lang, 'fal.ln_sum', { list: cards.map((c) => two(flist(lang, 'lenormand')[c])[0]).join(' → ') }));
  return out(lines, 'fun-lenormand', [[btn(t(lang, 'fal.btn_len1'), 'fn:f:lenormand:1'), btn(t(lang, 'fal.btn_len3'), 'fn:f:lenormand:3')]]);
}

/* ---------- birth readings ---------- */

/* the 12 birth months: Persian month names in Persian, signs elsewhere */
const bmRows = (lang) => [0, 1, 2, 3].map((r) => [0, 1, 2].map((c) => {
  const i = r * 3 + c;
  const label = isRtl(lang) ? t(lang, `fun.month_j_${i + 1}`).replace(RLM, '') : `${fun.fal.SIGNS[i]} ${signName(lang, i)}`;
  return btn(label, `fn:f:birthmonth:${i}`);
}));

async function birthReading(ctx, x) {
  const { chatId, s, lang, pre, message, parsed, priv } = x;
  const r = reply(message);
  const B = fun.birth;
  const code = parsed.code;
  const typed = (dt) => digitsIn(lang, `${dt.y}/${dt.m}/${dt.d}`);
  const out = (lines, view, rows = null) => say(ctx, chatId, s, [...lines, '', t(lang, 'fal.birth_note')].join('\n'), rows, view, r);
  if (code === 'birthmonth') {
    let sign = pre.sign;
    if (sign === null && !priv) {
      const b = await fun.birthdayOf(chatId, message.from.id);
      if (b) sign = fun.fal.signOf(b.cal, Number(b.month), Number(b.day));
    }
    if (sign === null) return say(ctx, chatId, s, t(lang, 'fal.bm_pick'), bmRows(lang), 'fun-birthmonth-pick', r);
    const L = (k) => esc(flist(lang, k)[sign] || '');
    const [color, stone, day, n] = String(flist(lang, 'bm_lucky')[sign] || '').split('|').map((y) => esc(y.trim()));
    const rg = fun.fal.range(sign);
    const title = isRtl(lang) ? t(lang, 'fal.bm_title_m', { month: t(lang, `fun.month_j_${sign + 1}`), sign: esc(signName(lang, sign)), symbol: fun.fal.SIGNS[sign] })
      : t(lang, 'fal.bm_title', { sign: esc(signName(lang, sign)), symbol: fun.fal.SIGNS[sign],
        dates: t(lang, 'fal.horo_dates', { from: dateText(lang, 'g', rg.from[0], rg.from[1]), to: dateText(lang, 'g', rg.to[0], rg.to[1]) }) });
    const lines = [title, '',
    t(lang, 'fal.bm_traits', { text: L('bm_traits') }), t(lang, 'fal.bm_love', { text: L('bm_love') }), t(lang, 'fal.bm_work', { text: L('bm_work') }),
    t(lang, 'fal.bm_good', { text: L('bm_good') }), t(lang, 'fal.bm_bad', { text: L('bm_bad') }),
    t(lang, 'fal.bm_lucky', { color, stone, day, n: digitsIn(lang, n) })];
    return out(lines, 'fun-birthmonth', [[btn(t(lang, 'fal.btn_months'), 'fn:f:birthmonth:p')]]);
  }
  if (code === 'chinese') {
    const today = dateOf(nowSec(), tzOf(s ? s.tz : 'auto', lang));
    const cur = B.chinese(today.y, today.m, today.d);
    const animal = (i) => esc(String(flist(lang, 'cz_names')[i] || ''));
    const element = (i) => esc(String(flist(lang, 'cz_elements')[i] || '').split('|')[0]);
    const nowLine = t(lang, 'fal.cz_now', { emoji: B.ANIMALS[cur.animal], year: digitsIn(lang, cur.year), animal: animal(cur.animal), element: element(cur.element) });
    if (!pre.date && !pre.year) return out([nowLine, '', t(lang, 'fal.cz_pick')], 'fun-chinese-pick');
    const c = pre.date ? B.chinese(pre.date.gy, pre.date.gm, pre.date.gd) : B.chinese(pre.year);
    const L = (k) => esc(flist(lang, k)[c.animal] || '');
    const [nums, colors] = String(flist(lang, 'cz_lucky')[c.animal] || '').split('|').map((y) => esc(y.trim()));
    const lines = [t(lang, 'fal.cz_title', { emoji: B.ANIMALS[c.animal], animal: animal(c.animal), element: element(c.element), yy: t(lang, c.yang ? 'fal.cz_yang' : 'fal.cz_yin'),
      year: digitsIn(lang, c.year) }),
    t(lang, 'fal.cz_element', { text: esc(String(flist(lang, 'cz_elements')[c.element] || '').split('|')[1] || '') }), '',
    t(lang, 'fal.cz_traits', { text: L('cz_traits') }), t(lang, 'fal.cz_love', { text: L('cz_love') }), t(lang, 'fal.cz_work', { text: L('cz_work') }),
    t(lang, 'fal.cz_lucky', { numbers: nums, colors }), t(lang, 'fal.cz_friends', { list: B.trio(c.animal).map(animal).join(t(lang, 'common.sep')) }), '',
    t(lang, 'fal.cz_year', { year: digitsIn(lang, cur.year), animal: animal(cur.animal), text: t(lang, `fal.cz_rel_${B.relation(c.animal, cur.animal)}`) })];
    /* only a year was given: say on which day that Chinese year began (a Jalali year holds the next one's start, in Bahman) */
    const ny = pre.date ? null : B.newYear(pre.jalali ? pre.year + 1 : pre.year);
    if (ny && pre.jalali) {
      const [jy, jm, jd] = toJalali(pre.year + 1, ny.m, ny.d);
      lines.push('', t(lang, 'fal.cz_edge_j', { year: digitsIn(lang, jy), date: dateText(lang, 'j', jm, jd) }));
    } else if (ny) lines.push('', t(lang, 'fal.cz_edge_g', { year: digitsIn(lang, pre.year), date: dateText(lang, 'g', ny.m, ny.d) }));
    return out(lines, 'fun-chinese');
  }
  if (code === 'lifepath') {
    if (!pre.date) return out([t(lang, 'fal.lp_pick')], 'fun-lifepath-pick');
    const lp = B.lifePath(pre.date.gy, pre.date.gm, pre.date.gd);
    const [title, text] = String(flist(lang, 'lifepath')[{ 11: 9, 22: 10, 33: 11 }[lp.number] ?? lp.number - 1] || '|').split('|').map((y) => y.trim());
    return out([t(lang, 'fal.lp_title', { date: typed(pre.date) }), t(lang, 'fal.lp_steps', { steps: lp.steps.map((v) => num(lang, v)).join(' ← ') }), '',
      t(lang, 'fal.lp_number', { n: num(lang, lp.number), title: esc(title) }), rtl(lang, esc(text))], 'fun-lifepath');
  }
  if (!pre.date) return out([t(lang, 'fal.wd_pick')], 'fun-weekday-pick');
  const [day, text] = String(flist(lang, 'weekdays')[B.weekday(pre.date.gy, pre.date.gm, pre.date.gd)] || '|').split('|').map((y) => y.trim());
  return out([t(lang, 'fal.wd_title', { day: esc(day), date: typed(pre.date) }), '', rtl(lang, esc(text))], 'fun-weekday');
}

/* ---------- symbolic hours and the meaning of numbers ---------- */

const N = fun.numbers;
const HOUR_TYPES = ['mirror', 'reversed', 'triple', 'angel', 'sequence', 'repeat'];
/* digits in the language, leading zeros kept (12:05 → ۱۲:۰۵) */
const digitsIn = (lang, s) => String(s).replace(/[0-9]/g, (d) => num(lang, Number(d)));
const hourRows = (lang, s, priv) => pairs([...HOUR_TYPES, 'number'].filter((c) => priv || fun.conf(s, c).on).map((c) => btn(t(lang, `fal.hb_${c}`), `fn:f:${c}`)));
function timeMeaning(lang, h, m) {
  const k = N.timeKey(h, m);
  if (!k) return null;
  return { type: k.type, text: k.type === 'triple' ? flist(lang, 'angel3')[k.digit] : flist(lang, k.type)[k.i] };
}
/* The reading of a number as typed: its kinds, its own meaning (repeated, angel, sequence numbers), else its digits; its root. */
function numberLines(lang, d) {
  const lines = [t(lang, 'fal.nm_title', { n: digitsIn(lang, d) })];
  const kinds = N.kinds(d);
  if (kinds.length) lines.push(t(lang, 'fal.nm_kinds', { list: kinds.map((k) => t(lang, `fal.nk_${k}`)).join(t(lang, 'common.sep')) }));
  const own = N.own(d);
  const dg = N.digits(d);
  if (own) lines.push(rtl(lang, `💬 ${esc(flist(lang, own.list)[own.i])}`));
  else {
    lines.push(t(lang, 'fal.nm_digits'));
    for (const { digit, n } of dg.order) lines.push(rtl(lang, `• ${digitsIn(lang, digit)}${n > 1 ? ` ×${num(lang, n)}` : ''} — ${esc(flist(lang, 'digits')[digit])}`));
  }
  if (dg.sum && d.length > 1) {
    const title = String(flist(lang, 'numbers')[NUMBER_ROW[dg.root] ?? dg.root - 1] || '').split('|')[0];
    lines.push(t(lang, 'fal.nm_root', { sum: num(lang, dg.sum), root: num(lang, dg.root), title: esc(title) }));
  }
  return lines;
}

async function hours(ctx, x) {
  const { chatId, s, lang, pre, message, parsed, priv } = x;
  const r = reply(message);
  const code = parsed.code;
  const at = (h, m) => digitsIn(lang, `${N.pad2(h)}:${N.pad2(m)}`);
  const send0 = (lines, view) => say(ctx, chatId, s, [...lines, '', t(lang, 'fal.hr_note')].join('\n'), hourRows(lang, s, priv), view, r);
  if (pre.num) return send0(numberLines(lang, pre.num), 'fun-number');
  if (code === 'clock' || pre.time) {
    let h;
    let m;
    const now = !pre.time;
    if (pre.time) ({ h, m } = pre.time);
    else {
      const local = nowSec() + tzOf(s ? s.tz : 'auto', lang) * 60;
      h = Math.floor((local % 86400) / 3600);
      m = Math.floor((local % 3600) / 60);
    }
    const lines = [t(lang, now ? 'fal.hr_now' : 'fal.hr_time', { time: at(h, m) })];
    const mean = timeMeaning(lang, h, m);
    if (mean) lines.push(t(lang, `fal.hr_is_${mean.type}`), rtl(lang, `💬 ${esc(mean.text)}`));
    else lines.push(t(lang, 'fal.hr_none'));
    if (now) {
      const nx = N.next(h, m);
      if (nx.length) lines.push('', t(lang, 'fal.hr_next'), ...nx.map((n) => rtl(lang, `• ${digitsIn(lang, n.time)} — ${inline(lang, `fal.hr_t_${n.type}`)}`)));
      lines.push('', t(lang, 'fal.hr_types'), ...HOUR_TYPES.map((c) => t(lang, `fal.hr_ex_${c}`)));
    }
    return send0(lines, 'fun-clock');
  }
  const lines = [t(lang, `fal.hr_lt_${code}`), ''];
  const item = (key, text) => rtl(lang, `${key} — ${esc(text)}`);
  if (code === 'mirror') N.MIRROR.forEach((tm, i) => lines.push(item(digitsIn(lang, tm), flist(lang, 'mirror')[i])));
  if (code === 'reversed') N.REVERSED.forEach((tm, i) => lines.push(item(digitsIn(lang, tm), flist(lang, 'reversed')[i])));
  if (code === 'triple') {
    for (const dgt of [1, 2, 3, 4, 5, 0]) {
      const times = N.TRIPLE.filter((tm) => tm[4] === String(dgt)).map((tm) => digitsIn(lang, tm)).join(' · ');
      lines.push(item(times, flist(lang, 'angel3')[dgt]));
    }
  }
  if (code === 'angel') {
    for (let i = 0; i < 10; i += 1) lines.push(item(digitsIn(lang, String(i).repeat(3)), flist(lang, 'angel3')[i]));
    N.ANGEL_X.forEach((n, i) => lines.push(item(digitsIn(lang, n), flist(lang, 'angelx')[i])));
  }
  if (code === 'sequence') {
    N.SEQ_X.forEach((n, i) => lines.push(item(digitsIn(lang, n), flist(lang, 'seqx')[i])));
    lines.push('', t(lang, 'fal.hr_seq_note'));
  }
  if (code === 'repeat') {
    for (let i = 0; i < 10; i += 1) lines.push(item(digitsIn(lang, String(i).repeat(4)), flist(lang, 'rep4')[i]));
    lines.push('', t(lang, 'fal.hr_rep_note'));
  }
  if (code === 'number') {
    for (const [len, list, head] of [[2, 'rep2', 'nm_g2'], [3, 'angel3', 'nm_g3'], [4, 'rep4', 'nm_g4']]) {
      lines.push(t(lang, `fal.${head}`));
      for (let i = 0; i < 10; i += 1) lines.push(item(digitsIn(lang, String(i).repeat(len)), flist(lang, list)[i]));
      lines.push('');
    }
    lines.push(t(lang, 'fal.nm_how'));
  }
  return send0(lines, `fun-${code}`);
}

/* ---------- fonts ---------- */

/* Messages of at most `max` characters, cut between lines. */
/* ---------- films, books and music ---------- */

const C = fun.culture;
const REC_KIND = { movie: 'm', music: 'u', book: 'b' };
const REC_CODE = { m: 'movie', u: 'music', b: 'book' };
const ARABIC_SCRIPT = /[؀-ۿ]/;
const LATIN_SCRIPT = /[A-Za-z]/;
const PEOPLE_PAGE = 10;
const cultLine = (lang, key, i) => (t(lang, `cultlist.${key}`).split('\n')[i] || '').replace(RLM, '').trim();
const first = (lang, key) => inline(lang, key).split('|')[0].trim();
const matchKey = (s) => norm(s).replace(/\s+/g, '');
const SEP = { fa: '، ', ar: '، ', zh: '、' };
const genreNames = (lang, list) => list.map((g) => first(lang, `fun.cg_${g}`)).join(SEP[lang] || ', ');
/* a name in the reader's language: Persian readers get the Persian form, the work's own language its original, others Latin letters */
function personOf(lang, x, orig, fa, lat) {
  if (lang === 'fa') return fa || (ARABIC_SCRIPT.test(orig) ? orig : (lat || orig));
  if (lang === x.l) return orig;
  return lat || orig;
}
function titleOf(lang, k, x) {
  if (k === 'u') return { main: x.t, alt: x.tl && lang !== x.l && !(lang === 'fa' && ARABIC_SCRIPT.test(x.t)) ? x.tl : '' };
  const main = lang === 'fa' ? (x.fa || x.en || x.t) : (lang === x.l ? x.t : (x.en || x.t));
  return { main, alt: main !== x.t ? x.t : '' };
}
const artistOf = (lang, x) => personOf(lang, x, x.a, x.a_fa, x.a_lat);
const directorOf = (lang, x) => (lang === 'fa' && x.by_fa ? x.by_fa : x.by);

/* A typed filter: a genre or a language name (in any of the 13 languages), or an artist / author. */
function recFind(lang, k, text) {
  const q = matchKey(text);
  if (q.length < 2) return null;
  const names = (key) => LANGS.flatMap((l) => t(l, key).replace(RLM, '').split('|')).map(matchKey);
  for (const [i, g] of C.genres(k).entries()) if (g === q || names(`fun.cg_${g}`).includes(q)) return { spec: `g${i}` };
  for (const [i, l] of C.langs(k).entries()) if (l === q || names(`fun.cl_${l}`).includes(q)) return { spec: `l${i}` };
  if (q.length >= 3) {
    for (const [i, p] of C.people(k).entries()) {
      const x = C.items(k).find((y) => y.a === p);
      if ([x.a, x.a_fa, x.a_lat].filter(Boolean).map(matchKey).some((n) => n.includes(q) || (n.length >= 4 && q.includes(n)))) return { spec: `a${i}` };
    }
  }
  return null;
}

/* The label of a filter (for the title of a pick). */
function specLabel(lang, k, spec) {
  const i = Number(spec.slice(1));
  if (spec[0] === 'g') return first(lang, `fun.cg_${C.genres(k)[i]}`);
  if (spec[0] === 'l') return first(lang, `fun.cl_${C.langs(k)[i]}`);
  if (spec[0] === 'a') return artistOf(lang, C.items(k).find((x) => x.a === C.people(k)[i]));
  return '';
}

/* The screens: menu · g (genres) · l (languages) · a:<page> (artists / authors) · p:<spec> a pick. */
function recScreen(lang, k, view, arg, user, note = '') {
  const code = REC_CODE[k];
  const base = `fn:r:${k}`;
  const back = [btn(inline(lang, 'fun.btn_rec_back'), base)];
  if (view === 'g' || view === 'l') {
    const list = view === 'g' ? C.genres(k) : C.langs(k);
    const rows = [];
    for (let i = 0; i < list.length; i += 3) {
      rows.push(list.slice(i, i + 3).map((v, j) => btn(first(lang, `fun.${view === 'g' ? 'cg' : 'cl'}_${v}`), `${base}:p:${view}${i + j}`)));
    }
    return { text: t(lang, `fun.rec_pick_${view === 'g' && k === 'u' ? 's' : view}`), rows: [...rows, back] };
  }
  if (view === 'a') {
    const list = C.people(k);
    const pages = Math.max(1, Math.ceil(list.length / PEOPLE_PAGE));
    const pg = Math.max(0, Math.min(pages - 1, toInt(arg) || 0));
    const shown = list.slice(pg * PEOPLE_PAGE, (pg + 1) * PEOPLE_PAGE);
    const rows = pairs(shown.map((p, j) => btn([...specLabel(lang, k, `a${pg * PEOPLE_PAGE + j}`)].slice(0, 30).join(''), `${base}:p:a${pg * PEOPLE_PAGE + j}`)));
    if (pages > 1) rows.push([btn('◀', `${base}:a:${(pg + pages - 1) % pages}`), btn(`${num(lang, pg + 1)}/${num(lang, pages)}`, 'nop'), btn('▶', `${base}:a:${(pg + 1) % pages}`)]);
    return { text: t(lang, `fun.rec_pick_${k === 'u' ? 'a' : 'w'}`), rows: [...rows, back] };
  }
  if (view === 'p') {
    const pool = C.select(k, arg);
    if (pool.length) {
      const x = pool[Math.floor(Math.random() * pool.length)];
      const label = specLabel(lang, k, arg);
      const { main, alt } = titleOf(lang, k, x);
      const lines = [t(lang, `fun.rec_title_${code}`, { user, filter: label ? inline(lang, 'fun.rec_filter', { v: esc(label) }) : '' }), '',
        rtl(lang, `<b>${esc(main)}</b>${alt ? ` (${esc(alt)})` : ''}${x.y ? ` · ${num(lang, x.y)}` : ''}`)];
      if (k === 'm') lines.push(t(lang, 'fun.rec_director', { by: esc(directorOf(lang, x)) }));
      if (k === 'u') lines.push(t(lang, 'fun.rec_artist', { by: esc(artistOf(lang, x)) }));
      if (k === 'b') lines.push(t(lang, 'fun.rec_author', { by: esc(personOf(lang, x, x.a, x.a_fa, x.a_lat)) }));
      lines.push(t(lang, 'fun.rec_tags', { genres: esc(genreNames(lang, x.g)), lang: esc(first(lang, `fun.cl_${x.l}`)) }));
      const q = (s) => encodeURIComponent(s);
      const link = k === 'm' ? urlBtn(inline(lang, 'fun.btn_imdb'), `https://www.imdb.com/find/?q=${q(`${x.en || x.t} ${x.y}`)}`)
        : k === 'u' ? urlBtn(inline(lang, 'fun.btn_rec_youtube'), `https://www.youtube.com/results?search_query=${q(`${x.a_lat || x.a} ${x.tl || x.t}`)}`)
          : urlBtn(inline(lang, 'fun.btn_rec_goodreads'), `https://www.goodreads.com/search?q=${q(`${x.en || x.t} ${x.a_lat || x.a}`)}`);
      return { text: lines.join('\n'), rows: [[btn(inline(lang, 'fun.btn_rec_again'), `${base}:p:${arg}`), link], back] };
    }
  }
  /* the menu */
  const by = (v) => btn(inline(lang, `fun.rec_by_${v}`), `${base}:${v === 'a' || v === 'w' ? 'a:0' : (v === 's' ? 'g' : v)}`);
  const rows = [[by(k === 'u' ? 's' : 'g'), by('l')]];
  if (k !== 'm') rows.push([by(k === 'u' ? 'a' : 'w')]);
  rows.push([btn(inline(lang, 'fun.rec_random'), `${base}:p:r`)]);
  const lines = [t(lang, `fun.rec_menu_${code}`, { n: num(lang, C.items(k).length) })];
  if (note) lines.push('', note);
  lines.push('', t(lang, `fun.rec_tip_${code}`));
  return { text: lines.join('\n'), rows };
}

async function recommend(ctx, x) {
  const { chatId, s, lang, pre, message, parsed } = x;
  const k = REC_KIND[parsed.code];
  const sc = pre.spec ? recScreen(lang, k, 'p', pre.spec, nameOf(message.from))
    : recScreen(lang, k, 'menu', null, null, pre.none ? t(lang, 'fun.rec_none', { q: iso(pre.none, 40) }) : '');
  return say(ctx, chatId, s, sc.text, sc.rows, `fun-${parsed.code}`, reply(message));
}

/* fn:r:<kind>[:<view>[:<arg>]] — only the one who asked moves through the lists (the message answers their command). */
async function recButton(ctx, cq, parts) {
  const k = parts[2];
  const msg = cq.message;
  if (!REC_CODE[k] || !msg || msg.chat.type === 'channel') return answer(ctx);
  const u = await users.get(cq.from.id);
  const mine = u ? u.lang : pickLang(cq.from.language_code);
  const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
  if (chat) {
    const s = await settings.all(ctx, chat.chat_id);
    if (!flag(s, 'fun_on') || !fun.conf(s, REC_CODE[k]).on) return answer(ctx);
  }
  const asker = msg.reply_to_message && msg.reply_to_message.from;
  if (asker && !asker.is_bot && asker.id !== cq.from.id) return answer(ctx, t(mine, 'fun.rec_not_yours').replace(RLM, ''), true);
  const lang = chat ? chat.lang : mine;
  const view = parts[3] || 'menu';
  if (!['menu', 'g', 'l', 'a', 'p'].includes(view) || (view === 'p' && !/^(r|[gla]\d{1,3})$/.test(parts[4] || ''))) return answer(ctx);
  const sc = recScreen(lang, k, view, parts[4], nameOf(cq.from));
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, `fun-${REC_CODE[k]}`);
  return answer(ctx);
}

/* A famous film line: the line as said, a translation in the chat's language, who says it, the film. */
async function dialogueReading(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const n = pre.n || fun.randInt(1, C.count('dialogues'));
  const d = C.dialogue(n);
  const fa = lang === 'fa';
  const who = fa ? (ARABIC_SCRIPT.test(d.who) ? d.who : d.who2) : (ARABIC_SCRIPT.test(d.who) ? d.who2 : d.who);
  const actor = fa ? (ARABIC_SCRIPT.test(d.actor) ? d.actor : d.actor2) : (ARABIC_SCRIPT.test(d.actor) ? d.actor2 : d.actor);
  const film = fa ? d.film_fa : (lang === d.lang ? d.film : (d.film_en || d.film));
  const filmAlt = film !== d.film && !(fa && ARABIC_SCRIPT.test(d.film)) ? ` (${d.film})` : '';
  const lines = [t(lang, 'fun.dlg_title', { user: nameOf(message.from) }), rtl(lang, `<blockquote>${esc(d.q)}</blockquote>`)];
  if (lang !== d.lang) lines.push(t(lang, 'fun.tr_line', { text: esc(cultLine(lang, 'dlg', n - 1)) }));
  lines.push(t(lang, 'fun.dlg_who', { who: esc(who), actor: esc(actor) }), t(lang, 'fun.dlg_film', { film: `${esc(film)}${esc(filmAlt)} · ${num(lang, d.year)}` }), '',
    t(lang, 'fun.dlg_note'));
  const rows = [[btn(inline(lang, 'fun.btn_dialogue'), 'fn:f:dialogue'),
    urlBtn(inline(lang, 'fun.btn_imdb'), `https://www.imdb.com/find/?q=${encodeURIComponent(`${d.film_en || d.film} ${d.year}`)}`)]];
  return say(ctx, chatId, s, lines.join('\n'), rows, 'fun-dialogue', reply(message));
}

/* A famous poem: the lines as written, a translation, the poet and their years, the poem and its year. */
async function verseReading(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const n = pre.n || fun.randInt(1, C.count('verses'));
  return say(ctx, chatId, s, verseText(lang, message.from, n), [[btn(inline(lang, 'fun.btn_poem'), 'fn:f:poem')]], 'fun-poem', reply(message));
}

function verseText(lang, from, n) {
  const v = C.verse(n);
  const poet = lang === 'fa' ? v.poet_fa : (lang === v.lang ? v.poet : v.poet_lat);
  const work = lang === 'fa' ? v.work_fa : (lang === v.lang ? v.work : (v.work_en || v.work));
  const year = (y) => (y < 0 ? inline(lang, 'fun.vr_bc', { y: num(lang, -y) }) : num(lang, y));
  const life = v.born < 0 && v.died < 0 ? inline(lang, 'fun.vr_bc', { y: `${num(lang, -v.born)}–${num(lang, -v.died)}` }) : `${year(v.born)}–${year(v.died)}`;
  const text = v.q.split('\n').map((l) => `${isRtl(lang) ? '\u200F' : ''}${esc(l)}`).join('\n');
  const lines = [t(lang, 'fun.vr_title', { user: nameOf(from) }), `${isRtl(lang) ? '\u200F' : ''}<blockquote>${text}</blockquote>`];
  if (lang !== v.lang) lines.push(t(lang, 'fun.tr_line', { text: esc(cultLine(lang, 'vrs', n - 1)) }));
  lines.push(t(lang, 'fun.vr_src', { poet: esc(poet), life, work: `${esc(work)}${v.year ? ` · ${year(v.year)}` : ''}` }), '', t(lang, 'fun.vr_note'));
  return lines.join('\n');
}

/* An excerpt of a public-domain work: the text as written, a translation, the author, the work and its year. */
async function excerptReading(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const n = pre.n || fun.randInt(1, C.count('excerpts'));
  const e = C.excerpt(n);
  const author = lang === 'fa' ? e.author_fa : (lang === e.lang ? e.author : e.author_lat);
  const work = lang === 'fa' ? e.work_fa : (lang === e.lang ? e.work : (e.work_en || e.work));
  const text = e.q.split('\n').map((l) => `${isRtl(lang) ? '\u200F' : ''}${esc(l)}`).join('\n');
  const lines = [t(lang, 'fun.exc_title', { user: nameOf(message.from) }), `${isRtl(lang) ? '\u200F' : ''}<blockquote>${text}</blockquote>`];
  if (lang !== e.lang) lines.push(t(lang, 'fun.tr_line', { text: esc(cultLine(lang, 'exc', n - 1)) }));
  lines.push(t(lang, 'fun.exc_src', { author: esc(author), work: `${esc(work)}${e.year ? ` · ${num(lang, e.year)}` : ''}` }), '', t(lang, 'fun.exc_note'));
  const wiki = LANGS.includes(lang) ? lang : 'en'; /* every language Aegis speaks has a Wikipedia */
  const rows = [[btn(inline(lang, 'fun.btn_bookquote'), 'fn:f:bookquote'),
    urlBtn(inline(lang, 'fun.btn_wiki'), `https://${wiki}.wikipedia.org/w/index.php?search=${encodeURIComponent(work.replace(/\s*\(.*\)\s*$/, ''))}`)]];
  return say(ctx, chatId, s, lines.join('\n'), rows, 'fun-bookquote', reply(message));
}

/* ---------- weekly horoscope, lottery, who is more likely, the decision helper ---------- */

/* This week's reading for a sign: the same for everyone of the sign all week (weeks start on Saturday in Persian, Monday otherwise). */
async function weeklyReading(ctx, x) {
  const { chatId, s, lang, pre, message, priv, day } = x;
  const r = reply(message);
  let sign = pre.sign;
  if (sign === null && !priv) {
    const b = await fun.birthdayOf(chatId, message.from.id);
    if (b) sign = fun.fal.signOf(b.cal, Number(b.month), Number(b.day));
  }
  if (sign === null) return say(ctx, chatId, s, t(lang, 'fun.weekly_pick'), signRows(lang, 'weekly'), 'fun-weekly-pick', r);
  const week = Math.floor((day + (lang === 'fa' ? 5 : 3)) / 7);
  const h = fun.hash(`weekly:${sign}:${week}`);
  const pick = (key, k, src = flist) => { const l = src(lang, key); return l[(h >>> k) % l.length]; };
  const text = [t(lang, 'fun.weekly_title', { symbol: fun.fal.SIGNS[sign], sign: esc(signName(lang, sign)) }), '',
    t(lang, 'fun.weekly_theme', { text: esc(pick('weekly', 0, list)) }),
    t(lang, 'fun.weekly_day', { day: esc(String(pick('weekdays', 4)).split('|')[0].trim()) }),
    t(lang, 'fun.weekly_advice', { text: esc(pick('horo_advice', 8)) }),
    t(lang, 'fun.weekly_lucky', { color: esc(pick('colors', 12)), n: num(lang, 1 + ((h >>> 16) % 9)) }), '', t(lang, 'fun.weekly_note')].join('\n');
  return say(ctx, chatId, s, text, [[btn(t(lang, 'fal.btn_signs'), 'fn:f:weekly:p')]], 'fun-weekly', r);
}

/* One or more members who wrote in the last 7 days, drawn at random. */
async function lottery(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const ids = (await fun.activeMembers(chatId, nowSec() - 7 * 86400)).map((row) => Number(row.user_id));
  if (ids.length < Math.max(2, pre.n)) return say(ctx, chatId, s, t(lang, 'fun.lottery_none', { n: num(lang, ids.length) }), null, 'fun-lottery', reply(message));
  const won = [...ids].sort(() => Math.random() - 0.5).slice(0, pre.n);
  const lines = [];
  for (const [i, id] of won.entries()) lines.push(rtl(lang, `${pre.n > 1 ? `${num(lang, i + 1)}. ` : '🏆 '}${iso(await users.displayName(id), 32)}`));
  const what = pre.what ? inline(lang, 'fun.lottery_what', { what: iso(pre.what, 80) }) : '';
  return say(ctx, chatId, s, t(lang, 'fun.lottery', { what, n: num(lang, ids.length), list: lines.join('\n') }), null, 'fun-lottery', reply(message));
}

/* A poll: who is more likely to …? The two of you (a reply), or up to four members who were active here. */
async function likely(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const from = message.from;
  const plain = (u) => [...fullName(u)].slice(0, 40).join('') || String(u.id);
  let names;
  if (pre.target) names = [plain(from), plain(pre.target)];
  else {
    const ids = (await fun.activeMembers(chatId, nowSec() - 7 * 86400)).map((row) => Number(row.user_id)).filter((id) => id !== from.id);
    const others = [...ids].sort(() => Math.random() - 0.5).slice(0, 3);
    names = [plain(from)];
    for (const id of others) names.push([...String(await users.displayName(id))].slice(0, 40).join(''));
  }
  if (names.length < 2) return say(ctx, chatId, s, t(lang, 'fun.likely_none'), null, 'fun-likely', reply(message));
  const what = fun.pick(list(lang, 'likely'));
  const m = await tryCall(ctx, 'sendPoll', { chat_id: chatId, question: inline(lang, 'fun.likely_q', { what }).slice(0, 300), options: names.map((n) => ({ text: n.slice(0, 100) })),
    is_anonymous: false, ...reply(message) }, 'fun-likely');
  if (m && s && Number(s.fun_clean)) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
  return m;
}

/* The decision helper: eight questions answered with buttons; the answers so far travel in callback_data (fn:d:<a|b|e…>). */
const DECIDE_WEIGHTS = [3, 3, 1, 1, 2, 2, 2, 2];
/* The side the answers lean to: 'a', 'b' or '' (a tie). */
function decideWinner(answers) {
  let sa = 0;
  let sb = 0;
  [...answers].forEach((c, i) => { if (c === 'a') sa += DECIDE_WEIGHTS[i]; if (c === 'b') sb += DECIDE_WEIGHTS[i]; });
  return sa === sb ? '' : (sa > sb ? 'a' : 'b');
}
const DR_MAX = 10; /* decision reminders waiting per member */

function decideScreen(lang, a, b, user, answers) {
  const head = t(lang, 'fun.decide_intro', { a: iso(a, 40), b: iso(b, 40), user });
  const label = (o) => [...o].slice(0, 30).join('');
  if (answers.length < DECIDE_WEIGHTS.length) {
    const i = answers.length;
    return { text: `${head}\n\n${t(lang, 'fun.decide_q', { i: num(lang, i + 1), q: esc(inline(lang, `fun.dq_${i + 1}`)) })}`,
      rows: [[btn(label(a), `fn:d:${answers}a`), btn(label(b), `fn:d:${answers}b`)], [btn(inline(lang, 'fun.decide_eq'), `fn:d:${answers}e`)]] };
  }
  let sa = 0;
  let sb = 0;
  [...answers].forEach((c, i) => { if (c === 'a') sa += DECIDE_WEIGHTS[i]; if (c === 'b') sb += DECIDE_WEIGHTS[i]; });
  const max = DECIDE_WEIGHTS.reduce((x, y) => x + y, 0);
  const lines = [head, ''];
  if (sa === sb) {
    lines.push(t(lang, 'fun.decide_tie'), t(lang, 'fun.coin', { user, side: t(lang, Math.random() < 0.5 ? 'fun.coin_heads' : 'fun.coin_tails') }));
  } else {
    const [win, lose] = sa > sb ? [a, b] : [b, a];
    lines.push(t(lang, 'fun.decide_result', { win: iso(win, 40), a: iso(a, 40), b: iso(b, 40), sa: num(lang, sa), sb: num(lang, sb), max: num(lang, max) }));
    if (answers[1] !== 'e') lines.push(t(lang, 'fun.decide_regret', { r: iso(answers[1] === 'a' ? a : b, 40) }));
    lines.push('', t(lang, 'fun.decide_devil', { win: iso(win, 40), lose: iso(lose, 40) }), t(lang, 'fun.decide_step', { win: iso(win, 40) }));
  }
  lines.push('', t(lang, 'fun.decide_note'));
  /* the clock sends the reminder privately later (the decision journal) */
  return { text: lines.join('\n'), rows: [[7, 30].map((n) => btn(inline(lang, 'fun.dr_btn', { n: num(lang, n) }), `fn:d:${answers}:r${n}`))] };
}

async function decideRemind(ctx, cq, msg, opts, answers, days, lang) {
  const u = await users.get(cq.from.id);
  if (!u || !Number(u.started) || Number(u.blocked)) return answer(ctx, inline(lang, 'fun.dr_need_start'), true);
  const key = `dr:${cq.from.id}:${msg.chat.id}:${msg.message_id}`;
  if (!(await fun.timers.get(key)) && (await fun.timers.countUser('decide', cq.from.id)) >= DR_MAX) return answer(ctx, inline(u.lang, 'fun.dr_too_many', { n: num(u.lang, DR_MAX) }), true);
  await fun.timers.arm(key, 'decide', { chatId: msg.chat.id, userId: cq.from.id, dueAt: nowSec() + days * 86400, data: { a: opts[0], b: opts[1], w: decideWinner(answers), days } });
  return answer(ctx, inline(u.lang, 'fun.dr_set', { n: num(u.lang, days) }), true);
}

/* The clock: a decision reminder is due — privately, in the member's language. */
async function decideReminder(ctx, tm) {
  const u = await users.get(Number(tm.user_id));
  if (!u || !Number(u.started) || Number(u.blocked)) return;
  const d = parseJson(tm.data, {}) || {};
  const lang = u.lang;
  const lines = [t(lang, 'fun.dr_due_title'), '', t(lang, 'fun.dr_due', { n: num(lang, Number(d.days) || 0), a: iso(String(d.a || ''), 40), b: iso(String(d.b || ''), 40) })];
  if (d.w === 'a' || d.w === 'b') lines.push(t(lang, 'fun.dr_due_lean', { win: iso(String(d.w === 'a' ? d.a : d.b), 40) }));
  lines.push('', t(lang, 'fun.dr_due_ask'));
  await send(ctx, u.user_id, lines.join('\n'), null, 'fun-decide-reminder');
}

/* ---------- tools: a member's own reminders, «away», translation ---------- */

/*
 * /remind <when> <text> («یادم بنداز»): when is a duration (10m, 2h 30m, «۲ ساعت») or a time of day (18:30, the chat's time zone;
 * in private the language's), from a minute to a year ahead; as a reply the text may be left out (the replied message is
 * the reminder). The clock delivers it where it was set — in a group with a mention, as a reply to the message — or in
 * private when the group can't have it any more (the feature or fun off there, Aegis gone). Snooze buttons for a day
 * (fn:rz:<minutes> · fn:rz:0 done; the one who set it only); /reminders («یادآوری های من») lists them (in a group, that group's)
 * with cancel buttons (fn:rx:<timer id>). At most REMIND_MAX waiting per member. Delivered within a minute or so of the time
 * while the clock ticks.
 */
const REMIND_MAX = 20;
const REMIND_TEXT_MAX = 500;
const REMIND_MAX_SEC = 366 * 86400;
const SNOOZE = [10, 60, 1440];

/* The time at the start of tokens: { at, used } or null. */
function remindWhen(tokens, tz, now) {
  const hm = /^(\d{1,2})[:.٫](\d{2})$/.exec(asciiDigits(String(tokens[0] || '')));
  if (hm) {
    const h = Number(hm[1]);
    const m = Number(hm[2]);
    if (h > 23 || m > 59) return null;
    const dayStart = Math.floor((now + tz * 60) / 86400) * 86400 - tz * 60;
    let at = dayStart + h * 3600 + m * 60;
    if (at <= now + 30) at += 86400;
    return { at, used: 1 };
  }
  let sec = 0;
  let used = 0;
  while (used < tokens.length && used < 6) {
    const d = parseDuration(tokens.slice(used).map((x) => asciiDigits(x)));
    if (!d || d.invalid || !d.sec) break;
    sec += d.sec;
    used += d.used;
  }
  return used ? { at: now + sec, used } : null;
}

function remindPrepare(parsed, message, s, lang) {
  const a = parsed.args;
  if (parsed.sub === 'reminders') return a.length ? { bad: true } : { list: true };
  const now = nowSec();
  const tz = tzOf(s ? s.tz : 'auto', lang);
  const w = remindWhen(a, tz, now);
  if (!w || w.at - now < 55 || w.at - now > REMIND_MAX_SEC) return { bad: true };
  const text = restOf(message.text, parsed.words + w.used).text.trim();
  const r = message.reply_to_message;
  const ref = r && !r.forum_topic_created && !(message.is_topic_message && r.message_id === message.message_thread_id) ? Number(r.message_id) : 0;
  if ((!text && !ref) || [...text].length > REMIND_TEXT_MAX) return { bad: true };
  return { at: w.at, text, ref };
}

/* «18:30», «tomorrow 09:00» or «3 Dey 18:30» in the chat's time, and «in 2 h» */
function whenText(lang, at, tz, now = nowSec()) {
  const [h, m] = localHm(at, tz);
  const time = digitsIn(lang, `${N.pad2(h)}:${N.pad2(m)}`);
  const days = Math.floor((at + tz * 60) / 86400) - Math.floor((now + tz * 60) / 86400);
  if (days === 0) return t(lang, 'fun.rm_today', { time });
  if (days === 1) return t(lang, 'fun.rm_tomorrow', { time });
  const g = dateOf(at, tz);
  const cal = lang === 'fa' ? 'j' : 'g';
  const [y, mo, d] = cal === 'j' ? toJalali(g.y, g.m, g.d) : [g.y, g.m, g.d];
  const n = dateOf(now, tz);
  const ny = cal === 'j' ? toJalali(n.y, n.m, n.d)[0] : n.y;
  const date = `${num(lang, d)} ${inline(lang, `fun.month_${cal}_${mo}`)}${y !== ny ? ` ${digitsIn(lang, String(y))}` : ''}`;
  return t(lang, 'fun.rm_on', { date, time });
}

const remindTz = (s, lang) => tzOf(s ? s.tz : 'auto', lang);
/* a time gone by, in whole minutes (at least one) */
const minutes = (sec) => Math.max(60, Math.round(sec / 60) * 60);
const mentionOf = (id, name) => `<a href="tg://user?id=${Number(id)}">${iso(name, 32)}</a>`;

async function remindCommand(ctx, x) {
  const { message, chatId, s, lang, pre, priv } = x;
  const from = message.from;
  if (pre.list) return remindList(ctx, { chatId, s, lang, priv, userId: from.id, name: fullName(from) }, null, reply(message));
  if ((await fun.timers.countUser('remind', from.id)) >= REMIND_MAX) {
    return say(ctx, chatId, s, t(lang, 'fun.rm_too_many', { n: num(lang, REMIND_MAX) }), null, 'fun-remind-full', reply(message));
  }
  const now = nowSec();
  await users.remember(from);
  await fun.timers.arm(`rm:${from.id}:${now}:${Math.floor(Math.random() * 1e6)}`, 'remind', {
    chatId, userId: from.id, dueAt: pre.at,
    data: { t: pre.text, r: pre.ref || 0, th: message.is_topic_message ? Number(message.message_thread_id) || 0 : 0, at: now },
  });
  const when = whenText(lang, pre.at, remindTz(s, lang), now);
  return say(ctx, chatId, s, t(lang, 'fun.rm_set', { user: nameOf(from), when, left: dur(lang, pre.at - now) }), null, 'fun-remind-set', reply(message));
}

/* A member's reminders: all of them in private, this group's in a group. */
async function remindList(ctx, v, place, extra = {}) {
  const { chatId, s, lang, priv, userId, name } = v;
  const rows = await fun.timers.listUser('remind', userId, REMIND_MAX, priv ? null : chatId);
  const tz = remindTz(s, lang);
  const now = nowSec();
  const lines = [t(lang, 'fun.rm_list_title', { user: iso(name, 32) })];
  if (!rows.length) lines.push(t(lang, 'fun.rm_list_empty'));
  const titles = new Map();
  for (const [i, row] of rows.entries()) {
    const d = parseJson(row.data, {}) || {};
    let where = '';
    if (priv && Number(row.chat_id) < 0) {
      if (!titles.has(Number(row.chat_id))) titles.set(Number(row.chat_id), ((await chats.get(Number(row.chat_id))) || {}).title || '');
      where = ` · ${iso(titles.get(Number(row.chat_id)) || '—', 24)}`;
    }
    const what = d.t ? iso(short(String(d.t), 60)) : inline(lang, 'fun.rm_msg');
    lines.push(rtl(lang, `${num(lang, i + 1)}. ${whenText(lang, Number(row.due_at), tz, now)}${where} — ${what}`));
  }
  if (rows.length) lines.push('', t(lang, 'fun.rm_list_hint'));
  const kb = [];
  for (let i = 0; i < rows.length; i += 5) kb.push(rows.slice(i, i + 5).map((row, j) => btn(`❌ ${num(lang, i + j + 1)}`, `fn:rx:${row.id}`)));
  if (place) return edit(ctx, place, lines.join('\n'), kb, 'fun-reminders');
  return say(ctx, chatId, s, lines.join('\n'), kb, 'fun-reminders', extra);
}

/* The clock: a reminder is due. */
async function remindDue(ctx, tm, now) {
  const d = parseJson(tm.data, {}) || {};
  const userId = Number(tm.user_id);
  const u = await users.get(userId);
  const name = u ? fullName(u) : String(userId);
  const chatId = Number(tm.chat_id);
  const snooze = (lang) => [SNOOZE.map((m) => btn(`⏰ +${dur(lang, m * 60)}`, `fn:rz:${m}`)), [btn(inline(lang, 'fun.rm_btn_done'), 'fn:rz:0')]];
  const body = (lang) => [d.t ? t(lang, 'fun.rm_due', { user: mentionOf(userId, name), text: esc(d.t) }) : t(lang, 'fun.rm_due_msg', { user: mentionOf(userId, name) }),
    t(lang, 'fun.rm_due_ago', { d: dur(lang, minutes(now - Number(d.at || now))) })];
  let sent = null;
  let lang = 'en';
  if (chatId < 0) {
    const chat = await chats.get(chatId);
    const s = chat ? await settings.all(ctx, chatId) : null;
    if (chat && Number(chat.active) && Number(chat.registered) && !ctx.suspended.has(chatId) && flag(s, 'fun_on') && fun.conf(s, 'remind').on) {
      lang = chat.lang;
      const extra = { ...(Number(d.r) ? { reply_parameters: { message_id: Number(d.r), allow_sending_without_reply: true } } : {}), ...(Number(d.th) ? { message_thread_id: Number(d.th) } : {}) };
      sent = await send(ctx, chatId, body(lang).join('\n'), snooze(lang), 'fun-remind-due', extra);
    }
    if (!sent && u && Number(u.started) && !Number(u.blocked)) {
      lang = u.lang;
      const lines = body(lang);
      if (chat) lines.push(t(lang, 'fun.rm_due_from', { title: iso(chat.title || '', 40) }));
      sent = await send(ctx, userId, lines.join('\n'), snooze(lang), 'fun-remind-due-pm');
    }
  } else if (u && Number(u.started) && !Number(u.blocked)) {
    lang = u.lang;
    sent = await send(ctx, userId, body(lang).join('\n'), snooze(lang), 'fun-remind-due-pm');
  }
  if (sent) await fun.timers.arm(`rd:${sent.chat.id}:${sent.message_id}`, 'rdone', { chatId: Number(sent.chat.id), userId, dueAt: now + 86400, data: d });
}

/* fn:rz:<minutes> snooze · fn:rz:0 done (on a delivered reminder) · fn:rx:<id> cancel one (on the list) — the member's own only */
async function remindButton(ctx, cq, parts) {
  const msg = cq.message;
  const u = await users.get(cq.from.id);
  const lang = u && Number(u.lang_set) ? u.lang : pickLang(cq.from.language_code);
  if (!msg) return answer(ctx);
  const place = { chat_id: msg.chat.id, message_id: msg.message_id };
  if (parts[1] === 'rx') {
    const row = await fun.timers.byId(toInt(parts[2]) || 0);
    if (!row || row.kind !== 'remind') return answer(ctx, inline(lang, 'fun.rm_gone'), true);
    if (Number(row.user_id) !== cq.from.id) return answer(ctx, inline(lang, 'fun.rm_not_yours'), true);
    await fun.timers.drop(row.key);
    const priv = msg.chat.type === 'private';
    const chat = priv ? null : await chats.get(msg.chat.id);
    const s = chat ? await settings.all(ctx, chat.chat_id) : null;
    await remindList(ctx, { chatId: msg.chat.id, s, lang: chat ? chat.lang : lang, priv, userId: cq.from.id, name: fullName(cq.from) }, place);
    return answer(ctx, inline(lang, 'fun.rm_cancelled'));
  }
  const key = `rd:${msg.chat.id}:${msg.message_id}`;
  const row = await fun.timers.get(key);
  if (!row) {
    await tryCall(ctx, 'editMessageReplyMarkup', { ...place, reply_markup: markup([]) }, 'fun-remind-old');
    return answer(ctx, inline(lang, 'fun.rm_gone'), true);
  }
  if (Number(row.user_id) !== cq.from.id) return answer(ctx, inline(lang, 'fun.rm_not_yours'), true);
  const mins = toInt(parts[2]);
  if (mins !== 0 && !SNOOZE.includes(mins)) return answer(ctx);
  if (mins && (await fun.timers.countUser('remind', cq.from.id)) >= REMIND_MAX) return answer(ctx, inline(lang, 'fun.rm_too_many', { n: num(lang, REMIND_MAX) }), true);
  if (!(await fun.timers.take(row))) return answer(ctx);
  await tryCall(ctx, 'editMessageReplyMarkup', { ...place, reply_markup: markup([]) }, 'fun-remind-done');
  if (!mins) return answer(ctx, inline(lang, 'fun.rm_done'));
  const d = parseJson(row.data, {}) || {};
  const now = nowSec();
  await fun.timers.arm(`rm:${cq.from.id}:${now}:${Math.floor(Math.random() * 1e6)}`, 'remind', { chatId: Number(row.chat_id), userId: cq.from.id, dueAt: now + mins * 60, data: d });
  return answer(ctx, inline(lang, 'fun.rm_snoozed', { left: dur(lang, mins * 60) }));
}

/*
 * /afk [reason] («فعلا نیستم»): the member is away in this group. A reply to them, or a mention (@username or a name link),
 * gets one short answer (at most every AFK_NOTICE_GAP per member); their own next message there ends it with a «welcome back».
 */
async function afkCommand(ctx, x) {
  const { message, chatId, s, lang, pre } = x;
  await users.remember(message.from);
  await fun.afk.set(chatId, message.from.id, pre.reason || '', nowSec());
  const key = pre.reason ? 'fun.afk_set' : 'fun.afk_set_plain';
  return say(ctx, chatId, s, t(lang, key, { user: nameOf(message.from), reason: iso(pre.reason || '', 200) }), null, 'fun-afk', reply(message));
}

async function afkCheck(ctx, chat, s, message) {
  if (!fun.conf(s, 'afk').on) return;
  const rows = await fun.afk.of(chat.chat_id);
  if (!rows.length) return;
  const from = message.from;
  const lang = chat.lang;
  const now = nowSec();
  const mine = rows.find((row) => Number(row.user_id) === from.id);
  if (mine && (await fun.afk.end(chat.chat_id, from.id))) {
    await say(ctx, chat.chat_id, s, t(lang, 'fun.afk_back', { user: nameOf(from), d: dur(lang, minutes(now - Number(mine.at))) }), null, 'fun-afk-back', reply(message));
  }
  const ids = new Set();
  const r = message.reply_to_message;
  if (r && r.from && !r.from.is_bot) ids.add(Number(r.from.id));
  const text = String(message.text || message.caption || '');
  const names = new Set();
  for (const e of (message.entities || message.caption_entities || []).slice(0, 20)) {
    if (e.type === 'text_mention' && e.user) ids.add(Number(e.user.id));
    else if (e.type === 'mention') names.add(text.substr(e.offset + 1, e.length - 1).toLowerCase());
  }
  ids.delete(from.id);
  const lines = [];
  for (const row of rows) {
    const id = Number(row.user_id);
    if (id === from.id || (!ids.has(id) && !(row.username && names.has(String(row.username).toLowerCase())))) continue;
    if (!(await fun.afk.claimNotice(chat.chat_id, id, now))) continue;
    const who = iso(await users.displayName(id), 32);
    const d = dur(lang, minutes(now - Number(row.at)));
    lines.push(row.reason ? t(lang, 'fun.afk_is', { user: who, d, reason: iso(String(row.reason), 200) }) : t(lang, 'fun.afk_is_plain', { user: who, d }));
    if (lines.length >= 3) break;
  }
  if (lines.length) await say(ctx, chat.chat_id, s, lines.join('\n'), null, 'fun-afk-notice', reply(message));
}

/*
 * /tr [language] («ترجمه کن»), as a reply or with the text after it: Gemini translates it with the bot owner's key (the shared
 * daily limit; the text goes to Google). The language: the one given (a code: de, fa, en …), else the member's own Aegis
 * language, else the chat's. Off by default in groups.
 */
const TR_MAX = 3000;
const TR_LANGS = {
  en: 'English', fa: 'Persian', ar: 'Arabic', fr: 'French', ru: 'Russian', zh: 'Simplified Chinese', uz: 'Uzbek (Latin script)', es: 'Spanish',
  uk: 'Ukrainian', id: 'Indonesian', de: 'German', pt: 'Portuguese', tr: 'Turkish', it: 'Italian', ja: 'Japanese', ko: 'Korean', hi: 'Hindi', ur: 'Urdu',
  nl: 'Dutch', pl: 'Polish', sv: 'Swedish', el: 'Greek', he: 'Hebrew', ro: 'Romanian', cs: 'Czech', hu: 'Hungarian', vi: 'Vietnamese', th: 'Thai',
  ms: 'Malay', bn: 'Bengali', az: 'Azerbaijani', ka: 'Georgian', hy: 'Armenian', kk: 'Kazakh', tg: 'Tajik', ps: 'Pashto', ku: 'Kurdish', sr: 'Serbian',
};
const trSystem = (name) => `You translate text for a Telegram chat. Translate the user's whole message into ${name}. Reply with the translation only: no notes, `
  + 'no quotes, no explanations. Keep names, numbers, links, @usernames, hashtags, emoji and line breaks as they are. If it is already in that language, '
  + 'return it unchanged.';

function trPrepare(parsed, message) {
  const a = parsed.args;
  const code = a.length ? String(a[0]).toLowerCase() : '';
  const target = TR_LANGS[code] ? code : null;
  const own = restOf(message.text, parsed.words + (target ? 1 : 0)).text.trim();
  if (own && !parsed.slash) return { bad: true }; /* the word («translate», «ترجمه») only as a reply: a sentence that starts with it is just a message */
  const r = message.reply_to_message;
  const src = own || (r ? String(r.text || r.caption || '') : '');
  if (!src.trim() || src.length > TR_MAX) return { bad: true };
  return { target, text: src, ref: own || !r ? 0 : Number(r.message_id) };
}

async function trCommand(ctx, x) {
  const { message, chatId, s, lang, pre, chat } = x;
  const u = await users.get(message.from.id);
  const target = pre.target || (u && Number(u.lang_set) ? u.lang : (chat ? chat.lang : lang));
  const res = await aiCall(ctx, x, pre.text, trSystem(TR_LANGS[target] || 'English'), 'fun-tr', { search: false, max: 2048 });
  if (!res) return null;
  const out = esc(res.text.trim());
  const extra = pre.ref ? { reply_parameters: { message_id: pre.ref, allow_sending_without_reply: true } } : reply(message);
  return say(ctx, chatId, s, `${t(lang, 'fun.tr_head', { lang: target.toUpperCase() })}\n${out.length > 3800 ? `${out.slice(0, 3800)}…` : out}`, null, 'fun-tr', extra);
}

/* ---------- the symbolic-hour bell (11:11 and 22:22, on the clock) ---------- */

const localHm = (at, tz) => {
  const lm = (((Math.floor(at / 60) + tz) % 1440) + 1440) % 1440;
  return [Math.floor(lm / 60), lm % 60];
};

async function bellCommand(ctx, x) {
  const { chatId, s, lang, message } = x;
  const tz = tzOf(s ? s.tz : 'auto', lang);
  const at = fun.nextBell(nowSec(), tz);
  await fun.timers.arm(`bell:${chatId}`, 'bell', { chatId, dueAt: at });
  const [h, m] = localHm(at, tz);
  return say(ctx, chatId, s, t(lang, 'fun.bell_status', { time: digitsIn(lang, `${N.pad2(h)}:${N.pad2(m)}`) }), null, 'fun-bell', reply(message));
}

/* The clock: a chat's bell is due. Rung only on time (a bell late by more than 3 minutes is skipped), then set for the next one. */
async function ringBell(ctx, tm, now) {
  const chat = await chats.get(Number(tm.chat_id));
  if (!chat || !Number(chat.active) || !Number(chat.registered) || chat.type === 'channel') return;
  const s = await settings.all(ctx, chat.chat_id);
  if (!fun.conf(s, 'bell').on) return; /* switched off: /bell or the panel sets it again */
  const lang = chat.lang;
  const tz = tzOf(s ? s.tz : 'auto', lang);
  const due = Number(tm.due_at);
  if (flag(s, 'fun_on') && now - due <= 180) {
    const [h, m] = localHm(due, tz);
    const meaning = timeMeaning(lang, h, m);
    await say(ctx, chat.chat_id, s, t(lang, 'fun.bell_post', { time: digitsIn(lang, `${N.pad2(h)}:${N.pad2(m)}`), meaning: meaning ? esc(meaning.text) : '' }), null, 'fun-bell-ring');
  }
  await fun.timers.arm(`bell:${chat.chat_id}`, 'bell', { chatId: chat.chat_id, dueAt: fun.nextBell(Math.max(now, due), tz) });
}

async function decideButton(ctx, cq, parts) {
  const msg = cq.message;
  const answers = String(parts[2] || '');
  if (!msg || !/^[abe]{1,8}$/.test(answers)) return answer(ctx);
  const u = await users.get(cq.from.id);
  const mine = u ? u.lang : pickLang(cq.from.language_code);
  const asker = msg.reply_to_message && msg.reply_to_message.from;
  if (asker && !asker.is_bot && asker.id !== cq.from.id) return answer(ctx, inline(mine, 'fun.decide_not_yours'), true);
  const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
  const lang = chat ? chat.lang : mine;
  const first = String(msg.text || '').split('\n')[0];
  const opts = [...first.matchAll(/\u2068([^\u2069]*)\u2069/g)].map((m) => m[1]);
  if (opts.length < 2) return answer(ctx, inline(mine, 'fun.decide_gone'), true);
  const rem = /^r(7|30)$/.exec(String(parts[3] || ''));
  if (rem) return decideRemind(ctx, cq, msg, opts, answers, Number(rem[1]), mine);
  const sc = decideScreen(lang, opts[0], opts[1], nameOf(cq.from), answers);
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, 'fun-decide');
  return answer(ctx);
}

/* ---------- puzzles: helpers of the group games and the single-player ones (memory, genie, escape room) ---------- */

const STORY_MAX = 12;
/* emoji films, flags, riddles and famous people: any accepted name in any language wins; a riddle's answer or a one-word name may sit inside a sentence */
const QUIZ_WIN = { emojimovie: 'em_win', flags: 'fl_win', riddle: 'rd_win', whoami: 'wa_win' };
function quizRight(g, st, text) {
  const said = titleKey(text);
  /* the words read two ways. Split at apostrophes, where one after o or g ends the word («Hugo’yu» is «hugo»; Uzbek «o‘sadi» must not
     leave «sadi»); then with the o‘ / g‘ apostrophes dropped, as titleKey drops them from the answers («so‘z» is «soz») */
  const flat = (x) => ` ${x.replace(/[.,!?؛،:;'’‘ʻ`"«»()]+/g, ' ').replace(/\s+/g, ' ')} `;
  const words = flat(norm(text).replace(/([og])['’‘ʻ`][^\s.,!?؛،:;"«»()]*/g, '$1')) + flat(norm(text).replace(/([og])['’‘ʻ`]/g, '$1'));
  /* accents are ignored only when the whole message is the answer: inside a sentence «thé» must not match «the» */
  return (st.alts || []).some((a) => a && (fold(said) === fold(a) || ((g.kind === 'riddle' || g.kind === 'whoami') && words.includes(` ${a} `))));
}
async function answersGame(chatId, text) {
  for (const g of await fun.running(chatId)) {
    const st = fun.stateOf(g);
    if (['scramble', 'cipher', 'typing'].includes(g.kind) && norm(text) === g.answer) return true;
    if (QUIZ_WIN[g.kind] && quizRight(g, st, text)) return true;
  }
  return false;
}
const quizAnswer = (g, st) => (g.kind === 'emojimovie' ? st.title : g.kind === 'flags' ? `${fun.puzzles.flagOf(st.code)} ${st.name}` : g.kind === 'whoami' ? st.name : st.answer);
/* Latin letters with accents as plain ones, for a whole-message answer: people often type «Colon» for «Colón» or «Iguacu» for «Iguaçu» */
const FOLD_FROM = 'àáâãäåāçćèéêëēìíîïīñòóôõöōùúûüūşșğ';
const FOLD_TO = 'aaaaaaacceeeeeiiiiinoooooouuuuussg';
const fold = (x) => x.replace(/[\u0300-\u036f]/g, '').replace(/[àáâãäåāçćèéêëēìíîïīñòóôõöōùúûüūşșğ]/g, (ch) => FOLD_TO[FOLD_FROM.indexOf(ch)]);
/* a title or an answer, compared without case, spaces, punctuation or direction marks */
const titleKey = (x) => norm(x).replace(/[\s.,!?؛،:;'’‘ʻ`"«»\-–—·()]+/g, '');
function hangmanText(lang, st) {
  const wrong = st.guessed.filter((ch) => !st.word.includes(ch));
  return t(lang, 'fun.hm_board', { mask: esc(fun.puzzles.mask(st.word, st.guessed)), miss: num(lang, st.miss), used: wrong.length ? ` · ${esc(wrong.join(' '))}` : '' });
}
const hangmanRows = (id, st) => {
  const rows = [];
  for (let i = 0; i < st.letters.length; i += 7) {
    rows.push(st.letters.slice(i, i + 7).map((ch, j) => btn(st.guessed.includes(ch) ? (st.word.includes(ch) ? '✓' : '✗') : ch, `fn:${id}:h:${i + j}`)));
  }
  return rows;
};
const storyRows = (lang, id) => [[btn(inline(lang, 'fun.st_end_btn'), `fn:${id}:e`)]];
function storyText(lang, st, left, done = false) {
  const lines = st.lines.map(([, name, text], i) => t(lang, 'fun.st_line', { n: num(lang, i + 1), text: esc(text), user: name }));
  if (done) return [t(lang, 'fun.st_end'), '', ...(lines.length ? lines : [t(lang, 'fun.st_first')])].join('\n');
  return [t(lang, 'fun.st_start', { max: num(lang, STORY_MAX), time: dur(lang, Math.max(60, left || fun.GAME_TIME.story)) }), '', ...(lines.length ? lines : [t(lang, 'fun.st_first')])].join('\n');
}
/* the crime case: the story, the suspects' words, the clues opened so far */
function caseText(lang, st, left) {
  const k = (x) => inline(lang, `gamelist.cs_${x}_${st.c}`);
  const names = k('n').split('|');
  const words = k('q').split('|');
  const suspects = names.map((n, i) => rtl(lang, `👤 <b>${esc(n)}</b>: ${esc(words[i])}`)).join('\n');
  const clues = Number(st.shown) ? t(lang, 'fun.cs_clues', { list: k('c').split('|').slice(0, Number(st.shown)).map((c, i) => rtl(lang, `${num(lang, i + 1)}. ${esc(c)}`)).join('\n') }) : '';
  return t(lang, 'fun.cs_start', { title: esc(k('t')), story: esc(k('s')), suspects, clues, time: dur(lang, Math.max(60, left || fun.GAME_TIME.case)) });
}
const caseRows = (lang, id, st) => [
  ...(Number(st.shown) < 3 ? [[btn(inline(lang, 'fun.cs_btn_clue', { n: num(lang, Number(st.shown) + 1) }), `fn:${id}:q`)]] : []),
  ...inline(lang, `gamelist.cs_n_${st.c}`).split('|').map((n, i) => [btn(inline(lang, 'fun.cs_accuse', { name: n }), `fn:${id}:g:${i}`)]),
];
function caseEnd(lang, st, key, user) {
  const name = inline(lang, `gamelist.cs_n_${st.c}`).split('|')[fun.puzzles.CASES[st.c]];
  return t(lang, `fun.${key}`, { user, name: esc(name), why: esc(inline(lang, `gamelist.cs_a_${st.c}`)) });
}
/* who am I: the clues shown so far */
function whoText(lang, st, left) {
  const clues = inline(lang, `gamelist.wa_c_${st.p}`).split('|').slice(0, Number(st.shown)).map((c, i) => rtl(lang, inline(lang, 'fun.wa_clue', { i: num(lang, i + 1), text: esc(c) })));
  return t(lang, 'fun.wa_start', { clues: clues.join('\n'), time: dur(lang, Math.max(30, left || fun.GAME_TIME.whoami)) });
}
const whoRows = (lang, id, st) => (Number(st.shown) < 4 ? [[btn(inline(lang, 'fun.wa_btn'), `fn:${id}:q`)]] : []);
/* the treasure hunt: 🟫 a square not dug yet, or how close a dug one is */
const treasureRows = (id, st) => [...Array(fun.puzzles.FIELD).keys()].map((r) => [...Array(fun.puzzles.FIELD).keys()].map((col) => {
  const cell = r * fun.puzzles.FIELD + col;
  return btn(st.dug[cell] === undefined ? '🟫' : fun.puzzles.HEAT[Math.min(st.dug[cell], 4)], `fn:${id}:d:${cell}`);
}));
const treasureBoard = (st, show) => [...Array(fun.puzzles.FIELD).keys()].map((r) => [...Array(fun.puzzles.FIELD).keys()].map((col) => {
  const cell = r * fun.puzzles.FIELD + col;
  if (show && cell === st.t) return '💎';
  return st.dug[cell] === undefined ? '🟫' : fun.puzzles.HEAT[Math.min(st.dug[cell], 4)];
}).join('')).join('\n');
/* the code hunt: four digits (Persian or Arabic digits too), shown in the chat's digits */
const codeGuess = (text) => { const d = asciiDigits(String(text).replace(/[\s-]/g, '')); return /^\d{4}$/.test(d) ? d : null; };
const codeText = (lang, code) => [...String(code)].map((d) => num(lang, Number(d))).join('');
const P9Z = fun.puzzles;
function genieScreen(lang, answers, user) {
  const r = P9Z.genie(answers);
  if (r.ask !== undefined) {
    const yes = (c) => btn(inline(lang, `fun.gn_${c === 'y' ? 'yes' : c === 'n' ? 'no' : 'dk'}`), `fn:gn:${answers}${c}`);
    const head = answers ? '' : `${t(lang, 'fun.gn_start', { user })}\n\n`;
    return { text: `${head}${t(lang, 'fun.gn_q', { i: num(lang, r.n), q: esc(inline(lang, `gamelist.gq_${r.ask}`)) })}`, rows: [[yes('y'), yes('n')], [yes('d')]] };
  }
  if (r.guess) {
    return { text: t(lang, 'fun.gn_guess', { animal: esc(inline(lang, `gamelist.an_${r.guess}`)) }),
      rows: [[btn(inline(lang, 'fun.gn_yes'), `fn:gn:${answers}Y`), btn(inline(lang, 'fun.gn_no'), `fn:gn:${answers}N`)]] };
  }
  if (r.won) return { text: t(lang, 'fun.gn_won', { animal: esc(inline(lang, `gamelist.an_${r.won}`)), n: num(lang, r.n) }), rows: [] };
  return { text: t(lang, 'fun.gn_lost'), rows: [] };
}
function escapeScreen(lang, node) {
  const next = P9Z.ESCAPE[node];
  const text = [t(lang, 'fun.er_title'), '', rtl(lang, esc(inline(lang, `gamelist.er_${node}`)))].join('\n');
  if (!next.length) return { text, rows: [[btn(inline(lang, 'fun.er_again'), 'fn:er:0')]] };
  const labels = inline(lang, `gamelist.eo_${node}`).split('|');
  return { text, rows: next.map((n, i) => [btn(labels[i] || '…', `fn:er:${n}`)]) };
}
/* fn:mm:<sequence>:<s|taps> · fn:gn:<answers> · fn:er:<node> — only the one who asked plays */
async function puzzleButton(ctx, cq, parts) {
  const msg = cq.message;
  if (!msg || msg.chat.type === 'channel') return answer(ctx);
  const u = await users.get(cq.from.id);
  const mine = u ? u.lang : pickLang(cq.from.language_code);
  const asker = msg.reply_to_message && msg.reply_to_message.from;
  if (asker && !asker.is_bot && asker.id !== cq.from.id) return answer(ctx, inline(mine, 'fun.pt_not_yours'), true);
  const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
  const lang = chat ? chat.lang : mine;
  const user = nameOf(cq.from);
  let sc = null;
  if (parts[1] === 'mm') {
    const seq = String(parts[2] || '');
    const tap = String(parts[3] || '');
    if (!/^[0-8]{6}$/.test(seq) || !/^(s|[0-8]{0,6})$/.test(tap)) return answer(ctx);
    const show = (x) => [...x].map((i) => P9Z.MEMO[Number(i)]).join(' ');
    const progress = tap === 's' ? '' : tap;
    const ok = [...progress].every((c, i) => c === seq[i]);
    if (!ok) sc = { text: t(lang, 'fun.mem_lose', { user, i: num(lang, progress.length - 1), n: num(lang, 6), seq: show(seq) }), rows: [] };
    else if (progress.length === 6) sc = { text: t(lang, 'fun.mem_win', { user, n: num(lang, 6) }), rows: [] };
    else {
      const rows = [0, 3, 6].map((k) => [k, k + 1, k + 2].map((i) => btn(P9Z.MEMO[i], `fn:mm:${seq}:${progress}${i}`)));
      sc = { text: t(lang, 'fun.mem_ask', { i: num(lang, progress.length + 1), n: num(lang, 6) }), rows };
    }
  } else if (parts[1] === 'gn') {
    const answers = String(parts[2] || '');
    if (!/^[ynd]{0,12}[YN]{0,3}$/.test(answers)) return answer(ctx);
    sc = genieScreen(lang, answers, user);
  } else {
    const node = toInt(parts[2]);
    if (node === null || !P9Z.ESCAPE[node]) return answer(ctx);
    sc = escapeScreen(lang, node);
  }
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, `fun-${parts[1]}`);
  return answer(ctx);
}

/* ---------- dreams: /dream (symbols found in the text), /lucid, /dreamlog (private) ---------- */

/* Persian and English endings a keyword may take; a two-letter keyword only the plural (آب, not آبی «blue») */
const DREAM_SUFFIX = '(?:ها|های|هایم|ی|ای|ام|ات|اش|ه|ش|م|ت|مان|تان|شان|s|es)?';
const DREAM_SUFFIX_SHORT = '(?:ها|های|s)?';
const dreamRe = new Map();
/* a keyword written «=name» is only the symbol's display name, never matched (a short word that means something else in another language) */
const keywordsOf = (lang, code) => inline(lang, `dreamlist.k_${code}`).split('|').filter((k) => !k.trim().startsWith('=')).map((k) => norm(k)).filter(Boolean);
/*
 * The symbols of the dictionary found in a dream, in the order they appear: a keyword of any language as a whole word (Persian and
 * English endings allowed), or anywhere for Chinese.
 */
export function dreamSymbols(text) {
  /* Uzbek o‘ / g‘ typed with any apostrophe become the one the keywords use, before apostrophes split words */
  const src = ` ${norm(text).replace(/([og])['’ʻ`]/g, '$1‘').replace(/[.,!?؛،:;()«»"'’\-–—…/\\]+/g, ' ')} `;
  const found = [];
  for (const [code] of fun.DREAMS) {
    let at = -1;
    for (const lang of LANGS) {
      for (const k of keywordsOf(lang, code)) {
        let i;
        if (/[぀-鿿]/.test(k)) i = src.indexOf(k);
        else {
          if (!dreamRe.has(k)) dreamRe.set(k, new RegExp(`\\s${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${[...k].length <= 2 ? DREAM_SUFFIX_SHORT : DREAM_SUFFIX}(?=\\s)`));
          const m = dreamRe.get(k).exec(src);
          i = m ? m.index : -1;
        }
        if (i >= 0 && (at < 0 || i < at)) at = i;
      }
    }
    if (at >= 0) found.push([at, code]);
  }
  return found.sort((a, b) => a[0] - b[0]).map((f) => f[1]);
}
const dreamName = (lang, code) => inline(lang, `dreamlist.k_${code}`).split('|')[0].trim().replace(/^=/, '');
const DREAM_EMOJI = new Map(fun.DREAMS);
const DREAM_SHOW = 6;
function dreamText(lang, text, user) {
  const codes = dreamSymbols(text);
  if (!codes.length) return t(lang, 'fun.dream_none');
  const lines = [t(lang, 'fun.dream_title', { user }), ''];
  for (const code of codes.slice(0, DREAM_SHOW)) {
    lines.push(t(lang, 'fun.dream_line', { emoji: DREAM_EMOJI.get(code), name: esc(dreamName(lang, code)), text: esc(inline(lang, `dreamlist.m_${code}`)) }));
  }
  if (codes.length > DREAM_SHOW) lines.push(t(lang, 'fun.dream_more', { n: num(lang, codes.length - DREAM_SHOW) }));
  lines.push('', t(lang, 'fun.dream_note'));
  return lines.join('\n');
}
function dreamList(lang) {
  const some = [...fun.DREAMS].sort(() => Math.random() - 0.5).slice(0, 12).map(([code, emoji]) => `${emoji} ${esc(dreamName(lang, code))}`);
  return t(lang, 'fun.dream_list', { list: some.join(isRtl(lang) ? '، ' : ', ') });
}
function dreamDate(lang, at) {
  const g = dateOf(at, tzOf('auto', lang));
  if (lang === 'fa') {
    const [, m, d] = toJalali(g.y, g.m, g.d);
    return inline(lang, 'fun.bday_date_j', { month: inline(lang, `fun.month_j_${m}`), day: num(lang, d) });
  }
  return inline(lang, 'fun.bday_date_g', { month: inline(lang, `fun.month_g_${g.m}`), day: num(lang, g.d) });
}
async function journalScreen(lang, userId) {
  const total = await fun.dreamlog.count(userId);
  if (!total) return { text: t(lang, 'fun.dl_empty'), rows: [] };
  const rows = await fun.dreamlog.recent(userId, 5);
  const lines = [t(lang, 'fun.dl_title', { n: num(lang, rows.length), total: num(lang, total) }), ''];
  for (const r of rows) lines.push(t(lang, 'fun.dl_line', { date: dreamDate(lang, Number(r.at)), text: esc([...String(r.text)].slice(0, 300).join('')) }));
  return { text: lines.join('\n'), rows: [[btn(inline(lang, 'fun.btn_dream_meaning'), 'fn:dl:i'), btn(inline(lang, 'fun.btn_dl_clear'), 'fn:dl:c')]] };
}
async function dreamJournal(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const userId = message.from.id;
  if (pre.text) {
    const r = await fun.dreamlog.add(userId, pre.text);
    const text = [t(lang, 'fun.dl_saved', { n: num(lang, r.n) })];
    if (r.trimmed) text.push(t(lang, 'fun.dl_full', { n: num(lang, fun.DREAM_KEEP) }));
    return say(ctx, chatId, s, text.join('\n'), [[btn(inline(lang, 'fun.btn_dream_meaning'), 'fn:dl:i')]], 'fun-dreamlog', reply(message));
  }
  const sc = await journalScreen(lang, userId);
  return say(ctx, chatId, s, sc.text, sc.rows, 'fun-dreamlog', reply(message));
}
/* fn:dl:i the meanings of the last dream saved · fn:dl:c delete (asks first) · fn:dl:y yes — private chat, the presser's own journal only */
async function dreamButton(ctx, cq, parts) {
  const msg = cq.message;
  if (!msg || msg.chat.type !== 'private') return answer(ctx);
  const u = await users.get(cq.from.id);
  const lang = u ? u.lang : pickLang(cq.from.language_code);
  const a = parts[2];
  if (a === 'i') {
    const [last] = await fun.dreamlog.recent(cq.from.id, 1);
    await send(ctx, cq.from.id, last ? dreamText(lang, last.text, nameOf(cq.from)) : t(lang, 'fun.dl_empty'), null, 'fun-dream');
  } else if (a === 'c') {
    await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, msg.text ? esc(msg.text) : t(lang, 'fun.dl_empty'),
      [[btn(`✅ ${inline(lang, 'fun.btn_dl_clear')}`, 'fn:dl:y'), btn(inline(lang, 'common.cancel'), 'fn:dl:n')]], 'fun-dreamlog');
  } else if (a === 'y') {
    await fun.dreamlog.clear(cq.from.id);
    await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, t(lang, 'fun.dl_cleared'), [], 'fun-dreamlog');
  } else if (a === 'n') {
    const sc = await journalScreen(lang, cq.from.id);
    await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, 'fun-dreamlog');
  }
  return answer(ctx);
}

/* ---------- questionnaires: /ptest, /spirit, /match, /knowme ---------- */

const TQ = fun.tests;
const ptx = (lang, key) => inline(lang, `ptest.${key}`);
const ptList = (lang, key) => ptx(lang, key).split('|').map((x) => x.trim());
const ptName = (lang, code) => ptx(lang, `name_${code}`);
/* a result line from the locales: «name|text» */
const ptResult = (lang, code, i) => {
  const [name, text] = ptList(lang, `${code}_r${i}`);
  return { name: esc(name || ''), text: esc(text || '') };
};

function testMenu(lang, g) {
  const rows = pairs(TQ.inGroup(g).map((c) => btn(`${TQ.of(c).icon} ${ptName(lang, c)}`, `fn:q:${c}`)));
  return { text: t(lang, g === 'self' ? 'fun.pt_menu' : 'fun.sp_menu'), rows };
}

/* A question of a test with its answers as buttons, or the result when every question is answered. */
function testScreen(lang, code, answers, user) {
  const test = TQ.of(code);
  const i = answers.length;
  if (i < test.n) {
    const opts = test.scale ? ptList(lang, `scale${test.scale}`) : ptList(lang, `${code}_o${i + 1}`);
    const text = t(lang, 'fun.pt_q', { icon: test.icon, name: esc(ptName(lang, code)), i: num(lang, i + 1), n: num(lang, test.n), q: esc(ptx(lang, `${code}_q${i + 1}`)) });
    return { text, rows: opts.map((o, j) => [btn(o, `fn:q:${code}:${answers}${j}`)]) };
  }
  const res = TQ.result(code, answers);
  const lines = [t(lang, 'fun.pt_res', { icon: test.icon, name: esc(ptName(lang, code)), user }), ''];
  if (res.kind === 'axes') {
    lines.push(t(lang, 'fun.type_res', { code: res.type, nick: esc(ptx(lang, `type_n_${res.type}`)) }));
    for (const l of res.type) lines.push(t(lang, 'fun.type_letter', { l, text: esc(ptx(lang, `type_l_${l}`)) }));
  } else if (res.kind === 'top') {
    const top = ptResult(lang, code, res.top);
    if (code === 'love' && res.second !== null) {
      const sec = ptResult(lang, code, res.second);
      lines.push(t(lang, 'fun.two_res', { a: top.name, b: sec.name, text: `${top.text}\n${sec.text}` }));
    } else lines.push(t(lang, 'fun.top_res', { name: top.name, text: top.text }));
  } else if (res.kind === 'band') {
    const r = ptResult(lang, code, res.band);
    lines.push(t(lang, 'fun.top_res', { name: r.name, text: r.text }));
  } else if (res.kind === 'chakra') {
    lines.push(t(lang, 'fun.ch_strong', { name: ptResult(lang, code, res.strong).name }));
    const w = ptResult(lang, code, res.weak);
    lines.push(t(lang, 'fun.ch_weak', { name: w.name, text: w.text }));
  } else if (res.kind === 'story') {
    const piece = (k) => ptList(lang, `past_f${k + 1}`)[res.parts[k]] || '';
    const story = ptx(lang, 'past_tpl').replace(/\{(era|place|role|trait|lesson)\}/g, (m, k) => piece(['era', 'place', 'role', 'trait', 'lesson'].indexOf(k)));
    lines.push(rtl(lang, `🌀 ${esc(story)}`));
  }
  lines.push('', t(lang, test.g === 'spirit' ? 'fun.sp_note' : 'fun.pt_note'));
  const again = [btn(inline(lang, 'fun.btn_again'), `fn:q:${code}`), btn(inline(lang, test.g === 'spirit' ? 'fun.btn_spirits' : 'fun.btn_tests'), `fn:q:m:${test.g}`)];
  return { text: lines.join('\n'), rows: [again] };
}

/* fn:q:<code>[:<answers>] · fn:q:m:<self|spirit> — only the one who asked answers (the message replies to their command). */
async function testButton(ctx, cq, parts) {
  const msg = cq.message;
  if (!msg || msg.chat.type === 'channel') return answer(ctx);
  const u = await users.get(cq.from.id);
  const mine = u ? u.lang : pickLang(cq.from.language_code);
  const asker = msg.reply_to_message && msg.reply_to_message.from;
  if (asker && !asker.is_bot && asker.id !== cq.from.id) return answer(ctx, inline(mine, 'fun.pt_not_yours'), true);
  const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
  const lang = chat ? chat.lang : mine;
  let sc = null;
  if (parts[2] === 'm' && (parts[3] === 'self' || parts[3] === 'spirit')) sc = testMenu(lang, parts[3]);
  else {
    const test = TQ.of(parts[2]);
    const answers = parts[3] || '';
    if (!test || test.g === 'two' || !TQ.valid(test, answers)) return answer(ctx);
    sc = testScreen(lang, parts[2], answers, nameOf(cq.from));
  }
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, 'fun-test');
  return answer(ctx);
}

/*
 * /match and /knowme: the one who asked (A) answers first — fn:m:<A's answers>; then anyone else joins — fn:m:<A>:j — and answers in turn:
 * fn:m:<A>:<their id>:<their answers>. /knowme is the same with fn:k (the others guess A's answers).
 */
function pairScreen(lang, code, aAns, other, oAns, aName, oName) {
  const test = TQ.of(code);
  const head = code === 'match' ? 'm' : 'k';
  const q = (i, ans, prefix) => {
    const opts = ptList(lang, `${code}_o${i + 1}`);
    return { text: t(lang, 'fun.pt_q', { icon: test.icon, name: esc(ptName(lang, code)), i: num(lang, i + 1), n: num(lang, test.n), q: esc(ptx(lang, `${code}_q${i + 1}`)) }),
      rows: opts.map((o, j) => [btn(o, `${prefix}${ans}${j}`)]) };
  };
  if (aAns.length < test.n) return q(aAns.length, aAns, `fn:${head}:`);
  const join = [[btn(inline(lang, code === 'match' ? 'fun.btn_join_match' : 'fun.btn_join_know'), `fn:${head}:${aAns}:j`)]];
  if (!other) return { text: t(lang, code === 'match' ? 'fun.match_wait' : 'fun.know_wait', { a: aName }), rows: join };
  if (oAns.length < test.n) {
    const sc = q(oAns.length, oAns, `fn:${head}:${aAns}:${other}:`);
    return { text: `${oName}\n${sc.text}`, rows: sc.rows };
  }
  const same = TQ.same(aAns, oAns);
  const lines = [];
  if (code === 'match') {
    const pct = Math.round((same / test.n) * 100);
    lines.push(t(lang, 'fun.match_res', { a: aName, b: oName, pct: num(lang, pct), label: esc(ptList(lang, 'match_l')[pct >= 75 ? 3 : pct >= 50 ? 2 : pct >= 25 ? 1 : 0]) }));
    const diff = [...aAns].map((c, i) => (c === oAns[i] ? null : i)).filter((i) => i !== null);
    if (diff.length) {
      lines.push('', t(lang, 'fun.match_diff'));
      for (const i of diff) {
        const opts = ptList(lang, `${code}_o${i + 1}`);
        lines.push(rtl(lang, `• ${esc(ptx(lang, `${code}_q${i + 1}`))} ${esc(opts[Number(aAns[i])])} / ${esc(opts[Number(oAns[i])])}`));
      }
    } else lines.push('', t(lang, 'fun.match_same'));
  } else {
    lines.push(t(lang, 'fun.know_res', { a: aName, b: oName, n: num(lang, same), label: esc(ptList(lang, 'know_l')[same >= 6 ? 3 : same >= 4 ? 2 : same >= 2 ? 1 : 0]) }));
  }
  lines.push('', t(lang, 'fun.pt_note'));
  return { text: lines.join('\n'), rows: join };
}

async function pairButton(ctx, cq, parts) {
  const msg = cq.message;
  const code = parts[1] === 'm' ? 'match' : 'knowme';
  const test = TQ.of(code);
  if (!msg || msg.chat.type === 'channel') return answer(ctx);
  const aAns = parts[2] || '';
  if (!TQ.valid(test, aAns)) return answer(ctx);
  const u = await users.get(cq.from.id);
  const mine = u ? u.lang : pickLang(cq.from.language_code);
  const asker = msg.reply_to_message && msg.reply_to_message.from;
  if (!asker) return answer(ctx);
  const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
  const lang = chat ? chat.lang : mine;
  const aName = nameOf(asker);
  let sc;
  if (aAns.length < test.n || parts[3] === undefined) {
    /* A is still answering */
    if (asker.id !== cq.from.id) return answer(ctx, inline(mine, 'fun.pt_not_yours'), true);
    sc = pairScreen(lang, code, aAns, null, '', aName, null);
  } else if (parts[3] === 'j') {
    if (asker.id === cq.from.id) return answer(ctx, inline(mine, code === 'match' ? 'fun.match_self' : 'fun.know_self'), true);
    sc = pairScreen(lang, code, aAns, cq.from.id, '', aName, nameOf(cq.from));
  } else {
    const other = toInt(parts[3]);
    const oAns = parts[4] || '';
    if (other !== cq.from.id) return answer(ctx, inline(mine, 'fun.pt_not_yours'), true);
    if (!TQ.valid(test, oAns)) return answer(ctx);
    sc = pairScreen(lang, code, aAns, other, oAns, aName, nameOf(cq.from));
  }
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, `fun-${code}`);
  return answer(ctx);
}

/* ---------- /echo and fun special members ---------- */

/* The message a command really answers: not a forum topic's first message (every message in a topic «replies» to it). */
function repliedTo(message) {
  const r = message.reply_to_message;
  if (!r || r.forum_topic_created || (message.is_topic_message && r.message_id === message.message_thread_id)) return null;
  return r;
}

/* The formatting of the echoed part, moved to where it starts (no command, mention or custom-emoji entities). */
const ECHO_ENTITIES = new Set(['bold', 'italic', 'underline', 'strikethrough', 'spoiler', 'code', 'pre', 'text_link', 'text_mention', 'blockquote',
  'expandable_blockquote']);
export function shiftEntities(entities, start, length) {
  const out = [];
  for (const e of Array.isArray(entities) ? entities : []) {
    if (!e || !ECHO_ENTITIES.has(e.type)) continue;
    const a = Math.max(e.offset, start) - start;
    const b = Math.min(e.offset + e.length, start + length) - start;
    if (b > a) out.push({ ...e, offset: a, length: b - a });
  }
  return out;
}

/*
 * /echo text («بگو»): Aegis deletes the command and says the text itself — as a reply to the message the
 * command replied to, else on its own (in the same forum topic). The chat's change log records who.
 */
async function echo(ctx, x) {
  const { message, chatId, priv, pre } = x;
  const target = repliedTo(message);
  if (await tryCall(ctx, 'deleteMessage', { chat_id: chatId, message_id: message.message_id }, 'fun-echo-delete')) ctx.deletedCommand = message.message_id;
  const params = { chat_id: chatId, text: pre.text, link_preview_options: { is_disabled: true } };
  const entities = shiftEntities(message.entities, pre.start, pre.text.length);
  if (entities.length) params.entities = entities;
  if (target) params.reply_parameters = { message_id: target.message_id, allow_sending_without_reply: true };
  else if (message.is_topic_message && message.message_thread_id) params.message_thread_id = message.message_thread_id;
  const m = await tryCall(ctx, 'sendMessage', params, 'fun-echo');
  if (m && !priv) await audit.log(message.from.id, 'fun.echo', { chatId, details: { message: m.message_id, length: [...pre.text].length } });
}

/* The member a /special command names: the replied message's author, or an id or @username (known to Aegis). */
async function specialTarget(ctx, message, parsed, chatId) {
  const r = repliedTo(message);
  if (r && r.from) return r.from;
  const a = String(parsed.args[0] || '');
  let id = /^\d{4,16}$/.test(asciiDigits(a)) ? toInt(asciiDigits(a)) : null;
  if (id === null && /^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(a)) {
    const known = await users.byUsername(a.slice(1));
    if (known) id = Number(known.user_id);
  }
  if (id === null) return null;
  const member = await tryCall(ctx, 'getChatMember', { chat_id: chatId, user_id: id }, 'fun-special-target');
  return member && member.user ? member.user : { id, unknown: true };
}

/*
 * «مسخره بازی روشن» / «ایجیس میدونی خاموش» (or /whois on, /know off) in the group: the chat's admins switch
 * «مسخره بازی» (Settings access), only its owner «از ربات بپرس» — the same rule as the panel. Others get no answer.
 */
const SWITCHABLE = new Set(['whois', 'ask']);
const SWITCH_ON = new Set(['روشن', 'فعال', 'on', 'вкл', '开', '开启', 'activer', 'an', 'açık', 'aç', 'activar', 'ativar', 'увімкнути', 'yoqish', 'aktif']);
const SWITCH_OFF = new Set(['خاموش', 'غیرفعال', 'off', 'выкл', '关', '关闭', 'désactiver', 'aus', 'kapalı', 'kapat', 'desactivar', 'desativar', 'вимкнути', "o'chirish", 'nonaktif']);
function switchOf(word) {
  const w = foldApos(normalizeWord(String(word || '')));
  return SWITCH_ON.has(w) ? true : SWITCH_OFF.has(w) ? false : null;
}
async function switchInChat(ctx, message, chat, s, lang, code, on) {
  const chatId = chat.chat_id;
  const acc = await admins.liveAccess(ctx, chatId, message.from.id);
  if (!acc.member || !['creator', 'administrator'].includes(acc.member.status)) return null;
  const out = (key, vars = {}) => say(ctx, chatId, s, t(lang, `fun.${key}`, vars), null, `fun-switch-${code}`, reply(message));
  const name = t(lang, `fun.n_${code}`);
  if (acc.level < (code === 'ask' ? admins.L.creator : admins.L.settings)) return out(code === 'ask' ? 'switch_owner_only' : 'switch_no_access', { name });
  const cf = fun.conf(s, code);
  if (cf.on !== on) {
    cf.on = on;
    await settings.set(ctx, chatId, `fx_${code}`, fun.encodeConf(cf), message.from.id);
  }
  const m = await out(on ? 'switch_on' : 'switch_off', { name });
  if (code === 'ask' && on) {
    const k = await kv.all(ctx);
    if (!(k.gemini_key && k.gemini_model)) await out('ai_not_connected');
  }
  return m;
}

/* /special and /unspecial (a reply, an id or @username): the chat's owner and admins mark who may use «special members» groups. */
async function special(ctx, message, chat, s, lang, parsed) {
  const chatId = chat.chat_id;
  const acc = await admins.liveAccess(ctx, chatId, message.from.id);
  if (!acc.member || !['creator', 'administrator'].includes(acc.member.status) || acc.level < admins.L.view) return;
  const out = (key, vars = {}) => say(ctx, chatId, s, t(lang, `fun.${key}`, vars), null, `fun-${parsed.code}`, reply(message));
  const target = await specialTarget(ctx, message, parsed, chatId);
  if (!target) return out('special_usage');
  if (target.unknown) return out('special_unknown');
  if (target.is_bot) return out('special_bot');
  const user = nameOf(target);
  if (parsed.code === 'special') {
    await users.remember(target);
    const r = await lists.upsert(chatId, 'fun', { ekey: String(target.id), value: fullName(target) || String(target.id), userId: target.id }, message.from.id);
    if (r === 'full') return out('special_full', { n: num(lang, LIST_MAX_ENTRIES) });
    return out(r === 'added' ? 'special_added' : 'special_already', { user });
  }
  return out((await lists.remove(chatId, 'fun', String(target.id), message.from.id)) ? 'special_removed' : 'special_not', { user });
}

function chunks(lines, max = 3800) {
  const out = [];
  let cur = '';
  for (const line of lines) {
    if (cur && cur.length + line.length + 1 > max) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) out.push(cur);
  return out;
}

/* Lines of one page of /font. tg: Telegram's styles (live); the others in copy-on-tap code boxes. */
const FONT_BLOCK = new Set(['pre', 'quote', 'fraktur_quote', 'fa_quote']);
const FONT_PREFIX = { uni: 'u', look: 'u', mark: 'm', fa: 'p', mix: 'x' };
function fontLines(lang, page, items) {
  const box = (x) => LRI(`<code>${esc(x)}</code>`);
  if (page === 'tg') {
    return items.map(([c, open, close, x]) => {
      const label = t(lang, fun.fonts.TELEGRAM.includes(c) ? `fal.t_${c}` : `fal.tc_${c}`);
      if (FONT_BLOCK.has(c)) return `${rtl(lang, `${label}:`)}\n${isRtl(lang) ? '\u200F' : ''}${open}${esc(x)}${close}`;
      return rtl(lang, `${label}: ${LRI(`${open}${esc(x)}${close}`)}`);
    });
  }
  if (page === 'combo' || page === 'frame') return items.map((x, i) => rtl(lang, `${num(lang, i + 1)}. ${box(x)}`));
  if (page === 'extra') {
    return items.map(([type, code, x, open, close], i) => {
      if (type === 'h') return `${i ? '\n' : ''}${t(lang, `fal.xh_${code}`)}`;
      if (type === 'tg') return `${rtl(lang, `${t(lang, `fal.tx_${code}`)}:`)}\n${isRtl(lang) ? '\u200F' : ''}${open}${esc(x)}${close}`;
      if (type === 'n') return rtl(lang, `${num(lang, code)}. ${box(x)}`);
      return rtl(lang, `${t(lang, `fal.${type}_${code}`)}: ${box(x)}`);
    });
  }
  return items.map(([c, x]) => rtl(lang, `${t(lang, `fal.${FONT_PREFIX[page]}_${c}`)}: ${box(x)}`));
}

/* One message for /font: the text's name, a page of styles, a button per page (and ◀ ▶ when a page is long). */
export function fontScreen(lang, text, page0, part0 = 0) {
  const r = fun.fonts.render(text);
  const pages = fun.fonts.PAGES.filter((p) => r.pages[p]);
  const page = pages.includes(page0) ? page0 : pages[0];
  const head = [t(lang, 'fal.font_head', { text: LRI(esc(text)) }), t(lang, `fal.fi_${page}`), ''];
  const lines = fontLines(lang, page, r.pages[page]);
  if (page === 'fa' && !r.hasLatin) lines.push('', t(lang, 'fal.font_uni_none'));
  const parts = chunks(lines, 3600 - head.join('\n').length);
  const n = Math.min(Math.max(0, part0), parts.length - 1);
  const body = [...head, parts[n]];
  if (page !== 'tg') body.push('', t(lang, 'fal.font_tap'));
  const rows = pairs(pages.map((p) => btn(`${p === page ? '• ' : ''}${t(lang, `fal.fp_${p}`)}`, `fn:t:${p}`)));
  if (parts.length > 1) {
    rows.push([btn('◀', `fn:t:${page}:${(n + parts.length - 1) % parts.length}`), btn(`${num(lang, n + 1)}/${num(lang, parts.length)}`, 'nop'),
      btn('▶', `fn:t:${page}:${(n + 1) % parts.length}`)]);
  }
  return { text: body.join('\n'), rows };
}

async function font(ctx, x) {
  const { chatId, s, lang, pre, message } = x;
  const sc = fontScreen(lang, pre.text, 'combo');
  return say(ctx, chatId, s, sc.text, sc.rows, 'fun-font', reply(message));
}

/* A page button of /font: the text is read back from the message's first line; only the one who asked turns pages. */
async function fontPage(ctx, cq, parts) {
  const msg = cq.message;
  const from = cq.from;
  const u = await users.get(from.id);
  const mine = u && Number(u.lang_set) ? u.lang : pickLang(from.language_code);
  const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
  if (chat) {
    const s = await settings.all(ctx, chat.chat_id);
    if (!flag(s, 'fun_on') || !fun.conf(s, 'font').on) return answer(ctx);
  }
  const asker = msg.reply_to_message && msg.reply_to_message.from;
  if (asker && !asker.is_bot && asker.id !== from.id) return answer(ctx, t(mine, 'fal.font_not_yours'), true);
  const m = /\u2068([^\u2069]*)\u2069/.exec(String(msg.text || '').split('\n')[0]);
  if (!m || !m[1].trim() || [...m[1]].length > FONT_MAX) return answer(ctx, t(mine, 'fal.font_gone'), true);
  const lang = chat ? chat.lang : (u ? u.lang : mine);
  const sc = fontScreen(lang, m[1], parts[2], toInt(parts[3]) || 0);
  await edit(ctx, { chat_id: msg.chat.id, message_id: msg.message_id }, sc.text, sc.rows, 'fun-font');
  return answer(ctx);
}

/* A button of a fortune: runs the command for whoever pressed it, as if they had typed it. */
const BUTTON_ARGS = { tarot: ['1', '3'], horo: [...Array(12).keys()].map(String), weekly: [...Array(12).keys()].map(String), birthmonth: [...Array(12).keys()].map(String), cards: ['1', '3'], runes: ['1', '3'],
  lenormand: ['1', '3'], yalda: ['k'] };
async function falButton(ctx, cq, parts) {
  const code = parts[2];
  const f = fun.byCode(code);
  const msg = cq.message;
  if (!f || !(['fal', 'hours', 'numbers'].includes(f.cat) || ['dialogue', 'bookquote', 'poem', 'travel'].includes(code)) || msg.chat.type === 'channel') return answer(ctx);
  if ((code === 'horo' || code === 'birthmonth' || code === 'weekly') && parts[3] === 'p') {
    const u = await users.get(cq.from.id);
    const chat = msg.chat.id < 0 ? await chats.get(msg.chat.id) : null;
    const lang = chat ? chat.lang : (u ? u.lang : pickLang(cq.from.language_code));
    await tryCall(ctx, 'editMessageReplyMarkup', { chat_id: msg.chat.id, message_id: msg.message_id, reply_markup: markup(code === 'birthmonth' ? bmRows(lang) : signRows(lang, code)) },
      `fun-${code}-signs`);
    return answer(ctx);
  }
  const arg = parts[3] === undefined ? '' : parts[3];
  if (arg && !(BUTTON_ARGS[code] || []).includes(arg)) return answer(ctx);
  const text = `/${f.cmds[0]}${arg ? ` ${['horo', 'birthmonth', 'weekly'].includes(code) ? fun.fal.SIGNS[Number(arg)] : arg}` : ''}`;
  const message = { message_id: msg.message_id, chat: msg.chat, from: cq.from, date: msg.date, text };
  const press = { answered: false };
  const privUser = msg.chat.type === 'private' ? await users.get(cq.from.id) : null;
  await command(ctx, message, privUser, press);
  if (!press.answered) await answer(ctx);
  return null;
}

/* The couple / member of the day: the same all day, from members who wrote in the last 7 days. */
async function dailyPick(ctx, x) {
  const { chatId, s, lang, parsed, day, message } = x;
  const kind = parsed.code;
  let data = await fun.dailyPick(chatId, kind, day);
  if (!data) {
    const ids = (await fun.activeMembers(chatId, nowSec() - 7 * 86400)).map((r) => Number(r.user_id));
    const need = kind === 'couple' ? 2 : 1;
    if (ids.length < need) return say(ctx, chatId, s, t(lang, `fun.${kind}_none`), null, `fun-${kind}`, reply(message));
    const h = fun.hash(`${chatId}:${kind}:${day}`);
    const a = ids[h % ids.length];
    let b = ids[(h >>> 8) % ids.length];
    if (b === a) b = ids[(ids.indexOf(a) + 1) % ids.length];
    data = await fun.setDailyPick(chatId, kind, day, kind === 'couple' ? [a, b] : [a]);
  }
  const names = [];
  for (const id of data) names.push(iso(await users.displayName(Number(id)), 32));
  return say(ctx, chatId, s, t(lang, `fun.${kind}`, { a: names[0], b: names[1] || '' }), null, `fun-${kind}`, reply(message));
}

/* ---------- birthdays ---------- */

const calOf = (s, lang) => (s && s.bday_cal !== 'auto' ? s.bday_cal : (lang === 'fa' ? 'j' : 'g'));
function todayIn(cal, s, lang, now = nowSec()) {
  const d = dateOf(now, tzOf(s ? s.tz : 'auto', lang));
  if (cal !== 'j') return { y: d.y, m: d.m, d: d.d };
  const [y, m, dd] = toJalali(d.y, d.m, d.d);
  return { y, m, d: dd };
}
const dateText = (lang, cal, m, d) => t(lang, `fun.bday_date_${cal}`, { month: t(lang, `fun.month_${cal}_${m}`), day: num(lang, d) });

async function birthday(ctx, x) {
  const { chatId, s, lang, parsed, pre, message } = x;
  const cal = calOf(s, lang);
  const r = reply(message);
  const from = message.from;
  if (parsed.sub === 'birthdays') {
    const now = todayIn(cal, s, lang);
    const rows = await fun.upcoming(chatId, cal, now.m, now.d);
    if (!rows.length) return say(ctx, chatId, s, t(lang, 'fun.bdays_none'), null, 'fun-bdays', r);
    const lines = [t(lang, 'fun.bdays_title')];
    for (const b of rows) lines.push(`• ${iso(await users.displayName(Number(b.user_id)), 32)} — ${dateText(lang, cal, Number(b.month), Number(b.day))}`);
    return say(ctx, chatId, s, lines.join('\n'), null, 'fun-bdays', r);
  }
  const text = String(pre.text || '').trim();
  if (!text) {
    const mine = await fun.birthdayOf(chatId, from.id);
    const shown = mine ? t(lang, 'fun.bday_mine', { date: dateText(lang, mine.cal, Number(mine.month), Number(mine.day)) }) : t(lang, 'fun.bday_unset');
    return say(ctx, chatId, s, `${shown}\n${t(lang, `fun.bday_how_${cal}`)}`, null, 'fun-bday', r);
  }
  if (/^(off|remove|delete|حذف|پاک|удалить|删除|supprimer)$/i.test(text)) {
    await fun.removeBirthday(chatId, from.id);
    return say(ctx, chatId, s, t(lang, 'fun.bday_removed'), null, 'fun-bday', r);
  }
  const d = fun.parseBirthday(asciiDigits(text), cal);
  if (!d) return say(ctx, chatId, s, t(lang, `fun.bday_how_${cal}`), null, 'fun-bday', r);
  await users.remember(from);
  await fun.setBirthday(chatId, from.id, cal, d.month, d.day);
  if (chatId < 0) await fun.armFunDue(chatId, nowSec()); /* the clock looks at once (and from then on every morning) */
  return say(ctx, chatId, s, t(lang, 'fun.bday_saved', { user: nameOf(from), date: dateText(lang, cal, d.month, d.day) }), null, 'fun-bday', r);
}

/* The clock greets a quiet group's birthdays from this local hour (a message earlier in the day greets them at once). */
const BDAY_HOUR = 8;

/*
 * Today's birthdays, greeted once per local day: on the day's first message, or from the clock's sweep
 * (clock: true) after BDAY_HOUR when nobody writes. fun_due tells the clock when to look next.
 */
async function greetBirthdays(ctx, chat, s, { clock = false } = {}) {
  const c = chat.chat_id;
  if (!fun.conf(s, 'bday').on) {
    if (clock) await fun.setFunDue(c, 0); /* looked at again with the first message once it's on */
    return;
  }
  const lang = chat.lang;
  const now = nowSec();
  const tz = tzOf(s ? s.tz : 'auto', lang);
  const day = dayOf(s, lang, now);
  const morning = (d) => d * 86400 + BDAY_HOUR * 3600 - tz * 60;
  if (clock && now < morning(day)) return fun.setFunDue(c, morning(day));
  if (!(await fun.claimGreetDay(c, day))) {
    if (clock) await fun.setFunDue(c, morning(day + 1));
    return;
  }
  await fun.setFunDue(c, (await fun.hasBirthdays(c)) ? morning(day + 1) : 0);
  const cal = calOf(s, lang);
  const today = todayIn(cal, s, lang);
  const ids = await fun.claimBirthdays(c, cal, today.m, today.d, today.y);
  if (!ids.length) return;
  const names = [];
  for (const id of ids) names.push(iso(await users.displayName(id), 32));
  await say(ctx, chat.chat_id, s, t(lang, 'fun.bday_greet', { names: names.join(t(lang, 'common.sep')) }), null, 'fun-bday-greet');
}

/* ---------- games ---------- */

async function startGame(ctx, x) {
  const { message, chatId, s, lang, parsed, pre } = x;
  const kind = parsed.code;
  if (kind === 'mafia' || kind === 'spy') return partyLobby(ctx, x, kind);
  const r = reply(message);
  const from = message.from;
  const ttl = fun.GAME_TIME[kind];
  let state = {};
  let ans = null;
  let text;
  let rows = null;
  if (kind === 'guess') {
    ans = String(fun.randInt(1, 100));
    state = { tries: 0, last: {} };
    text = t(lang, 'fun.guess_start', { time: dur(lang, ttl) });
  } else if (kind === 'math') {
    const q = fun.mathQuestion();
    ans = String(q.answer);
    text = t(lang, 'fun.math_start', { q: q.text, time: dur(lang, ttl) });
  } else if (kind === 'scramble') {
    const word = fun.pick(list(lang, 'scramble'));
    ans = norm(word);
    text = t(lang, 'fun.scramble_start', { word: esc(upper(lang, fun.scramble(word))), time: dur(lang, ttl) });
    state = { word };
  } else if (kind === 'typing') {
    const sentence = fun.pick(list(lang, 'typing'));
    ans = norm(sentence);
    state = { sentence, at: nowSec() };
    text = t(lang, 'fun.typing_start', { text: esc(fun.marked(sentence)), time: dur(lang, ttl) });
  } else if (kind === 'cipher') {
    const word = fun.pick(list(lang, 'scramble'));
    const method = fun.pick(fun.puzzles.methods(lang));
    ans = norm(word);
    state = { word, method };
    text = t(lang, 'fun.cipher_start', { code: esc(fun.puzzles.cipher(word, method, lang)), how: inline(lang, `fun.cipher_how_${method}`), time: dur(lang, ttl) });
  } else if (kind === 'hangman') {
    const words = list(lang, 'scramble');
    const word = fun.pick(words).toLowerCase();
    state = { word, letters: fun.puzzles.letters(word, lang, words), guessed: [], miss: 0 };
    text = hangmanText(lang, state);
  } else if (kind === 'emojimovie') {
    const [emoji, title] = fun.pick(fun.puzzles.FILMS);
    const film = fun.culture.items('m').find((m) => m.t === title);
    /* a title, without «The», and the part before a colon («The Lord of the Rings», «2001») */
    const alts = [film.t, film.fa, film.en].filter(Boolean).flatMap((x) => [x, x.replace(/^the\s+/i, ''), x.split(':')[0], x.split(':')[0].replace(/^the\s+/i, '')]);
    ans = titleKey(film.en || film.t);
    state = { emoji, title: lang === 'fa' ? (film.fa || film.t) : (film.en || film.t), alts: [...new Set(alts.map(titleKey))] };
    text = t(lang, 'fun.em_start', { emoji, time: dur(lang, ttl) });
  } else if (kind === 'flags') {
    const code = fun.pick(fun.puzzles.COUNTRIES);
    const names = LANGS.flatMap((l) => inline(l, `gamelist.c_${code}`).split('|'));
    ans = code;
    state = { code, name: inline(lang, `gamelist.c_${code}`).split('|')[0], alts: [...new Set(names.map(titleKey))] };
    text = t(lang, 'fun.fl_start', { flag: fun.puzzles.flagOf(code), time: dur(lang, ttl) });
  } else if (kind === 'riddle') {
    const i = fun.randInt(0, fun.puzzles.RIDDLES - 1);
    const alts = LANGS.flatMap((l) => inline(l, `gamelist.ra_${i}`).split('|'));
    ans = String(i);
    state = { i, answer: inline(lang, `gamelist.ra_${i}`).split('|')[0], alts: [...new Set(alts.map(titleKey))] };
    text = t(lang, 'fun.rd_start', { q: esc(inline(lang, `gamelist.rq_${i}`)), time: dur(lang, ttl) });
  } else if (kind === 'story') {
    state = { lines: pre.first ? [[from.id, nameOf(from), pre.first]] : [] };
    text = storyText(lang, state, ttl);
  } else if (kind === 'case') {
    state = { c: fun.randInt(0, fun.puzzles.CASES.length - 1), shown: 0, out: {} };
    text = caseText(lang, state, ttl);
  } else if (kind === 'whoami') {
    const p = fun.pick(fun.puzzles.PEOPLE);
    const names = LANGS.flatMap((l) => inline(l, `gamelist.wa_n_${p}`).split('|'));
    ans = p;
    state = { p, shown: 1, name: inline(lang, `gamelist.wa_n_${p}`).split('|')[0], alts: [...new Set(names.map(titleKey))] };
    text = whoText(lang, state, ttl);
  } else if (kind === 'treasure') {
    state = { t: fun.randInt(0, fun.puzzles.FIELD ** 2 - 1), dug: {}, by: {} };
    text = t(lang, 'fun.th_start', { n: num(lang, fun.puzzles.DIGS), time: dur(lang, ttl) });
  } else if (kind === 'codebreak') {
    ans = fun.puzzles.secret();
    state = { tries: 0, last: {} };
    text = t(lang, 'fun.cb_start', { time: dur(lang, ttl) });
  } else if (kind === 'trivia') {
    return trivia(ctx, x);
  } else if (kind === 'click') {
    const pool = [...CLICK].sort(() => Math.random() - 0.5).slice(0, 9);
    const target = pool[fun.randInt(0, 8)];
    state = { pool, target, out: {} };
    text = t(lang, 'fun.click_start', { emoji: target });
  } else if (kind === 'rps') {
    state = pre.target ? { a: from.id, b: pre.target.id, accepted: false, picks: {} } : { a: from.id, b: 0, picks: {} };
    text = pre.target ? t(lang, 'fun.rps_challenge', { a: nameOf(from), b: nameOf(pre.target) }) : t(lang, 'fun.rps_bot', { user: nameOf(from) });
  } else if (kind === 'ttt') {
    state = { a: from.id, b: pre.target.id, accepted: false, board: Array(9).fill(''), turn: 'x' };
    text = t(lang, 'fun.ttt_challenge', { a: nameOf(from), b: nameOf(pre.target) });
  }
  const id = await fun.startGame(chatId, kind, { state, answer: ans, byId: from.id, ttl });
  if (!id) return say(ctx, chatId, s, t(lang, 'fun.game_busy'), null, 'fun-busy', r);
  if (kind === 'click') rows = clickRows(id, state.pool);
  else if (kind === 'hangman') rows = hangmanRows(id, state);
  else if (kind === 'story') rows = storyRows(lang, id);
  else if (kind === 'case') rows = caseRows(lang, id, state);
  else if (kind === 'whoami') rows = whoRows(lang, id, state);
  else if (kind === 'treasure') rows = treasureRows(id, state);
  else if (kind === 'rps') rows = state.b ? challengeRows(lang, id) : rpsRows(id);
  else if (kind === 'ttt') rows = challengeRows(lang, id);
  if (from) await users.remember(from);
  if (pre && pre.target) await users.remember(pre.target);
  const m = await say(ctx, chatId, s, text, rows, `fun-${kind}`, r);
  if (m) await fun.setMsg(id, m.message_id);
  else await fun.endGame(id, 'expired');
  return m;
}

async function trivia(ctx, x) {
  const { chatId, s, lang, message, f } = x;
  const line = fun.pick(list(lang, 'trivia'));
  const parts = line.split('|').map((y) => y.trim());
  const correct = Number(asciiDigits(parts[5])) - 1;
  if (parts.length < 6 || !(correct >= 0 && correct < 4)) return null;
  const m = await tryCall(ctx, 'sendPoll', { chat_id: chatId, question: parts[0].slice(0, 300), options: parts.slice(1, 5).map((o) => ({ text: o.slice(0, 100) })),
    type: 'quiz', correct_option_ids: [correct], is_anonymous: chatId > 0, open_period: 60, ...reply(message) }, 'fun-trivia');
  if (!m || !m.poll) return m;
  if (s && Number(s.fun_clean)) await msglog.add(chatId, m.message_id, 0, 'aegis', nowSec() + Number(s.fun_clean));
  if (chatId < 0) {
    const id = await fun.startGame(chatId, 'trivia', { state: { correct, reward: fun.conf(s, f.code).reward }, answer: m.poll.id, byId: message.from.id, ttl: 120 });
    if (id) await fun.setMsg(id, m.message_id);
  }
  return m;
}

const clickRows = (id, pool) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => btn(pool[r * 3 + c], `fn:${id}:c:${r * 3 + c}`)));
const rpsRows = (id) => [['r', 'p', 's'].map((k) => btn(RPS_ICON[k], `fn:${id}:${k}`))];
const challengeRows = (lang, id) => [[btn(t(lang, 'fun.btn_accept'), `fn:${id}:a`), btn(t(lang, 'fun.btn_cancel'), `fn:${id}:x`)]];
const tttRows = (id, board) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => {
  const v = board[r * 3 + c];
  return btn(v === 'x' ? '❌' : v === 'o' ? '⭕' : '▫\uFE0F', `fn:${id}:t:${r * 3 + c}`);
}));

/* Answers in the chat: guesses, sums, words, typed sentences. And the birthday greeting. */
export async function onMessage(ctx, chat, message) {
  if (!chat || !Number(chat.registered) || chat.type === 'channel' || ctx.quiet) return;
  const from = message.from;
  if (!from || from.is_bot || message.sender_chat) return;
  const s = await settings.all(ctx, chat.chat_id);
  if (!flag(s, 'fun_on')) return;
  await greetBirthdays(ctx, chat, s);
  await afkCheck(ctx, chat, s, message);
  const text = String(message.text || '').trim();
  if (!text || text.length > 300) return;
  if (await whoQuestion(ctx, chat, s, message, text)) return;
  const games = await fun.running(chat.chat_id);
  if (!games.length) return;
  const lang = chat.lang;
  const now = nowSec();
  for (const g of games) {
    const st = fun.stateOf(g);
    const c = fun.conf(s, g.kind);
    let won = false;
    if (g.kind === 'guess') {
      const n = toInt(asciiDigits(text));
      if (n === null || n < 1 || n > 100) continue;
      if (Number(st.last[from.id] || 0) > now - 3) continue;
      const next = { ...st, tries: Number(st.tries) + 1, last: { ...st.last, [from.id]: now } };
      if (!(await fun.saveState(g, next))) continue;
      if (String(n) === g.answer) won = true;
      else {
        await say(ctx, chat.chat_id, s, t(lang, n < Number(g.answer) ? 'fun.guess_higher' : 'fun.guess_lower', { n: num(lang, n) }), null, 'fun-guess-hint', reply(message));
        continue;
      }
      if (won && (await fun.endGame(g.id, 'ended', from.id))) {
        await users.remember(from);
        const extra = await reward(chat.chat_id, s, from.id, c.reward, lang);
        await say(ctx, chat.chat_id, s, t(lang, 'fun.guess_win', { user: nameOf(from), n: num(lang, n), tries: num(lang, next.tries) }) + extra, null, 'fun-guess-win', reply(message));
      }
      continue;
    }
    if (g.kind === 'story') {
      const r = message.reply_to_message;
      if (!r || Number(r.message_id) !== Number(g.msg_id) || st.lines.length >= STORY_MAX || [...text].length > 200) continue;
      const next = { ...st, lines: [...st.lines, [from.id, nameOf(from), text]] };
      if (!(await fun.saveState(g, next))) continue;
      const place = { chat_id: chat.chat_id, message_id: Number(g.msg_id) };
      if (next.lines.length >= STORY_MAX && (await fun.endGame(g.id, 'ended', 0))) await edit(ctx, place, storyText(lang, next, 0, true), null, 'fun-story-end');
      else await edit(ctx, place, storyText(lang, next, Number(g.ends_at) - now), storyRows(lang, g.id), 'fun-story');
      continue;
    }
    if (QUIZ_WIN[g.kind]) {
      if (!quizRight(g, st, text) || !(await fun.endGame(g.id, 'ended', from.id))) continue;
      await users.remember(from);
      const extra = await reward(chat.chat_id, s, from.id, c.reward, lang);
      await say(ctx, chat.chat_id, s, t(lang, `fun.${QUIZ_WIN[g.kind]}`, { user: nameOf(from), answer: esc(quizAnswer(g, st)), n: num(lang, st.shown || 1) }) + extra, null,
        `fun-${g.kind}-win`, reply(message));
      continue;
    }
    if (g.kind === 'codebreak') {
      const guess = codeGuess(text);
      if (!guess || Number(st.last[from.id] || 0) > now - 3) continue;
      const next = { ...st, tries: Number(st.tries) + 1, last: { ...st.last, [from.id]: now } };
      if (!(await fun.saveState(g, next))) continue;
      const sc = fun.puzzles.score(guess, g.answer);
      if (sc.a < 4) {
        await say(ctx, chat.chat_id, s, t(lang, 'fun.cb_hint', { guess: codeText(lang, guess), a: num(lang, sc.a), b: num(lang, sc.b) }), null, 'fun-codebreak-hint', reply(message));
        continue;
      }
      if (!(await fun.endGame(g.id, 'ended', from.id))) continue;
      await users.remember(from);
      const extra = await reward(chat.chat_id, s, from.id, c.reward, lang);
      await say(ctx, chat.chat_id, s, t(lang, 'fun.cb_win', { user: nameOf(from), code: codeText(lang, g.answer), n: num(lang, next.tries) }) + extra, null, 'fun-codebreak-win', reply(message));
      continue;
    }
    if (g.kind === 'math') won = toInt(asciiDigits(text.replace(/\s/g, ''))) === Number(g.answer);
    else if (g.kind === 'cipher') won = norm(text) === g.answer;
    else if (g.kind === 'scramble') won = norm(text) === g.answer;
    else if (g.kind === 'typing') won = !fun.pasted(text) && norm(text) === g.answer;
    else continue;
    if (!won || !(await fun.endGame(g.id, 'ended', from.id))) continue;
    await users.remember(from);
    const extra = await reward(chat.chat_id, s, from.id, c.reward, lang);
    const vars = { user: nameOf(from), answer: esc(g.kind === 'scramble' || g.kind === 'cipher' ? st.word : g.answer), time: dur(lang, Math.max(1, now - Number(st.at || g.at))) };
    await say(ctx, chat.chat_id, s, t(lang, `fun.${g.kind}_win`, vars) + extra, null, `fun-${g.kind}-win`, reply(message));
  }
}

/* A private chat's game answers (math, scramble, typing, guess) — the same games, keyed by the user. */
export async function onPrivateText(ctx, user, message) {
  const text = String(message.text || '').trim();
  if (!text || text.startsWith('/')) return false;
  const games = await fun.running(user.user_id);
  if (!games.length) return false;
  const lang = user.lang;
  const now = nowSec();
  for (const g of games) {
    let won = false;
    if (g.kind === 'guess') {
      const n = toInt(asciiDigits(text));
      if (n === null || n < 1 || n > 100) continue;
      const st = fun.stateOf(g);
      const next = { ...st, tries: Number(st.tries) + 1 };
      await fun.saveState(g, next);
      if (String(n) !== g.answer) {
        await send(ctx, user.user_id, t(lang, n < Number(g.answer) ? 'fun.guess_higher' : 'fun.guess_lower', { n: num(lang, n) }), null, 'fun-guess-hint');
        return true;
      }
      if (await fun.endGame(g.id, 'ended', user.user_id)) {
        await send(ctx, user.user_id, t(lang, 'fun.guess_win', { user: iso(fullName(message.from), 32), n: num(lang, n), tries: num(lang, next.tries) }), null, 'fun-guess-win');
      }
      return true;
    }
    const st0 = fun.stateOf(g);
    if (g.kind === 'math') won = toInt(asciiDigits(text.replace(/\s/g, ''))) === Number(g.answer);
    else if (g.kind === 'scramble' || g.kind === 'cipher') won = norm(text) === g.answer;
    else if (g.kind === 'typing') won = !fun.pasted(text) && norm(text) === g.answer;
    else if (QUIZ_WIN[g.kind]) won = quizRight(g, st0, text);
    else if (g.kind === 'codebreak') {
      const guess = codeGuess(text);
      if (!guess) continue;
      const next = { ...st0, tries: Number(st0.tries) + 1 };
      await fun.saveState(g, next);
      const sc = fun.puzzles.score(guess, g.answer);
      if (sc.a < 4) {
        await send(ctx, user.user_id, t(lang, 'fun.cb_hint', { guess: codeText(lang, guess), a: num(lang, sc.a), b: num(lang, sc.b) }), null, 'fun-codebreak-hint');
        return true;
      }
      if (await fun.endGame(g.id, 'ended', user.user_id)) {
        await send(ctx, user.user_id, t(lang, 'fun.cb_win', { user: iso(fullName(message.from), 32), code: codeText(lang, g.answer), n: num(lang, next.tries) }), null, 'fun-codebreak-win');
      }
      return true;
    } else continue;
    if (!won) {
      await send(ctx, user.user_id, t(lang, 'fun.solo_wrong'), null, 'fun-solo-wrong');
      return true;
    }
    if (QUIZ_WIN[g.kind]) {
      if (await fun.endGame(g.id, 'ended', user.user_id)) {
        await send(ctx, user.user_id, t(lang, `fun.${QUIZ_WIN[g.kind]}`, { user: iso(fullName(message.from), 32), answer: esc(quizAnswer(g, st0)), n: num(lang, st0.shown || 1) }), null,
          `fun-${g.kind}-win`);
      }
      return true;
    }
    if (await fun.endGame(g.id, 'ended', user.user_id)) {
      const st = st0;
      await send(ctx, user.user_id, t(lang, `fun.${g.kind}_win`, { user: iso(fullName(message.from), 32), answer: esc(g.kind === 'scramble' || g.kind === 'cipher' ? st.word : g.answer),
        time: dur(lang, Math.max(1, now - Number(st.at || g.at))) }), null, `fun-${g.kind}-win`);
    }
    return true;
  }
  return false;
}

/* A trivia quiz answer: the first right one wins. */
export async function onPollAnswer(ctx, a) {
  if (!a || !a.user || !a.poll_id) return;
  const g = await fun.gameByAnswer('trivia', a.poll_id);
  if (!g) return;
  const st = fun.stateOf(g);
  if (!(a.option_ids || []).includes(Number(st.correct))) return;
  if (!(await fun.endGame(g.id, 'ended', a.user.id))) return;
  const chat = await chats.get(Number(g.chat_id));
  if (!chat) return;
  const s = await settings.all(ctx, chat.chat_id);
  await users.remember(a.user);
  const extra = await reward(chat.chat_id, s, a.user.id, Number(st.reward) || 0, chat.lang);
  await say(ctx, chat.chat_id, s, t(chat.lang, 'fun.trivia_win', { user: nameOf(a.user) }) + extra, null, 'fun-trivia-win',
    Number(g.msg_id) ? { reply_parameters: { message_id: Number(g.msg_id), allow_sending_without_reply: true } } : {});
}

/* ---------- buttons ---------- */

export async function callback(ctx, cq, parts) {
  if (parts[1] === 'f') return falButton(ctx, cq, parts);
  if (parts[1] === 'r') return recButton(ctx, cq, parts);
  if (parts[1] === 'd') return decideButton(ctx, cq, parts);
  if (parts[1] === 'rz' || parts[1] === 'rx') return remindButton(ctx, cq, parts);
  if (parts[1] === 'q') return testButton(ctx, cq, parts);
  if (parts[1] === 'dl') return dreamButton(ctx, cq, parts);
  if (parts[1] === 'mm' || parts[1] === 'gn' || parts[1] === 'er') return puzzleButton(ctx, cq, parts);
  if (parts[1] === 'm' || parts[1] === 'k') return pairButton(ctx, cq, parts);
  if (parts[1] === 't') return fontPage(ctx, cq, parts);
  if (parts[1] === 'cu') return pricesButton(ctx, cq, parts);
  if (parts[1] === 'wx') return weatherButton(ctx, cq, parts);
  const from = cq.from;
  const u = await users.get(from.id);
  const lang0 = u && Number(u.lang_set) ? u.lang : pickLang(from.language_code);
  const g = await fun.game(toInt(parts[1]));
  if (g && g.kind === 'mafia' && /^m[jlsxnv]$/.test(parts[2] || '')) return mafiaButton(ctx, cq, g, parts);
  if (g && g.kind === 'spy' && /^s[jlsxvg]$/.test(parts[2] || '')) return spyButton(ctx, cq, g, parts);
  if (!g || g.status !== 'running' || Number(g.ends_at) <= nowSec()) return answer(ctx, t(lang0, 'fun.game_over'), true);
  const chatId = Number(g.chat_id);
  const chat = chatId < 0 ? await chats.get(chatId) : null;
  const lang = chat ? chat.lang : lang0;
  const s = chat ? await settings.all(ctx, chatId) : null;
  const st = fun.stateOf(g);
  const place = { chat_id: chatId, message_id: Number(g.msg_id) || (cq.message && cq.message.message_id) };
  const act = parts[2];
  const c = fun.conf(s, g.kind);
  if (act === 'x') {
    if (from.id !== Number(st.a) || st.accepted) return answer(ctx, t(lang0, 'fun.not_yours'), true);
    if (await fun.endGame(g.id, 'expired')) await edit(ctx, place, t(lang, 'fun.challenge_cancelled'), null, 'fun-cancel');
    return answer(ctx);
  }
  if (act === 'a') {
    if (from.id !== Number(st.b)) return answer(ctx, t(lang0, 'fun.not_yours'), true);
    if (st.accepted) return answer(ctx);
    const next = { ...st, accepted: true };
    if (!(await fun.saveState(g, next, { extend: 300 }))) return answer(ctx);
    const a = iso(await users.displayName(Number(st.a)), 32);
    const b = iso(await users.displayName(Number(st.b)), 32);
    if (g.kind === 'rps') await edit(ctx, place, t(lang, 'fun.rps_pick', { a, b }), rpsRows(g.id), 'fun-rps');
    else await edit(ctx, place, t(lang, 'fun.ttt_turn', { a, b, turn: a }), tttRows(g.id, st.board), 'fun-ttt');
    return answer(ctx);
  }
  if ((g.kind === 'case' || g.kind === 'whoami') && act === 'q') {
    const max = g.kind === 'case' ? 3 : 4;
    if (Number(st.shown) >= max) return answer(ctx, t(lang0, g.kind === 'case' ? 'fun.cs_no_more' : 'fun.wa_no_more'), true);
    const next = { ...st, shown: Number(st.shown) + 1 };
    if (!(await fun.saveState(g, next))) return answer(ctx);
    const left = Number(g.ends_at) - nowSec();
    if (g.kind === 'case') await edit(ctx, place, caseText(lang, next, left), caseRows(lang, g.id, next), 'fun-case');
    else await edit(ctx, place, whoText(lang, next, left), whoRows(lang, g.id, next), 'fun-whoami');
    return answer(ctx);
  }
  if (g.kind === 'case' && act === 'g') {
    const i = toInt(parts[3]);
    const names = inline(lang, `gamelist.cs_n_${st.c}`).split('|');
    if (i === null || !names[i]) return answer(ctx);
    if (st.out[from.id]) return answer(ctx, t(lang0, 'fun.cs_out'), true);
    if (i !== fun.puzzles.CASES[st.c]) {
      await fun.saveState(g, { ...st, out: { ...st.out, [from.id]: 1 } });
      return answer(ctx, t(lang0, 'fun.cs_wrong', { name: names[i] }), true);
    }
    if (!(await fun.endGame(g.id, 'ended', from.id))) return answer(ctx);
    await users.remember(from);
    const extra = await reward(chatId, s, from.id, c.reward, lang);
    await edit(ctx, place, caseEnd(lang, st, 'cs_win', nameOf(from)) + extra, null, 'fun-case-win');
    return answer(ctx, t(lang0, 'fun.you_won'));
  }
  if (g.kind === 'treasure' && act === 'd') {
    const P = fun.puzzles;
    const cell = toInt(parts[3]);
    if (cell === null || cell < 0 || cell >= P.FIELD ** 2) return answer(ctx);
    if (st.dug[cell] !== undefined) return answer(ctx, t(lang0, 'fun.th_dug'), true);
    const used = Number(st.by[from.id] || 0);
    if (used >= P.DIGS) return answer(ctx, t(lang0, 'fun.th_out'), true);
    const d = P.away(cell, st.t);
    const next = { ...st, dug: { ...st.dug, [cell]: d }, by: { ...st.by, [from.id]: used + 1 } };
    if (!(await fun.saveState(g, next))) return answer(ctx);
    if (d === 0) {
      if (!(await fun.endGame(g.id, 'ended', from.id))) return answer(ctx);
      await users.remember(from);
      const extra = await reward(chatId, s, from.id, c.reward, lang);
      await edit(ctx, place, `${t(lang, 'fun.th_win', { user: nameOf(from) })}${extra}\n\n${treasureBoard(next, true)}`, null, 'fun-treasure-win');
      return answer(ctx, t(lang0, 'fun.you_won'));
    }
    await tryCall(ctx, 'editMessageReplyMarkup', { ...place, reply_markup: markup(treasureRows(g.id, next)) }, 'fun-treasure');
    return answer(ctx, `${P.HEAT[Math.min(d, 4)]} ${inline(lang0, 'fun.th_left', { n: num(lang0, P.DIGS - used - 1) })}`);
  }
  if (g.kind === 'story' && act === 'e') {
    if (from.id !== Number(g.by_id) && !(chat && (await isAdmin(chatId, from.id)))) return answer(ctx, t(lang0, 'fun.not_yours'), true);
    if (await fun.endGame(g.id, 'ended', 0)) await edit(ctx, place, storyText(lang, st, 0, true), null, 'fun-story-end');
    return answer(ctx);
  }
  if (g.kind === 'hangman' && act === 'h') {
    const i = toInt(parts[3]);
    const ch = st.letters[i];
    if (ch === undefined) return answer(ctx);
    if (st.guessed.includes(ch)) return answer(ctx, t(lang0, 'fun.hm_used'), true);
    const next = { ...st, guessed: [...st.guessed, ch], miss: st.miss + (st.word.includes(ch) ? 0 : 1) };
    if (!(await fun.saveState(g, next))) return answer(ctx);
    if (fun.puzzles.solved(st.word, next.guessed)) {
      if (!(await fun.endGame(g.id, 'ended', from.id))) return answer(ctx);
      await users.remember(from);
      const extra = await reward(chatId, s, from.id, c.reward, lang);
      await edit(ctx, place, t(lang, 'fun.hm_win', { user: nameOf(from), answer: esc(st.word) }) + extra, null, 'fun-hangman-win');
      return answer(ctx, t(lang0, 'fun.you_won'));
    }
    if (next.miss >= 6) {
      if (await fun.endGame(g.id, 'ended', 0)) await edit(ctx, place, t(lang, 'fun.hm_lose', { answer: esc(st.word) }), null, 'fun-hangman-lose');
      return answer(ctx);
    }
    await edit(ctx, place, hangmanText(lang, next), hangmanRows(g.id, next), 'fun-hangman');
    return answer(ctx);
  }
  if (g.kind === 'click' && act === 'c') {
    if (st.out[from.id]) return answer(ctx, t(lang0, 'fun.click_out'), true);
    const i = toInt(parts[3]);
    if (st.pool[i] !== st.target) {
      await fun.saveState(g, { ...st, out: { ...st.out, [from.id]: 1 } });
      return answer(ctx, t(lang0, 'fun.click_wrong'), true);
    }
    if (!(await fun.endGame(g.id, 'ended', from.id))) return answer(ctx);
    await users.remember(from);
    const extra = await reward(chatId, s, from.id, c.reward, lang);
    await edit(ctx, place, t(lang, 'fun.click_win', { user: nameOf(from), emoji: st.target }) + extra, null, 'fun-click-win');
    return answer(ctx, t(lang0, 'fun.you_won'));
  }
  if (g.kind === 'rps' && fun.RPS.includes(act)) {
    if (from.id !== Number(st.a) && from.id !== Number(st.b)) return answer(ctx, t(lang0, 'fun.not_yours'), true);
    if (st.b && !st.accepted) return answer(ctx, t(lang0, 'fun.wait_accept'), true);
    if (st.picks[from.id]) return answer(ctx, t(lang0, 'fun.rps_saved'), true);
    const picks = { ...st.picks, [from.id]: act };
    if (!st.b) picks[0] = fun.pick(fun.RPS);
    if (!(await fun.saveState(g, { ...st, picks }))) return answer(ctx);
    const pa = picks[st.a];
    const pb = picks[st.b];
    if (!pa || !pb) return answer(ctx, t(lang0, 'fun.rps_saved'));
    const res = fun.rpsWinner(pa, pb);
    const winner = res === 1 ? Number(st.a) : res === -1 ? Number(st.b) : 0;
    if (!(await fun.endGame(g.id, 'ended', winner))) return answer(ctx);
    const a = iso(await users.displayName(Number(st.a)), 32);
    const b = st.b ? iso(await users.displayName(Number(st.b)), 32) : t(lang, 'fun.the_bot');
    const extra = winner ? await reward(chatId, s, winner, c.reward, lang) : '';
    const line = res === 0 ? t(lang, 'fun.rps_draw') : t(lang, 'fun.rps_won', { user: res === 1 ? a : b });
    await edit(ctx, place, `${t(lang, 'fun.rps_result', { a, b, pa: RPS_ICON[pa], pb: RPS_ICON[pb] })}\n${line}${extra}`, null, 'fun-rps-result');
    return answer(ctx);
  }
  if (g.kind === 'ttt' && act === 't') {
    if (!st.accepted) return answer(ctx, t(lang0, 'fun.wait_accept'), true);
    const mark = from.id === Number(st.a) ? 'x' : from.id === Number(st.b) ? 'o' : null;
    if (!mark) return answer(ctx, t(lang0, 'fun.not_yours'), true);
    if (st.turn !== mark) return answer(ctx, t(lang0, 'fun.ttt_not_turn'), true);
    const cell = toInt(parts[3]);
    if (cell === null || cell < 0 || cell > 8 || st.board[cell]) return answer(ctx, t(lang0, 'fun.ttt_taken'), true);
    const board = st.board.slice();
    board[cell] = mark;
    const next = { ...st, board, turn: mark === 'x' ? 'o' : 'x' };
    if (!(await fun.saveState(g, next, { extend: 120 }))) return answer(ctx);
    const a = iso(await users.displayName(Number(st.a)), 32);
    const b = iso(await users.displayName(Number(st.b)), 32);
    const w = fun.tttWinner(board);
    if (!w) {
      await edit(ctx, place, t(lang, 'fun.ttt_turn', { a, b, turn: next.turn === 'x' ? a : b }), tttRows(g.id, board), 'fun-ttt');
      return answer(ctx);
    }
    const winner = w === 'x' ? Number(st.a) : w === 'o' ? Number(st.b) : 0;
    if (!(await fun.endGame(g.id, 'ended', winner))) return answer(ctx);
    const extra = winner ? await reward(chatId, s, winner, c.reward, lang) : '';
    const line = w === 'draw' ? t(lang, 'fun.ttt_draw') : t(lang, 'fun.ttt_won', { user: w === 'x' ? a : b });
    await edit(ctx, place, `${t(lang, 'fun.ttt_end', { a, b })}\n${line}${extra}`, tttRows(g.id, board).map((row) => row.map((x) => ({ ...x, callback_data: 'nop' }))), 'fun-ttt-end');
    return answer(ctx);
  }
  return answer(ctx);
}

/* Timed endings, on the side of updates. */
export async function sweep(ctx) {
  for (const g of await fun.dueGames(nowSec())) {
    if (g.kind === 'mafia' || g.kind === 'spy') {
      await party(g.kind).due(ctx, g);
      continue;
    }
    if (!(await fun.endGame(g.id, 'expired'))) continue;
    const chatId = Number(g.chat_id);
    const chat = chatId < 0 ? await chats.get(chatId) : null;
    const lang = chat ? chat.lang : ((await users.get(chatId)) || {}).lang || 'en';
    const st = fun.stateOf(g);
    const place = { chat_id: chatId, message_id: Number(g.msg_id) };
    if (g.kind === 'trivia') continue;
    if (g.kind === 'story') {
      if (Number(g.msg_id)) await edit(ctx, place, storyText(lang, st, 0, true), null, 'fun-story-end');
      continue;
    }
    if (g.kind === 'hangman') {
      if (Number(g.msg_id)) await edit(ctx, place, t(lang, 'fun.hm_lose', { answer: esc(st.word) }), null, 'fun-timeout');
      continue;
    }
    if (g.kind === 'case') {
      if (Number(g.msg_id)) await edit(ctx, place, caseEnd(lang, st, 'cs_timeout'), null, 'fun-timeout');
      continue;
    }
    if (g.kind === 'treasure') {
      if (Number(g.msg_id)) await edit(ctx, place, `${t(lang, 'fun.th_timeout')}\n\n${treasureBoard(st, true)}`, null, 'fun-timeout');
      continue;
    }
    if (['click', 'rps', 'ttt'].includes(g.kind)) {
      if (Number(g.msg_id)) await edit(ctx, place, t(lang, 'fun.timeout'), null, 'fun-timeout');
      continue;
    }
    const answerText = { scramble: st.word, cipher: st.word, typing: st.sentence, emojimovie: st.title, flags: st.name, riddle: st.answer, whoami: st.name,
      codebreak: g.kind === 'codebreak' ? codeText(lang, g.answer) : '' }[g.kind] || g.answer;
    await send(ctx, chatId, t(lang, 'fun.game_timeout', { answer: esc(answerText || '') }), null, 'fun-timeout',
      Number(g.msg_id) ? { reply_parameters: { message_id: Number(g.msg_id), allow_sending_without_reply: true } } : {});
  }
  /* the clock's to-do list: symbolic-hour bells and decision reminders */
  const now = nowSec();
  for (const tm of await fun.timers.due(now, 8)) {
    if (!(await fun.timers.take(tm))) continue;
    if (tm.kind === 'bell') await ringBell(ctx, tm, now);
    else if (tm.kind === 'decide') await decideReminder(ctx, tm);
    else if (tm.kind === 'remind') await remindDue(ctx, tm, now);
  }
  /* birthdays in groups where nobody has written today */
  for (const chat of await fun.dueFun(nowSec(), 3)) {
    const s = await settings.all(ctx, chat.chat_id);
    if (!Number(chat.registered) || chat.type === 'channel' || !flag(s, 'fun_on')) await fun.setFunDue(chat.chat_id, 0);
    else await greetBirthdays(ctx, chat, s, { clock: true });
  }
}

/* ========== mafia: a party game on the clock ========== */
/*
 * /mafia opens a lobby in the group: Join / Leave / Start / Cancel, 5–15 players who have pressed Start in Aegis's
 * private chat (their roles come there). Start (whoever opened it, or an admin): players Aegis can no longer reach in
 * private are left out (sendChatAction: nothing is shown to them); roles are dealt — mafia (1 for 5–6 players, 2 for
 * 7–9, 3 for 10–12, 4 for 13–15), a doctor, a detective, citizens — and sent in private (the mafia learn their team).
 * Night (MF.night): by buttons in private the mafia vote for a victim (most votes; a tie: one of them at random), the
 * doctor protects someone (themselves too), the detective checks someone (answered at once). Day (MF.day): the victim,
 * unless protected, is announced with their role; everyone alive votes in the group (most votes is out; a tie, or as
 * many «skip» votes: nobody). A phase ends when everyone has acted, or at its time (the sweep — within a minute while
 * the clock ticks; otherwise with the next update). The town wins with no mafia left; the mafia when they are as many
 * as the rest; after MF.rounds rounds, a draw. Roles are shown at the end; the winners get the game's reward points.
 * Buttons carry the round, so an old one does nothing.
 * callback_data fn:<id>:mj join · ml leave · ms start · mx cancel / end (the host or an admin)
 *   · mn:<round>:<player> a night move (private) · mv:<round>:<player | 0 = skip> a day vote.
 */
const MF = { min: 5, max: 15, lobby: 600, night: 90, day: 150, rounds: 10 };
const mafiaCount = (n) => (n >= 13 ? 4 : n >= 10 ? 3 : n >= 7 ? 2 : 1);
const MF_ROLES = ['m', 'd', 'k', 'c'];
const mfPlain = (st, id) => (st.players.find((p) => Number(p.id) === Number(id)) || {}).name || String(id);
const mfName = (st, id) => iso(mfPlain(st, id), 24);
const mfAlive = (st) => st.players.filter((p) => st.alive[p.id]).map((p) => Number(p.id));
const mfList = (lang, st, ids) => (ids.length ? ids.map((id) => mfName(st, id)).join(t(lang, 'common.sep')) : '—');
const mfPlace = (g) => ({ chat_id: Number(g.chat_id), message_id: Number(g.msg_id) });
const plainOf = (text) => String(text).replace(RLM, '').replace(/<[^>]+>/g, '').slice(0, 190);
async function mfReachable(userId) {
  const u = await users.get(userId);
  return !!(u && Number(u.started) && !Number(u.blocked));
}
async function mfLangOf(userId, fallback) {
  const u = await users.get(userId);
  return u && Number(u.lang_set) ? u.lang : fallback;
}
/* the most chosen id (a tie: one of them at random) */
function mostChosen(ids) {
  const n = {};
  for (const id of ids) n[id] = (n[id] || 0) + 1;
  const top = Math.max(...Object.values(n));
  return Number(fun.pick(Object.keys(n).filter((id) => n[id] === top)));
}
function mfWinner(st) {
  const alive = mfAlive(st);
  const m = alive.filter((id) => st.roles[id] === 'm').length;
  if (!m) return 'town';
  return m >= alive.length - m ? 'mafia' : null;
}
/* Changes a game's state (re-read and tried again when another press changed it meanwhile). fn gives the next state or null. */
async function mfUpdate(g, fn, opts = {}) {
  let cur = g;
  for (let i = 0; i < 3; i += 1) {
    const next = fn(fun.stateOf(cur));
    if (!next) return null;
    if (await fun.saveState(cur, next, opts)) return next;
    cur = await fun.game(g.id);
    if (!cur || cur.status !== 'running') return null;
  }
  return null;
}

function mfLobbyText(lang, st, left) {
  return t(lang, 'fun.mf_lobby', { host: iso(st.host, 24), min: num(lang, MF.min), max: num(lang, MF.max), n: num(lang, st.players.length),
    list: mfList(lang, st, st.players.map((p) => p.id)), time: dur(lang, Math.max(60, left)) });
}
async function mfLobbyRows(ctx, lang, id, p = 'm') {
  const rows = [[btn(t(lang, 'fun.btn_mf_join'), `fn:${id}:${p}j`), btn(t(lang, 'fun.btn_mf_leave'), `fn:${id}:${p}l`)],
    [btn(t(lang, 'fun.btn_mf_start'), `fn:${id}:${p}s`), btn(t(lang, 'fun.btn_mf_cancel'), `fn:${id}:${p}x`)]];
  const bot = await me(ctx).catch(() => null);
  if (bot && bot.username) rows.push([urlBtn(t(lang, 'fun.btn_mf_open'), `https://t.me/${bot.username}`)]);
  return rows;
}

/* /mafia, /spy: the lobby (whoever opens it joins at once when Aegis can write to them). */
async function partyLobby(ctx, x, kind) {
  const { message, chatId, s, lang } = x;
  const cfg = party(kind);
  const from = message.from;
  const cur = await fun.runningOf(chatId, kind);
  if (cur && Number(cur.ends_at) <= nowSec()) await cfg.due(ctx, cur);
  const st = { phase: 'lobby', host: short(fullName(from), 24), players: [], ...cfg.init() };
  if (await mfReachable(from.id)) st.players.push({ id: from.id, name: short(fullName(from), 24) });
  const id = await fun.startGame(chatId, kind, { state: st, byId: from.id, ttl: cfg.lobby });
  if (!id) return say(ctx, chatId, s, t(lang, 'fun.game_busy'), null, 'fun-busy', reply(message));
  await users.remember(from);
  /* not say(): the game's messages must not delete themselves (fun_clean) while it runs */
  const m = await send(ctx, chatId, cfg.text(lang, st, cfg.lobby), await mfLobbyRows(ctx, lang, id, cfg.p), cfg.view, reply(message));
  if (m) await fun.setMsg(id, m.message_id);
  else await fun.endGame(id, 'expired');
  return m;
}

/*
 * The lobby's Start: players Aegis can no longer reach in private are left out (sendChatAction: nothing is shown to
 * them). Too few left: the lobby stays, without them (null). Otherwise { st, ok, dropped }.
 */
async function partyReach(ctx, g, lang, cfg) {
  const st = fun.stateOf(g);
  const ok = [];
  const out = [];
  for (const p of st.players) ((await tryCall(ctx, 'sendChatAction', { chat_id: Number(p.id), action: 'typing' }, `${cfg.kind}-reach`)) ? ok : out).push(p);
  const dropped = out.length ? t(lang, 'fun.mf_dropped', { list: mfList(lang, st, out.map((p) => p.id)) }) : '';
  if (ok.length >= cfg.min) return { st, ok, dropped };
  const next = await mfUpdate(g, (cur) => (cur.phase === 'lobby' ? { ...cur, players: cur.players.filter((p) => !out.some((o) => o.id === p.id)) } : null));
  if (next) await edit(ctx, mfPlace(g), `${dropped ? `${dropped}\n\n` : ''}${cfg.text(lang, next, Number(g.ends_at) - nowSec())}`, await mfLobbyRows(ctx, lang, g.id, cfg.p), cfg.view);
  await answer(ctx, plainOf(t(lang, 'fun.mf_few', { min: num(lang, cfg.min), n: num(lang, ok.length) })), true);
  return null;
}

/* A press in a lobby: <p>s start · <p>j join · <p>l leave. */
async function lobbyPress(ctx, x, cfg) {
  const { g, st, act, from, chat, lang, lang0, no, isHost } = x;
  if (act === `${cfg.p}s`) {
    if (!(await isHost())) return no('mf_not_host');
    if (st.players.length < cfg.min) return no('mf_few', { min: num(lang0, cfg.min), n: num(lang0, st.players.length) });
    return cfg.start(ctx, g, chat, lang);
  }
  if (act === `${cfg.p}j`) {
    if (st.players.some((p) => Number(p.id) === from.id)) return no('mf_in_already', { n: num(lang0, st.players.length) });
    if (st.players.length >= cfg.max) return no('mf_full', { n: num(lang0, cfg.max) });
    if (!(await mfReachable(from.id))) return no('mf_need_pm');
    await users.remember(from);
    const next = await mfUpdate(g, (cur) => (cur.phase === 'lobby' && cur.players.length < cfg.max && !cur.players.some((p) => Number(p.id) === from.id)
      ? { ...cur, players: [...cur.players, { id: from.id, name: short(fullName(from), 24) }] } : null));
    if (!next) return answer(ctx);
    await answer(ctx, plainOf(t(lang0, 'fun.mf_joined', { n: num(lang0, next.players.length) })));
    return edit(ctx, mfPlace(g), cfg.text(lang, next, Number(g.ends_at) - nowSec()), await mfLobbyRows(ctx, lang, g.id, cfg.p), cfg.view);
  }
  if (act === `${cfg.p}l`) {
    const next = await mfUpdate(g, (cur) => (cur.players.some((p) => Number(p.id) === from.id) ? { ...cur, players: cur.players.filter((p) => Number(p.id) !== from.id) } : null));
    if (!next) return answer(ctx);
    await answer(ctx, plainOf(t(lang0, 'fun.mf_left')));
    return edit(ctx, mfPlace(g), cfg.text(lang, next, Number(g.ends_at) - nowSec()), await mfLobbyRows(ctx, lang, g.id, cfg.p), cfg.view);
  }
  return answer(ctx);
}

/* Deals the roles and starts the first night (the lobby's Start). */
async function mfStart(ctx, g, chat, lang) {
  const r = await partyReach(ctx, g, lang, party('mafia'));
  if (!r) return null;
  const { st, ok, dropped } = r;
  const order = [...ok].sort(() => Math.random() - 0.5);
  const k = mafiaCount(order.length);
  const roles = {};
  order.forEach((p, i) => { roles[p.id] = i < k ? 'm' : i === k ? 'd' : i === k + 1 ? 'k' : 'c'; });
  const alive = Object.fromEntries(ok.map((p) => [p.id, 1]));
  const next = { ...st, phase: 'night', round: 1, players: ok, roles, alive, acts: {}, votes: {} };
  if (!(await fun.saveState(g, next, { endsAt: nowSec() + MF.night }))) return answer(ctx);
  await answer(ctx);
  const ids = ok.map((p) => Number(p.id));
  await edit(ctx, mfPlace(g), `${t(lang, 'fun.mf_started', { n: num(lang, ok.length), mafia: num(lang, k), citizens: num(lang, ok.length - k - 2), list: mfList(lang, next, ids) })}${dropped ? `\n\n${dropped}` : ''}`,
    null, 'fun-mafia-start');
  const title = iso(chat ? chat.title || '' : '', 40);
  const team = ids.filter((id) => roles[id] === 'm');
  for (const id of ids) {
    const pl = await mfLangOf(id, lang);
    await send(ctx, id, t(pl, `fun.mf_role_${roles[id]}`, { chat: title, team: mfList(pl, next, team) }), null, 'mafia-role');
  }
  return mfNight(ctx, g, next, lang, chat);
}

/* A night: the group is told, the mafia, doctor and detective get their buttons in private. */
async function mfNight(ctx, g, st, lang, chat) {
  const chatId = Number(g.chat_id);
  const alive = mfAlive(st);
  await send(ctx, chatId, t(lang, 'fun.mf_night', { r: num(lang, st.round), time: dur(lang, MF.night), n: num(lang, alive.length), list: mfList(lang, st, alive) }), null, 'fun-mafia-night');
  const title = iso(chat ? chat.title || '' : '', 40);
  for (const id of alive) {
    const role = st.roles[id];
    if (role === 'c') continue;
    const targets = alive.filter((x) => (role === 'm' ? st.roles[x] !== 'm' : role === 'k' ? x !== id : true));
    const rows = pairs(targets.map((x) => btn(short(mfPlain(st, x), 20), `fn:${g.id}:mn:${st.round}:${x}`)));
    const pl = await mfLangOf(id, lang);
    await send(ctx, id, t(pl, `fun.mf_n_${role}`, { r: num(pl, st.round), chat: title }), rows, 'mafia-night');
  }
}

/* Everyone with a night move has made it. */
function nightDone(st) {
  const alive = mfAlive(st);
  const acts = st.acts || {};
  const m = alive.filter((id) => st.roles[id] === 'm');
  return m.every((id) => (acts.m || {})[id]) && (!alive.some((id) => st.roles[id] === 'd') || acts.d) && (!alive.some((id) => st.roles[id] === 'k') || acts.k);
}

/* The night is over: the victim (unless protected), then the day's vote or the end. */
async function mfNightEnd(ctx, g) {
  const st = fun.stateOf(g);
  if (st.phase !== 'night') return;
  const chatId = Number(g.chat_id);
  const chat = await chats.get(chatId);
  const lang = chat ? chat.lang : 'en';
  const picks = Object.values((st.acts || {}).m || {}).map(Number).filter((id) => st.alive[id] && st.roles[id] !== 'm');
  const victim = picks.length ? mostChosen(picks) : 0;
  const killed = victim && Number((st.acts || {}).d || 0) !== victim ? victim : 0;
  const alive = { ...st.alive };
  if (killed) delete alive[killed];
  const next = { ...st, alive, phase: 'day', acts: {}, votes: {} };
  const win = mfWinner(next);
  if (!(await fun.saveState(g, win ? { ...next, phase: 'over' } : next, { endsAt: nowSec() + MF.day }))) return;
  const morning = killed ? t(lang, 'fun.mf_morning_kill', { r: num(lang, st.round), name: mfName(st, killed), role: t(lang, `fun.mf_r_${st.roles[killed]}`) })
    : t(lang, 'fun.mf_morning_safe', { r: num(lang, st.round) });
  if (win) return mfEnd(ctx, g, next, chat, lang, win, morning);
  await send(ctx, chatId, morning, null, 'fun-mafia-morning');
  const m = await send(ctx, chatId, mfVoteText(lang, next), mfVoteRows(lang, g.id, next), 'fun-mafia-vote');
  if (m) await fun.setMsg(g.id, m.message_id);
}

function mfVoteText(lang, st) {
  const alive = mfAlive(st);
  const lines = [t(lang, 'fun.mf_vote', { r: num(lang, st.round), time: dur(lang, MF.day), n: num(lang, alive.length), list: mfList(lang, st, alive) })];
  const votes = Object.entries(st.votes || {}).filter(([v]) => st.alive[v]);
  if (votes.length) {
    const n = {};
    for (const [, x] of votes) n[x] = (n[x] || 0) + 1;
    const list = Object.entries(n).sort((a, b) => b[1] - a[1]).map(([x, c]) => `${Number(x) ? mfName(st, x) : t(lang, 'fun.mf_skip_name')} ×${num(lang, c)}`);
    lines.push('', t(lang, 'fun.mf_tally', { n: num(lang, votes.length), all: num(lang, alive.length), list: list.join(' · ') }));
  }
  return lines.join('\n');
}
function mfVoteRows(lang, id, st) {
  const rows = pairs(mfAlive(st).map((x) => btn(short(mfPlain(st, x), 20), `fn:${id}:mv:${st.round}:${x}`)));
  rows.push([btn(t(lang, 'fun.btn_mf_skip'), `fn:${id}:mv:${st.round}:0`), btn(t(lang, 'fun.btn_mf_end'), `fn:${id}:mx`)]);
  return rows;
}

/* The day is over: the most voted is out (unless a tie or as many skips), then the next night or the end. */
async function mfDayEnd(ctx, g) {
  const st = fun.stateOf(g);
  if (st.phase !== 'day') return;
  const chatId = Number(g.chat_id);
  const chat = await chats.get(chatId);
  const lang = chat ? chat.lang : 'en';
  const n = {};
  for (const [v, x] of Object.entries(st.votes || {})) if (st.alive[v]) n[x] = (n[x] || 0) + 1;
  const ranked = Object.entries(n).filter(([x]) => Number(x)).sort((a, b) => b[1] - a[1]);
  const skips = n[0] || 0;
  const out = ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) && ranked[0][1] > skips ? Number(ranked[0][0]) : 0;
  const alive = { ...st.alive };
  if (out) delete alive[out];
  const next = { ...st, alive, phase: 'night', round: Number(st.round) + 1, acts: {}, votes: {} };
  const win = mfWinner(next) || (next.round > MF.rounds ? 'draw' : null);
  if (!(await fun.saveState(g, win ? { ...next, phase: 'over' } : next, { endsAt: nowSec() + MF.night }))) return;
  if (Number(g.msg_id)) await edit(ctx, mfPlace(g), mfVoteText(lang, st), null, 'fun-mafia-vote-end');
  const verdict = out ? t(lang, 'fun.mf_out', { name: mfName(st, out), role: t(lang, `fun.mf_r_${st.roles[out]}`) }) : t(lang, 'fun.mf_no_out');
  if (win) return mfEnd(ctx, g, next, chat, lang, win, verdict);
  await send(ctx, chatId, verdict, null, 'fun-mafia-verdict');
  return mfNight(ctx, g, next, lang, chat);
}

/* The end: who won, every role, the reward points. */
async function mfEnd(ctx, g, st, chat, lang, win, before = '', by = null) {
  if (!(await fun.endGame(g.id, 'ended'))) return;
  const chatId = Number(g.chat_id);
  const lines = before ? [before, ''] : [];
  lines.push(by ? t(lang, 'fun.mf_ended', { user: by }) : t(lang, win === 'town' ? 'fun.mf_win_town' : win === 'mafia' ? 'fun.mf_win_mafia' : 'fun.mf_draw', { n: num(lang, MF.rounds) }));
  const roles = st.players.map((p) => `${t(lang, `fun.mf_r_${st.roles[p.id]}`)} — ${mfName(st, p.id)}${st.alive[p.id] ? '' : ' ✝'}`);
  if (roles.length) lines.push('', t(lang, 'fun.mf_roles', { list: roles.join('\n') }));
  const winners = win === 'town' || win === 'mafia' ? st.players.map((p) => Number(p.id)).filter((id) => (st.roles[id] === 'm') === (win === 'mafia')) : [];
  const s = chat ? await settings.all(ctx, chatId) : null;
  const n = fun.conf(s, 'mafia').reward;
  if (winners.length && s && n && flag(s, 'pts_on') && flag(s, 'fun_reward')) {
    for (const id of winners) await stats.adjust(chatId, id, n);
    lines.push('', t(lang, 'fun.mf_reward', { n: num(lang, n) }));
  }
  /* ended by hand during a day: its vote closes (a vote that ended on its own was closed already) */
  if (by && Number(g.msg_id) && st.phase === 'day') await tryCall(ctx, 'editMessageReplyMarkup', { ...mfPlace(g), reply_markup: { inline_keyboard: [] } }, 'fun-mafia-close');
  await send(ctx, chatId, lines.join('\n'), null, 'fun-mafia-end');
}

/* A phase whose time is up (the sweep, or a press or /mafia that finds it): the lobby closes, a night or a day ends. */
async function mafiaDue(ctx, g) {
  const st = fun.stateOf(g);
  if (st.phase === 'night') return mfNightEnd(ctx, g);
  if (st.phase === 'day') return mfDayEnd(ctx, g);
  if (!(await fun.endGame(g.id, 'expired'))) return;
  if (st.phase === 'lobby' && Number(g.msg_id)) {
    const chat = await chats.get(Number(g.chat_id));
    await edit(ctx, mfPlace(g), t(chat ? chat.lang : 'en', 'fun.mf_lobby_timeout'), null, 'fun-mafia-timeout');
  }
}

/* The game's buttons (fn:<id>:m…). */
async function mafiaButton(ctx, cq, g, parts) {
  const from = cq.from;
  const u = await users.get(from.id);
  const lang0 = u && Number(u.lang_set) ? u.lang : pickLang(from.language_code);
  const no = (key, vars) => answer(ctx, plainOf(t(lang0, `fun.${key}`, vars)), true);
  if (g.status !== 'running') return no('game_over');
  if (Number(g.ends_at) <= nowSec()) {
    await mafiaDue(ctx, g);
    return no('mf_not_now');
  }
  const chatId = Number(g.chat_id);
  const chat = await chats.get(chatId);
  const lang = chat ? chat.lang : lang0;
  const st = fun.stateOf(g);
  const act = parts[2];
  const isHost = async () => from.id === Number(g.by_id) || (await isAdmin(chatId, from.id));
  if (act === 'mx') {
    if (!(await isHost())) return no('mf_not_host');
    await answer(ctx);
    if (st.phase === 'lobby') {
      if (await fun.endGame(g.id, 'expired')) await edit(ctx, mfPlace(g), t(lang, 'fun.mf_cancelled'), null, 'fun-mafia-cancel');
      return null;
    }
    return mfEnd(ctx, g, st, chat, lang, null, '', nameOf(from));
  }
  if (st.phase === 'lobby') return lobbyPress(ctx, { g, st, act, from, chat, lang, lang0, no, isHost }, party('mafia'));
  const round = toInt(parts[3]);
  const target = toInt(parts[4]);
  if (round !== Number(st.round) || target === null) return no('mf_not_now');
  if (!st.alive[from.id]) return no('mf_not_player');
  if (act === 'mn') {
    const role = st.roles[from.id];
    if (st.phase !== 'night' || role === 'c' || !st.alive[target]) return no('mf_not_now');
    if ((role === 'm' && st.roles[target] === 'm') || (role === 'k' && target === from.id)) return no('mf_not_now');
    const acts = st.acts || {};
    if (role === 'm' ? (acts.m || {})[from.id] : acts[role]) return no('mf_already');
    const next = await mfUpdate(g, (cur) => {
      const a = cur.acts || {};
      if (cur.phase !== 'night' || Number(cur.round) !== round || (role === 'm' ? (a.m || {})[from.id] : a[role])) return null;
      return { ...cur, acts: role === 'm' ? { ...a, m: { ...(a.m || {}), [from.id]: target } } : { ...a, [role]: target } };
    });
    if (!next) return answer(ctx);
    const pl = lang0;
    const text = role === 'k' ? t(pl, next.roles[target] === 'm' ? 'fun.mf_check_m' : 'fun.mf_check_c', { name: mfName(next, target) }) : t(pl, 'fun.mf_chosen', { name: mfName(next, target) });
    await answer(ctx, plainOf(text), role === 'k');
    if (cq.message) await edit(ctx, { chat_id: from.id, message_id: cq.message.message_id }, `${cq.message.text ? `${esc(cq.message.text)}\n\n` : ''}${text}`, null, 'mafia-night-done');
    if (nightDone(next)) return mfNightEnd(ctx, await fun.game(g.id));
    return null;
  }
  if (act === 'mv') {
    if (st.phase !== 'day' || (target && !st.alive[target])) return no('mf_not_now');
    if (target === from.id) return no('mf_not_self');
    const next = await mfUpdate(g, (cur) => (cur.phase === 'day' && Number(cur.round) === round ? { ...cur, votes: { ...(cur.votes || {}), [from.id]: target } } : null));
    if (!next) return answer(ctx);
    await answer(ctx, plainOf(t(lang0, 'fun.mf_voted', { name: target ? mfName(next, target) : t(lang0, 'fun.mf_skip_name') })));
    if (mfAlive(next).every((id) => (next.votes || {})[id] !== undefined)) return mfDayEnd(ctx, await fun.game(g.id));
    return edit(ctx, mfPlace(g), mfVoteText(lang, next), mfVoteRows(lang, g.id, next), 'fun-mafia-vote');
  }
  return answer(ctx);
}

/* ========== spy: a smaller party game on the clock ========== */
/*
 * /spy opens a lobby like Mafia's (SP.min–SP.max players who pressed Start in Aegis's private chat). Start: one player
 * at random is the spy; everyone else gets the same place in private (one of the 40 in gamelist.sp_words, in each
 * player's own language), the spy gets SP.opts places to guess from as buttons (the right one among them). Talk
 * (SP.talk): the group asks and answers in the chat and votes by buttons in the group (a vote can be changed). With
 * everyone's vote, or at the time, the most voted (alone at the top) is out: not the spy, a tie or no votes — the spy
 * wins; the spy — a last chance (SP.last) to guess. The spy may guess at any time, once: right, the spy wins; wrong,
 * the players win. The place and the spy are shown at the end; the winners get the game's reward points.
 * callback_data fn:<id>:sj join · sl leave · ss start · sx cancel / end (the host or an admin)
 *   · sv:<player> a vote · sg:<k> the spy's guess (the k-th of the options).
 */
const SP = { min: 3, max: 12, lobby: 600, talk: 300, last: 60, opts: 8 };
const spWord = (lang, i) => list(lang, 'sp_words', 'gamelist')[Number(i)] || '?';

/* The two party games' lobby settings. */
function party(kind) {
  return kind === 'spy'
    ? { kind, p: 's', min: SP.min, max: SP.max, lobby: SP.lobby, view: 'fun-spy', text: spLobbyText, start: spStart, due: spyDue, init: () => ({ votes: {} }) }
    : { kind, p: 'm', min: MF.min, max: MF.max, lobby: MF.lobby, view: 'fun-mafia', text: mfLobbyText, start: mfStart, due: mafiaDue,
      init: () => ({ round: 0, roles: {}, alive: {}, acts: {}, votes: {} }) };
}

function spLobbyText(lang, st, left) {
  return t(lang, 'fun.sp_lobby', { host: iso(st.host, 24), min: num(lang, SP.min), max: num(lang, SP.max), n: num(lang, st.players.length),
    list: mfList(lang, st, st.players.map((p) => p.id)), time: dur(lang, Math.max(60, left)) });
}
const spGuessRows = (lang, id, st) => pairs(st.opts.map((w, k) => btn(short(spWord(lang, w), 24), `fn:${id}:sg:${k}`)));
function spVoteText(lang, st) {
  const ids = st.players.map((p) => Number(p.id));
  const lines = [t(lang, 'fun.sp_vote', { time: dur(lang, SP.talk), n: num(lang, ids.length), list: mfList(lang, st, ids) })];
  const votes = Object.values(st.votes || {});
  if (votes.length) {
    const n = {};
    for (const x of votes) n[x] = (n[x] || 0) + 1;
    const tally = Object.entries(n).sort((a, b) => b[1] - a[1]).map(([x, c]) => `${mfName(st, x)} ×${num(lang, c)}`);
    lines.push('', t(lang, 'fun.mf_tally', { n: num(lang, votes.length), all: num(lang, ids.length), list: tally.join(' · ') }));
  }
  return lines.join('\n');
}
function spVoteRows(lang, id, st) {
  const rows = pairs(st.players.map((p) => btn(short(mfPlain(st, p.id), 20), `fn:${id}:sv:${Number(p.id)}`)));
  rows.push([btn(t(lang, 'fun.btn_mf_end'), `fn:${id}:sx`)]);
  return rows;
}

/* The lobby's Start: the spy and the place, the cards in private, the vote in the group. */
async function spStart(ctx, g, chat, lang) {
  const r = await partyReach(ctx, g, lang, party('spy'));
  if (!r) return null;
  const { st, ok, dropped } = r;
  const n = list('en', 'sp_words', 'gamelist').length;
  const w = Math.floor(Math.random() * n);
  const others = [...Array(n).keys()].filter((i) => i !== w).sort(() => Math.random() - 0.5).slice(0, SP.opts - 1);
  const opts = [w, ...others].sort(() => Math.random() - 0.5);
  const spy = Number(fun.pick(ok.map((p) => Number(p.id))));
  const next = { ...st, phase: 'talk', players: ok, spy, w, opts, votes: {} };
  if (!(await fun.saveState(g, next, { endsAt: nowSec() + SP.talk }))) return answer(ctx);
  await answer(ctx);
  const ids = ok.map((p) => Number(p.id));
  await edit(ctx, mfPlace(g), `${t(lang, 'fun.sp_started', { n: num(lang, ok.length), list: mfList(lang, next, ids) })}${dropped ? `\n\n${dropped}` : ''}`, null, 'fun-spy-start');
  const title = iso(chat ? chat.title || '' : '', 40);
  for (const id of ids) {
    const pl = await mfLangOf(id, lang);
    if (id === spy) await send(ctx, id, t(pl, 'fun.sp_card_spy', { chat: title }), spGuessRows(pl, g.id, next), 'spy-card');
    else await send(ctx, id, t(pl, 'fun.sp_card', { chat: title, word: esc(spWord(pl, w)) }), null, 'spy-card');
  }
  const m = await send(ctx, Number(g.chat_id), spVoteText(lang, next), spVoteRows(lang, g.id, next), 'fun-spy-vote');
  if (m) await fun.setMsg(g.id, m.message_id);
  return m;
}

/* The talk is over (everyone voted, or its time): the spy found — a last guess; otherwise the spy wins. */
async function spTalkEnd(ctx, g) {
  const st = fun.stateOf(g);
  if (st.phase !== 'talk') return null;
  const chatId = Number(g.chat_id);
  const chat = await chats.get(chatId);
  const lang = chat ? chat.lang : 'en';
  const n = {};
  for (const x of Object.values(st.votes || {})) n[x] = (n[x] || 0) + 1;
  const ranked = Object.entries(n).sort((a, b) => b[1] - a[1]);
  const out = ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? Number(ranked[0][0]) : 0;
  if (!out || out !== Number(st.spy)) return spEnd(ctx, g, st, chat, lang, 'spy', out ? t(lang, 'fun.sp_wrong', { name: mfName(st, out) }) : t(lang, 'fun.sp_no_out'));
  const next = { ...st, phase: 'last' };
  if (!(await fun.saveState(g, next, { endsAt: nowSec() + SP.last }))) return null;
  if (Number(g.msg_id)) await edit(ctx, mfPlace(g), spVoteText(lang, st), null, 'fun-spy-vote-end');
  await send(ctx, chatId, t(lang, 'fun.sp_caught', { name: mfName(st, out), time: dur(lang, SP.last) }), null, 'fun-spy-caught');
  const pl = await mfLangOf(out, lang);
  return send(ctx, out, t(pl, 'fun.sp_last', { time: dur(pl, SP.last) }), spGuessRows(pl, g.id, next), 'spy-last');
}

/* The end: who won, the spy and the place, the reward points. False when the game had ended already. */
async function spEnd(ctx, g, st, chat, lang, win, before = '', by = null) {
  if (!(await fun.endGame(g.id, 'ended'))) return false;
  const chatId = Number(g.chat_id);
  /* the vote still open (talk) closes; after a vote it was closed already */
  if (Number(g.msg_id) && st.phase === 'talk') await edit(ctx, mfPlace(g), spVoteText(lang, st), null, 'fun-spy-vote-end');
  const lines = before ? [before, ''] : [];
  lines.push(by ? t(lang, 'fun.mf_ended', { user: by }) : t(lang, win === 'spy' ? 'fun.sp_win_spy' : 'fun.sp_win_town'));
  if (st.spy) lines.push(t(lang, 'fun.sp_reveal', { name: mfName(st, st.spy), word: esc(spWord(lang, st.w)) }));
  const winners = by ? [] : st.players.map((p) => Number(p.id)).filter((id) => (id === Number(st.spy)) === (win === 'spy'));
  const s = chat ? await settings.all(ctx, chatId) : null;
  const n = fun.conf(s, 'spy').reward;
  if (winners.length && s && n && flag(s, 'pts_on') && flag(s, 'fun_reward')) {
    for (const id of winners) await stats.adjust(chatId, id, n);
    lines.push('', t(lang, 'fun.mf_reward', { n: num(lang, n) }));
  }
  await send(ctx, chatId, lines.join('\n'), null, 'fun-spy-end');
  return true;
}

/* A phase whose time is up: the lobby closes, the talk ends, the spy's last chance passes (the players win). */
async function spyDue(ctx, g) {
  const st = fun.stateOf(g);
  if (st.phase === 'talk') return spTalkEnd(ctx, g);
  const chat = await chats.get(Number(g.chat_id));
  const lang = chat ? chat.lang : 'en';
  if (st.phase === 'last') return spEnd(ctx, g, st, chat, lang, 'town', t(lang, 'fun.sp_guess_none'));
  if (!(await fun.endGame(g.id, 'expired'))) return null;
  if (st.phase === 'lobby' && Number(g.msg_id)) await edit(ctx, mfPlace(g), t(lang, 'fun.sp_lobby_timeout'), null, 'fun-spy-timeout');
  return null;
}

/* The game's buttons (fn:<id>:s…). */
async function spyButton(ctx, cq, g, parts) {
  const from = cq.from;
  const u = await users.get(from.id);
  const lang0 = u && Number(u.lang_set) ? u.lang : pickLang(from.language_code);
  const no = (key, vars) => answer(ctx, plainOf(t(lang0, `fun.${key}`, vars)), true);
  if (g.status !== 'running') return no('game_over');
  if (Number(g.ends_at) <= nowSec()) {
    await spyDue(ctx, g);
    return no('mf_not_now');
  }
  const chatId = Number(g.chat_id);
  const chat = await chats.get(chatId);
  const lang = chat ? chat.lang : lang0;
  const st = fun.stateOf(g);
  const act = parts[2];
  const isHost = async () => from.id === Number(g.by_id) || (await isAdmin(chatId, from.id));
  if (act === 'sx') {
    if (!(await isHost())) return no('mf_not_host');
    await answer(ctx);
    if (st.phase === 'lobby') {
      if (await fun.endGame(g.id, 'expired')) await edit(ctx, mfPlace(g), t(lang, 'fun.sp_cancelled'), null, 'fun-spy-cancel');
      return null;
    }
    return spEnd(ctx, g, st, chat, lang, null, '', nameOf(from));
  }
  if (st.phase === 'lobby') return lobbyPress(ctx, { g, st, act, from, chat, lang, lang0, no, isHost }, party('spy'));
  if (!st.players.some((p) => Number(p.id) === from.id)) return no('mf_not_player');
  if (act === 'sv') {
    const target = toInt(parts[3]);
    if (st.phase !== 'talk' || !st.players.some((p) => Number(p.id) === target)) return no('mf_not_now');
    if (target === from.id) return no('mf_not_self');
    const next = await mfUpdate(g, (cur) => (cur.phase === 'talk' ? { ...cur, votes: { ...(cur.votes || {}), [from.id]: target } } : null));
    if (!next) return answer(ctx);
    await answer(ctx, plainOf(t(lang0, 'fun.mf_voted', { name: mfName(next, target) })));
    if (next.players.every((p) => (next.votes || {})[p.id] !== undefined)) return spTalkEnd(ctx, await fun.game(g.id));
    return edit(ctx, mfPlace(g), spVoteText(lang, next), spVoteRows(lang, g.id, next), 'fun-spy-vote');
  }
  if (act === 'sg') {
    if (from.id !== Number(st.spy)) return no('sp_not_spy');
    const k = toInt(parts[3]);
    if ((st.phase !== 'talk' && st.phase !== 'last') || k === null || k < 0 || k >= st.opts.length) return no('mf_not_now');
    const guess = Number(st.opts[k]);
    const line = guess === Number(st.w) ? t(lang, 'fun.sp_guess_right', { word: esc(spWord(lang, guess)) }) : t(lang, 'fun.sp_guess_wrong', { guess: esc(spWord(lang, guess)) });
    if (!(await spEnd(ctx, g, st, chat, lang, guess === Number(st.w) ? 'spy' : 'town', line))) return no('game_over');
    const mine = t(lang0, 'fun.sp_guessed', { guess: esc(spWord(lang0, guess)) });
    await answer(ctx, plainOf(mine));
    if (cq.message) await edit(ctx, { chat_id: from.id, message_id: cq.message.message_id }, `${cq.message.text ? `${esc(cq.message.text)}\n\n` : ''}${mine}`, null, 'spy-guessed');
    return null;
  }
  return answer(ctx);
}

/* ========== panelFun: the 🎮 Fun section of a group's panel ========== */

/* ---------- «مسخره بازی» (the who game) and «از ربات بپرس» (Gemini) ---------- */

const mention = (r) => `<a href="tg://user?id=${Number(r.user_id)}">${esc(short(r.first_name || (r.username ? `@${r.username}` : String(r.user_id)), 24))}</a>`;

/*
 * `n` members for a «who» answer: those who wrote here in the last 7 days, then the chat's admins (people, not
 * bots), then the asker — never anyone who opted out. Others than the asker first; when the chat still has fewer
 * than `n` people, some are picked twice (it's a joke, and a quiet group still gets an answer).
 */
async function pickPeople(chatId, asker, n) {
  const out = new Set((await lists.all(chatId, 'nwh', LIST_MAX_ENTRIES)).map((r) => String(r.ekey)));
  const seen = new Set();
  const pool = [];
  const add = (r) => {
    const id = Number(r.user_id);
    if (!id || out.has(String(id)) || seen.has(id)) return;
    seen.add(id);
    pool.push(r);
  };
  (await stats.recentWriters(chatId, nowSec() - 7 * 86400, 80)).forEach(add);
  if (pool.filter((r) => Number(r.user_id) !== asker.id).length < n) {
    (await admins.listRows(chatId)).filter((r) => !Number(r.is_bot)).forEach(add);
  }
  add({ user_id: asker.id, first_name: asker.first_name, username: asker.username });
  const shuffle = (a) => {
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const others = shuffle(pool.filter((r) => Number(r.user_id) !== asker.id));
  const picked = (others.length >= n ? others : [...others, ...pool.filter((r) => Number(r.user_id) === asker.id)]).slice(0, n);
  if (!picked.length) return [];
  const base = picked.slice();
  for (let i = 0; picked.length < n; i += 1) picked.push(base[i % base.length]);
  return shuffle(picked);
}

/* The answer to a «who» question: the question's words with members in place of «کی». Gives the message, or null when nobody may be tagged. */
async function whoAnswer(ctx, chatId, s, lang, message, q) {
  const people = await pickPeople(chatId, message.from, q.people);
  if (!people.length) return say(ctx, chatId, s, t(lang, 'fun.whois_nobody'), null, 'fun-whois-nobody', reply(message));
  const html = q.parts.map((p) => (typeof p === 'string' ? esc(p) : mention(people[p.slot]))).join('');
  return say(ctx, chatId, s, rtl(lang, `🤡 ${html}`), null, 'fun-whois', reply(message));
}

/*
 * A plain question in a group with «مسخره بازی» on: «کی این کار کرد؟» → «‹a member› این کار کرد». Its own
 * switches apply (who may, cooldown, daily limit) but nothing is said when they stop it: it's a pattern,
 * not a command. Gives true when it answered (or was stopped by a limit).
 */
async function whoQuestion(ctx, chat, s, message, text) {
  const q = fun.whoGame.parse(text);
  if (!q || parseCommand(text)) return false;
  const c = fun.conf(s, 'whois');
  if (!c.on) return false;
  const chatId = chat.chat_id;
  const from = message.from;
  const admin = await isAdmin(chatId, from.id);
  if (!admin) {
    const mode = fun.catMode(s, 'social');
    if (c.who === 'd' || mode === 'd' || (mode === 's' && !(await fun.isSpecial(chatId, from.id)))) return false;
  }
  const free = admin && flag(s, 'fun_free');
  if (!free && !(await fun.claimRate(chatId, Number(s.fun_rate)))) return true;
  if ((await fun.claimUse(chatId, from.id, 'whois', c, dayOf(s, chat.lang), { free })) !== 'ok') return true;
  await users.remember(from);
  await whoAnswer(ctx, chatId, s, chat.lang, message, q);
  return true;
}

/* /notag («تگم نکن») and /tagme («تگم کن»): a member leaves or rejoins the people «مسخره بازی» may tag in this group. */
async function selfTag(ctx, message, chat, s, lang, parsed) {
  const from = message.from;
  const chatId = chat.chat_id;
  const say2 = (key) => say(ctx, chatId, s, t(lang, key, { user: nameOf(from) }), null, `fun-${parsed.code}`, reply(message));
  if (parsed.code === 'notag') {
    if (await lists.has(chatId, 'nwh', String(from.id))) return say2('fun.notag_already');
    await lists.upsert(chatId, 'nwh', { ekey: String(from.id), value: fullName(from) || String(from.id), userId: from.id }, from.id);
    return say2('fun.notag_done');
  }
  if (await lists.remove(chatId, 'nwh', String(from.id), from.id)) return say2('fun.tagme_done');
  /* «تگم کن» is also everyday chat: as a plain word it answers only when it changed something */
  return parsed.slash ? say2('fun.tagme_not') : null;
}

/* Gemini's answer as Telegram HTML: escaped, **bold** and # headings bold, list marks as •; at most 3500 characters. */
export function aiHtml(text) {
  const s = String(text || '').slice(0, 3500);
  return s.split('\n').map((line) => {
    let l = esc(line);
    const h = /^\s*#{1,6}\s+(.+)$/.exec(l);
    if (h) return `<b>${h[1].replace(/\*\*/g, '')}</b>`;
    l = l.replace(/^(\s*)[*-]\s+/, '$1• ');
    l = l.replace(/\*\*([^*]{1,300}?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]{0,300}?)\*(?!\*)/g, '$1$2');
    return l;
  }).join('\n');
}

const AI_SYSTEM = 'You are Aegis, a helpful assistant answering a question in a Telegram group. Answer accurately and briefly (at most about 150 words), '
  + 'in the same language as the question. Use plain sentences; short lists are fine; no tables. If you are not sure, say so.';

/*
 * A question to Gemini with the bot owner's key: the daily limit shared by every feature (AI_DAILY_MAX), «typing…», a model
 * Google retired picked again. Gives { text, sources }, or null once the member was told why not (`view`-off, -daily, -<error>).
 */
async function aiCall(ctx, x, question, system, view, opts = {}, extra = null) {
  const { message, chatId, s, lang } = x;
  const r = extra || reply(message);
  const k = await kv.all(ctx);
  if (!k.gemini_key || !k.gemini_model) {
    await say(ctx, chatId, s, t(lang, 'fun.ai_not_connected'), null, `${view}-off`, r);
    return null;
  }
  const day = Math.floor(nowSec() / 86400);
  if (Number(k.ai_day) !== day) {
    await kv.set(ctx, 'ai_day', day);
    await kv.set(ctx, 'ai_n', 0);
  }
  if ((await kv.incr(ctx, 'ai_n')) > AI_DAILY_MAX) {
    await say(ctx, chatId, s, t(lang, 'fun.ai_err_daily'), null, `${view}-daily`, r);
    return null;
  }
  await tryCall(ctx, 'sendChatAction', { chat_id: chatId, action: 'typing', ...(message.message_thread_id ? { message_thread_id: message.message_thread_id } : {}) }, `${view}-typing`);
  let res = await fun.ai.ask(k.gemini_key, k.gemini_model, question, { system, ...opts });
  if (res.error === 'model') {
    /* Google retired the model: pick the key's best one again and ask once more */
    const again = await fun.ai.connect(k.gemini_key);
    if (!again.error) {
      await kv.set(ctx, 'gemini_model', again.model);
      res = await fun.ai.ask(k.gemini_key, again.model, question, { system, ...opts });
    }
  }
  if (res.error) {
    if (res.error === 'key') await errors.record(ctx, new Error(`Gemini refused the key: ${res.message}`), { source: view.replace('-', '.'), chatId, userId: message.from.id });
    const key = ['key', 'quota', 'blocked'].includes(res.error) ? res.error : 'other';
    await say(ctx, chatId, s, t(lang, `fun.ai_err_${key}`), null, `${view}-${key}`, r);
    return null;
  }
  return res;
}

/* «ایجیس میدونی …» (the bot's name in any language) / /know: the question goes to Gemini with the bot owner's key; the answer comes back as a reply. */
async function askAi(ctx, x) {
  const { message, chatId, s, lang, pre } = x;
  const res = await aiCall(ctx, x, pre.text, AI_SYSTEM, 'fun-ask');
  if (!res) return null;
  const lines = [t(lang, 'fun.ai_head', { user: nameOf(message.from) }), aiHtml(res.text)];
  if (res.sources.length) {
    const links = res.sources.map((x2, i) => `<a href="${esc(x2.uri)}">${esc(x2.title || String(i + 1))}</a>`).join(' · ');
    lines.push('', t(lang, 'fun.ai_sources', { list: links }));
  }
  return say(ctx, chatId, s, lines.join('\n'), null, 'fun-ask', reply(message));
}

/* ---------- inline mode: @bot in any chat ---------- */

const INLINE_PAGES = ['uni', 'fa', 'combo', 'mix', 'look', 'frame'];
const INLINE_MAX = 40;
const cut = (str, n) => ([...str].length > n ? `${[...str].slice(0, n - 1).join('')}…` : str);

/*
 * @bot <text> in any chat: the text in up to 40 styles (tap one to send it), then a Hafez reading, a
 * Khayyam quatrain and a famous poem; with no text, just the three readings. The person needs no chat
 * with Aegis. Inline mode must be switched on for the bot in @BotFather (/setinline) — the Bot API
 * can't do that. Off while Aegis is shut down or fun is switched off globally.
 */
export async function inlineQuery(ctx, q) {
  const from = q.from;
  const u = from ? await users.get(from.id) : null;
  const lang = u && Number(u.lang_set) ? u.lang : pickLang(from && from.language_code);
  const bot = (await me(ctx)).username;
  const open = { text: inline(lang, 'fun.in_open'), start_parameter: 'inline' };
  if (ctx.shutdown || !ctx.funOn) {
    return tryCall(ctx, 'answerInlineQuery', { inline_query_id: q.id, results: [], cache_time: 30, is_personal: false, button: open }, 'inline-off');
  }
  const text = String(q.query || '').trim().slice(0, 200);
  const results = [];
  if (text) {
    const r = fun.fonts.render(text);
    const seen = new Set([text]);
    for (const page of INLINE_PAGES) {
      for (const item of r.pages[page] || []) {
        const out = Array.isArray(item) ? item[item.length - 1] : item;
        if (typeof out !== 'string' || !out.trim() || seen.has(out) || out.length > 4096) continue;
        seen.add(out);
        results.push({ type: 'article', id: `f${results.length}`, title: cut(out, 60), description: inline(lang, 'fun.in_font_d', { style: inline(lang, `fal.fp_${page}`) }),
          input_message_content: { message_text: out } });
        if (results.length >= INLINE_MAX) break;
      }
      if (results.length >= INLINE_MAX) break;
    }
  }
  const g = fun.fal.ghazal(fun.randInt(1, fun.fal.HAFEZ_COUNT));
  results.push({ type: 'article', id: `h${g.n}`, title: inline(lang, 'fun.in_hafez_t'), description: inline(lang, 'fun.in_hafez_d'),
    input_message_content: { message_text: hafezText(lang, from, g), parse_mode: 'HTML' },
    reply_markup: { inline_keyboard: [[urlBtn(t(lang, 'fal.btn_ganjoor'), `https://ganjoor.net/hafez/ghazal/sh${g.n}`), urlBtn(inline(lang, 'fun.in_more'), `https://t.me/${bot}`)]] } });
  const p = fun.poems.poem('khayyam', fun.randInt(1, fun.poems.count('khayyam')));
  results.push({ type: 'article', id: `k${p.n}`, title: inline(lang, 'fun.in_khayyam_t'), description: inline(lang, 'fun.in_khayyam_d'),
    input_message_content: { message_text: poemText(lang, from, 'khayyam', p), parse_mode: 'HTML' },
    reply_markup: { inline_keyboard: [[urlBtn(t(lang, 'fal.btn_ganjoor'), p.url)]] } });
  const n = fun.randInt(1, C.count('verses'));
  results.push({ type: 'article', id: `v${n}`, title: inline(lang, 'fun.in_poem_t'), description: inline(lang, 'fun.in_poem_d'),
    input_message_content: { message_text: verseText(lang, from, n), parse_mode: 'HTML' } });
  if (!text) results.unshift({ type: 'article', id: 'hint', title: inline(lang, 'fun.in_hint_t'), description: inline(lang, 'fun.in_hint_d'),
    input_message_content: { message_text: inline(lang, 'fun.in_hint_msg', { bot: `@${bot}` }) } });
  /* the readings are random: no shared cache, and a short personal one */
  return tryCall(ctx, 'answerInlineQuery', { inline_query_id: q.id, results, cache_time: 5, is_personal: true, button: open }, 'inline');
}

export const panelFun = (() => {
  const FIELDS = { o: 'on', w: 'who', c: 'cd', d: 'daily', r: 'reward' };
  const title = (g) => iso(g.chat.title || '', 48);
  const onOff = (lang, v) => t(lang, v ? 'common.on' : 'common.off');
  const limitsText = (lang, c) => t(lang, 'fun.limits', { who: t(lang, `fun.who_${c.who}`), cd: c.cd ? dur(lang, c.cd) : t(lang, 'common.off'),
    daily: c.daily ? num(lang, c.daily) : t(lang, 'fun.unlimited') });

  async function home(ctx, user, g, place) {
    const lang = user.lang;
    const c = g.chat.chat_id;
    const s = await settings.all(ctx, c);
    const on = fun.FEATURES.filter((f) => fun.conf(s, f.code).on).length;
    const lines = [t(lang, 'fun.panel_title', { title: title(g) }), t(lang, 'fun.panel_intro'), '',
      t(lang, 'fun.panel_count', { n: num(lang, on), total: num(lang, fun.FEATURES.length) })];
    const sb = (key) => btn(t(lang, 'chp.setting_btn', { name: t(lang, `chp.k_${key}`), value: valueOf(lang, key, s[key]) }), `g:${c}:fn:s:${key}`);
    /* the two the group switches most: straight from here (the feature's screen opens with its other settings) */
    const quick = (code) => btn(`${fun.conf(s, code).on ? '✅' : '▫\uFE0F'} ${fun.byCode(code).emoji} ${t(lang, `fun.n_${code}`)}`, `g:${c}:fn:f:${code}:o`);
    const kb = [[sb('fun_on')], [quick('whois'), quick('ask')], [sb('fun_rate'), sb('fun_clean')], [sb('fun_reward'), sb('fun_free')], [sb('bday_cal')]];
    kb.push(...pairs(fun.CATS.map((cat) => {
      const feats = fun.FEATURES.filter((f) => f.cat === cat);
      const n = feats.filter((f) => fun.conf(s, f.code).on).length;
      return btn(`${t(lang, `fun.cat_${cat}`)} ${num(lang, n)}/${num(lang, feats.length)}`, `g:${c}:fn:c:${cat}`);
    })));
    kb.push(back(lang, `g:${c}`));
    return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'panel-fun');
  }

  function valueOf(lang, key, v) {
    if (['fun_on', 'fun_reward', 'fun_free'].includes(key)) return onOff(lang, v === '1');
    if (key === 'fun_rate') return Number(v) ? t(lang, 'chp.v_per_min', { n: num(lang, Number(v)) }) : t(lang, 'common.off');
    if (key === 'fun_clean') return Number(v) ? dur(lang, Number(v)) : t(lang, 'common.off');
    return t(lang, `chp.v_${key}_${v}`);
  }

  async function category(ctx, user, g, cat, place) {
    const lang = user.lang;
    const c = g.chat.chat_id;
    const s = await settings.all(ctx, c);
    const mode = fun.catMode(s, cat);
    const lines = [t(lang, 'fun.cat_title', { cat: t(lang, `fun.cat_${cat}`), title: title(g) }), t(lang, 'fun.cat_mode', { v: t(lang, `fun.mode_${mode}`) }), ''];
    const kb = [[btn(t(lang, 'fun.btn_mode', { v: inline(lang, `fun.mode_${mode}`) }), `g:${c}:fn:m:${cat}`),
      btn(t(lang, 'fun.btn_special', { n: num(lang, await lists.count(c, 'fun')) }), `g:${c}:L:fun`)]];
    for (const f of fun.FEATURES.filter((x) => x.cat === cat)) {
      const cf = fun.conf(s, f.code);
      lines.push(`${cf.on ? '✅' : '▫\uFE0F'} ${f.emoji} ${t(lang, `fun.n_${f.code}`)} — ${limitsText(lang, cf)}`);
      kb.push([btn(`${cf.on ? '✅' : '▫\uFE0F'} ${f.emoji} ${t(lang, `fun.n_${f.code}`)}`, `g:${c}:fn:f:${f.code}`)]);
    }
    kb.push(back(lang, `g:${c}:fn`));
    return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'panel-fun-cat');
  }

  async function feature(ctx, user, g, code, place) {
    const lang = user.lang;
    const c = g.chat.chat_id;
    const s = await settings.all(ctx, c);
    const f = fun.byCode(code);
    const cf = fun.conf(s, code);
    const lines = [`${f.emoji} <b>${t(lang, `fun.n_${code}`)}</b>`, t(lang, `fun.d_${code}`), '', t(lang, 'fun.commands', { list: f.cmds.map((x) => `/${x}`).join(' ') }),
      limitsText(lang, cf)];
    if (f.game || f.cat === 'dice') lines.push(t(lang, 'fun.reward_line', { n: cf.reward ? num(lang, cf.reward) : t(lang, 'common.off') }));
    if (code === 'ask') {
      const k = await kv.all(ctx);
      lines.push('', t(lang, k.gemini_key && k.gemini_model ? 'fun.ai_panel_on' : 'fun.ai_panel_off'), t(lang, 'fun.ai_panel_owner'));
    }
    if (code === 'whois') lines.push('', t(lang, 'fun.whois_panel_note', { n: num(lang, (await lists.all(c, 'nwh', LIST_MAX_ENTRIES)).length) }));
    const p = `g:${c}:fn:f:${code}`;
    const kb = [[btn(t(lang, 'fun.btn_on', { v: onOff(lang, cf.on) }), `${p}:o`), btn(t(lang, 'fun.btn_who', { v: t(lang, `fun.who_${cf.who}`) }), `${p}:w`)],
      [btn(t(lang, 'fun.btn_cd', { v: cf.cd ? dur(lang, cf.cd) : t(lang, 'common.off') }), `${p}:c`),
        btn(t(lang, 'fun.btn_daily', { v: cf.daily ? num(lang, cf.daily) : t(lang, 'fun.unlimited') }), `${p}:d`)]];
    if (f.game || f.cat === 'dice') kb.push([btn(t(lang, 'fun.btn_reward', { v: cf.reward ? num(lang, cf.reward) : t(lang, 'common.off') }), `${p}:r`)]);
    kb.push(back(lang, `g:${c}:fn:c:${f.cat}`));
    return screen(ctx, user.user_id, place, lines.join('\n'), kb, 'panel-fun-feature');
  }

  async function callback(ctx, user, g, parts, place) {
    if (g.chat.type === 'channel') return null;
    const a = parts[3];
    if (a === 's') {
      await toggle(ctx, user, g, parts[4]);
      return home(ctx, user, g, place);
    }
    if (a === 'c' && fun.CATS.includes(parts[4])) return category(ctx, user, g, parts[4], place);
    if (a === 'm' && fun.CATS.includes(parts[4])) {
      if (!(await needLevel(ctx, user, g, admins.L.settings))) return null;
      const s = await settings.all(ctx, g.chat.chat_id);
      const modes = fun.CAT_MODES;
      await settings.set(ctx, g.chat.chat_id, `fcat_${parts[4]}`, modes[(modes.indexOf(fun.catMode(s, parts[4])) + 1) % modes.length], user.user_id);
      return category(ctx, user, g, parts[4], place);
    }
    if (a === 'f' && fun.byCode(parts[4])) {
      const code = parts[4];
      const field = FIELDS[parts[5]];
      if (field) {
        /* «از ربات بپرس» spends the bot owner's AI quota: only the group's owner switches or tunes it */
        if (!(await needLevel(ctx, user, g, code === 'ask' ? admins.L.creator : admins.L.settings))) return null;
        const s = await settings.all(ctx, g.chat.chat_id);
        const cf = fun.conf(s, code);
        const cycle = (list0, v) => list0[(list0.indexOf(v) + 1) % list0.length];
        if (field === 'on') cf.on = !cf.on;
        if (field === 'who') cf.who = cf.who === 'a' ? 'd' : 'a';
        if (field === 'cd') cf.cd = cycle(fun.COOLDOWNS, cf.cd);
        if (field === 'daily') cf.daily = cycle(fun.DAILIES, cf.daily);
        if (field === 'reward') cf.reward = cycle(fun.REWARDS, cf.reward);
        await settings.set(ctx, g.chat.chat_id, `fx_${code}`, fun.encodeConf(cf), user.user_id);
        if (code === 'bell' && field === 'on') {
          const c = g.chat.chat_id;
          if (cf.on) await fun.timers.arm(`bell:${c}`, 'bell', { chatId: c, dueAt: fun.nextBell(nowSec(), tzOf(s ? s.tz : 'auto', g.chat.lang)) });
          else await fun.timers.drop(`bell:${c}`);
        }
      }
      return feature(ctx, user, g, code, place);
    }
    return home(ctx, user, g, place);
  }

  return { callback };
})();
