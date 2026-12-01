// The private chat's shell: the language picker (first /start), the main menu — 🤫 whispers,
// 💬 anonymous messages, 🎲 random chat, 🧱 Anonymous Wall, 📱 the Mini App, and 👑 the panel for the
// owner and the admins — help, the privacy page, the forced-join screen, and the command menu: the
// bot's defaults per Telegram-app language (set once per version), and each user's own chat in the
// language they chose in the bot (with /admin for the owner and the admins).
import { LANGS } from './config.js';
import { botInfo } from './bot.js';
import { adFor } from './ads.js';
import { inboxUrl } from './card.js';
import { channelUrl, checkJoin } from './join.js';
import { LANG_NAMES, langOf, t } from './i18n.js';
import { getStaff } from './staff.js';
import { setKv, setLang, setUserField } from './store.js';
import {
  answer, btn, call, describeError, inlineBtn, isApiError, send, show, urlBtn, webAppBtn,
} from './tg.js';
import { esc, truncate } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);

export const backBtn = (ctx, data = 'm') => btn(T(ctx, 'btn.back'), data);
export const homeBtn = (ctx) => btn(T(ctx, 'btn.home'), 'm');

// ---------- language ----------

/** Every language, three to a row; the last rows hold two each rather than leave one alone (3·3·3·2·2). */
export const langKeyboard = () => {
  const b = LANGS.map((l) => btn(LANG_NAMES[l], `L:${l}`));
  const rows = [];
  let i = 0;
  while (b.length - i > 4 || b.length - i === 3) {
    rows.push(b.slice(i, i + 3));
    i += 3;
  }
  for (; i < b.length; i += 2) rows.push(b.slice(i, i + 2));
  return rows;
};

export async function showLangPicker(ctx) {
  return show(ctx, 'lang_picker', [
    '🌐 <b>زبان ربات را انتخاب کنید</b>',
    '🌐 <b>Choose the bot\'s language</b>',
    '🌐 <b>Выберите язык бота</b>',
    '🌐 اللغة · 语言 · Til · Idioma · Мова · Langue · Bahasa · Sprache · Dil',
  ].join('\n'), langKeyboard());
}

/** "L:<lang>": saves the choice, then `next` (normally the main menu). */
export async function chooseLang(ctx, user, kv, lang, next) {
  if (!LANGS.includes(lang)) return answer(ctx);
  user.lang = lang;
  ctx.lang = lang;
  await setLang(user.id, lang);
  await answer(ctx, T(ctx, 'lang.saved'));
  return next(ctx, user, kv);
}

// ---------- main menu and the whisper section ----------

/**
 * The main menu: the four sections, the Mini App (the inbox page; needs the bot's id, known once the
 * bot has seen itself) and, for the owner and the admins, the panel.
 */
export function mainKeyboard(ctx, kv = null, { staff = false } = {}) {
  const kb = [
    [btn(T(ctx, 'main.btn_whisper'), 'ws'), btn(T(ctx, 'main.btn_anon'), 'an')],
    [btn(T(ctx, 'main.btn_random'), 'rc'), btn(T(ctx, 'main.btn_confess'), 'cf')],
  ];
  const botId = kv && Number(kv.bot_id);
  if (botId) kb.push([webAppBtn(T(ctx, 'main.btn_miniapp'), inboxUrl(botId, ctx.lang))]);
  kb.push([btn(T(ctx, 'main.btn_lang'), 'lg'), btn(T(ctx, 'main.btn_help'), 'hp')]);
  kb.push([btn(T(ctx, 'main.btn_privacy'), 'pv')]);
  if (kv && kv.store_on === '1') kb.push([btn(T(ctx, 'sx.btn_store'), 'sx')]); // ⭐ lib/stars.js
  if (staff) kb.push([btn(T(ctx, 'main.btn_admin'), 'a')]);
  return kb;
}

/** The main menu's keyboard as `user` sees it: with the Mini App (once the bot's id is known) and the panel for staff. */
export async function menuKeyboard(ctx, user, kv) {
  if (kv) await botInfo(ctx, kv);
  return mainKeyboard(ctx, kv, { staff: !!(user && (await getStaff(user.id))) });
}

export async function showMain(ctx, user, kv, note = '') {
  const bot = await botInfo(ctx, kv);
  const name = esc(user.pName || user.firstName || '');
  const text = T(ctx, 'main.text', { name, bot: esc(bot.username || 'bot') }) + T(ctx, 'main.line_confess');
  const kb = await menuKeyboard(ctx, user, kv);
  const ad = await adFor(ctx, kv, user); // the owner's sponsored line, now and then (lib/ads.js)
  if (ad && ad.row) kb.push(ad.row);
  return show(ctx, 'main', `${note ? `${note}\n\n` : ''}${text}${ad ? ad.line : ''}`, kb);
}

export async function showWhisperSection(ctx, kv) {
  const bot = await botInfo(ctx, kv);
  const kb = [
    [inlineBtn(T(ctx, 'ws.btn_send'))],
    [btn(T(ctx, 'ws.btn_media'), 'wm')],
    [btn(T(ctx, 'ws.btn_sent'), 'h:s:0'), btn(T(ctx, 'ws.btn_received'), 'h:r:0')],
    [btn(T(ctx, 'ws.btn_settings'), 'st'), btn(T(ctx, 'ws.btn_blocks'), 'bl')],
    [btn(T(ctx, 'ws.btn_help'), 'hp:w'), backBtn(ctx)],
  ];
  return show(ctx, 'whisper_section', T(ctx, 'ws.text', { b: `@${esc(bot.username || 'bot')}` }), kb);
}

/** "hp" (index), "hp:w" (whispers), "hp:a" (anonymous messages). */
export async function showHelp(ctx, kv, topic = '') {
  const bot = await botInfo(ctx, kv);
  const b = `@${esc(bot.username || 'bot')}`;
  if (topic === 'w') return show(ctx, 'help_whisper', T(ctx, 'help.w', { b }), [[btn(T(ctx, 'help.btn_anon'), 'hp:a')], [backBtn(ctx, 'ws')]]);
  if (topic === 'a') return show(ctx, 'help_anon', T(ctx, 'help.a', { b }), [[btn(T(ctx, 'help.btn_whisper'), 'hp:w')], [backBtn(ctx, 'an')]]);
  return show(ctx, 'help', T(ctx, 'help.index', { b }),
    [[btn(T(ctx, 'help.btn_whisper'), 'hp:w'), btn(T(ctx, 'help.btn_anon'), 'hp:a')], [backBtn(ctx)]]);
}

export async function showPrivacy(ctx) {
  return show(ctx, 'privacy', T(ctx, 'privacy.text'), [[btn(T(ctx, 'privacy.btn_delete'), 'dd')], [backBtn(ctx)]]);
}

export async function showHint(ctx, user = null, kv = null) {
  ctx.messageId = null;
  return send(ctx, 'hint', T(ctx, 'main.hint'), await menuKeyboard(ctx, user, kv));
}

// ---------- forced join ----------

/** The lock screen: one link button per missing channel and a re-check button. */
export async function showJoin(ctx, missing) {
  const kb = missing.map((ch) => [urlBtn(`📢 ${truncate(ch.title || ch.username, 40)}`, channelUrl(ch))]);
  kb.push([btn(T(ctx, 'join.btn_done'), 'j')]);
  const lines = missing.map((ch) => `• @${esc(ch.username)}`).join('\n');
  return show(ctx, 'join', T(ctx, 'join.text', { list: lines }), kb);
}

/** Runs the join check for a private-chat feature; shows the lock screen and returns false if not joined. */
export async function requireJoin(ctx, user, kv, opts = {}) {
  const j = await checkJoin(ctx, user, kv, opts);
  if (j.ok) return true;
  await showJoin(ctx, j.missing);
  return false;
}

/** "✅ عضو شدم": a fresh check; once joined, `next` continues. */
export async function recheckJoin(ctx, user, kv, next) {
  const j = await checkJoin(ctx, user, kv, { fresh: true });
  if (!j.ok) {
    await answer(ctx, T(ctx, 'join.not_yet'), { alert: true });
    return showJoin(ctx, j.missing);
  }
  await answer(ctx, T(ctx, 'join.ok'));
  return next(ctx, user, kv);
}

// ---------- the bot's command menu and description, per language ----------

const CMDS_VERSION = '4'; // 3: Arabic and Turkish · 4: thirteen languages
// Languages whose bot texts one update sets (3 Bot API calls each); the rest wait for the next updates,
// so no single update is slowed by the whole list.
const TEXTS_PER_UPDATE = 5;

/** Localized /commands and "what can this bot do" texts (ensureBotTexts). Never throws. */
const COMMANDS = ['start', 'whisper', 'anon', 'link', 'inbox', 'profile', 'lang', 'help', 'privacy'];

/**
 * This user's chat gets the command menu in the language they chose in the bot — Telegram otherwise
 * shows the one for their app's language — with /admin for the owner and the admins. Set when the
 * language (or staff membership: lib/admin.js clears users.cmd_set) changes; a passing failure is tried
 * again on a later update, a refusal is not.
 */
export async function syncChatCommands(ctx, user) {
  try {
    if (!user || !user.lang || !user.started || !user.active) return;
    const lang = langOf(user);
    if (user.cmdSet && user.cmdSet.split('+')[0] === lang) return;
    const marker = `${lang}${(await getStaff(user.id)) ? '+a' : ''}`;
    await setUserField(user.id, 'cmd_set', marker);
    user.cmdSet = marker;
    const names = marker.endsWith('+a') ? [...COMMANDS, 'admin'] : COMMANDS;
    await call(ctx, 'setMyCommands', {
      commands: names.map((c) => ({ command: c, description: t(lang, `cmd.${c}`) })),
      scope: { type: 'chat', chat_id: user.id },
    }, 'chat_commands');
  } catch (err) {
    console.warn(`chat commands for ${user && user.id} failed: ${describeError(err)}`);
    // a passing failure (no answer, 429, 5xx) is tried again on a later update; a refusal (400, 403) is not
    if (user && user.cmdSet && !(isApiError(err) && err.code < 500 && err.code !== 429)) {
      try {
        await setUserField(user.id, 'cmd_set', '');
        user.cmdSet = '';
      } catch (e) { /* the marker stays; a language change sets the menu again */ }
    }
  }
}

/**
 * Once per version: the default (English) /commands, description and short description, then each
 * language's. kv.cmds is "<version>" when all are set, "<version>:<next>" in between.
 */
export async function ensureBotTexts(ctx, kv) {
  if (kv.cmds === CMDS_VERSION) return;
  const all = [null, ...LANGS];
  const [ver, at] = String(kv.cmds || '').split(':');
  const from = ver === CMDS_VERSION ? Math.min(all.length, Number(at) || 0) : 0;
  const to = Math.min(all.length, from + TEXTS_PER_UPDATE);
  const mark = to >= all.length ? CMDS_VERSION : `${CMDS_VERSION}:${to}`;
  await setKv('cmds', mark);
  kv.cmds = mark;
  for (const lang of all.slice(from, to)) {
    const l = lang || 'en';
    const commands = COMMANDS.map((c) => ({ command: c, description: t(l, `cmd.${c}`) }));
    const code = lang ? { language_code: lang } : {};
    try {
      await call(ctx, 'setMyCommands', { commands, ...code }, 'bot_commands');
      await call(ctx, 'setMyDescription', { description: t(l, 'bot.description'), ...code }, 'bot_description');
      await call(ctx, 'setMyShortDescription', { short_description: t(l, 'bot.short'), ...code }, 'bot_short');
    } catch (err) {
      console.warn(`bot texts (${l}) failed: ${describeError(err)}`);
    }
  }
}
