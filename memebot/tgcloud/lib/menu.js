/*
 * Welcome, help, the language picker and the hint for stray text.
 * callback_data: lang:<code>[:u|:f|:q] (then: the upload help, favourites, the request offer) | m:up | m:my | m:fav | m:tags
 *   | m:top | m:me | m:help | m:lang | m:rnd | m:req | m:inv (Phase 7)
 *   | m:adm (staff only: opens the admin / moderator panel; the button is shown only to staff)
 *   | m:fun | m:more | m:home (Phase 8: the fun and more screens, back) | m:hf m:fd m:bt m:ch m:wr (Phase 8)
 */
import { DAILY_UPLOADS } from './config.js';
import { botUsername } from './bot.js';
import { LANGS, t } from './i18n.js';
import { LOCALES } from './locales/index.js';
import { isYalda } from './fal.js';
import { makerButton } from './maker.js';
import { ensureOwnerMenus } from './owner.js';
import { edit, send } from './tg.js';
import { cut, esc } from './util.js';

/* role: owner | admin | mod | null — staff get the panel button on top. yalda: the fortune's
   button becomes the Yalda fortune (lib/fal.js isYalda). Phase 8: less used things moved to the
   🎉 fun and 🧰 more screens (m:fun, m:more; m:home back), edited in place. */
export function mainKeyboard(lang, role = null, yalda = false) {
  return [
    ...(role ? [[{ text: t(lang, role === 'mod' ? 'menu.mod_panel' : 'menu.admin_panel'), callback_data: 'm:adm' }]] : []),
    [{ text: t(lang, yalda ? 'menu.fal_yalda' : 'menu.fal'), callback_data: 'm:hf' }],
    [{ text: t(lang, 'menu.upload'), callback_data: 'm:up' }, { text: t(lang, 'menu.find'), callback_data: 'm:fd' }],
    [{ text: t(lang, 'menu.my'), callback_data: 'm:my' }, { text: t(lang, 'menu.fav'), callback_data: 'm:fav' }],
    [{ text: t(lang, 'menu.fun'), callback_data: 'm:fun' }, { text: t(lang, 'menu.more'), callback_data: 'm:more' }],
    [{ text: t(lang, 'menu.search'), switch_inline_query_current_chat: '' }],
    [{ text: t(lang, 'menu.lang'), callback_data: 'm:lang' }, { text: t(lang, 'menu.help'), callback_data: 'm:help' }],
  ];
}

const homeRow = (lang) => [{ text: t(lang, 'menu.home'), callback_data: 'm:home' }];

/* 🎉 fun: the battle, random and hot memes, the challenge, the leaderboard, the year card. */
export const funKeyboard = (lang) => [
  [{ text: t(lang, 'menu.battle'), callback_data: 'm:bt' }, { text: t(lang, 'menu.random'), callback_data: 'm:rnd' }],
  [{ text: t(lang, 'menu.hot'), switch_inline_query_current_chat: '🔥 ' }, { text: t(lang, 'menu.challenge'), callback_data: 'm:ch' }],
  [{ text: t(lang, 'menu.top'), callback_data: 'm:top' }, { text: t(lang, 'menu.wrapped'), callback_data: 'm:wr' }],
  homeRow(lang),
];

/* 🧰 more: profile, invites, requests, alerts, the meme maker, the sticker pack, hashtags. */
export function moreKeyboard(lang) {
  const maker = makerButton(lang);
  return [
    [{ text: t(lang, 'menu.profile'), callback_data: 'm:me' }, { text: t(lang, 'menu.invite'), callback_data: 'm:inv' }],
    [{ text: t(lang, 'menu.requests'), callback_data: 'm:req' }, { text: t(lang, 'menu.alerts'), callback_data: 'al:l' }],
    [...(maker ? [maker] : []), { text: t(lang, 'menu.pack'), callback_data: 'pk' }],
    [{ text: t(lang, 'menu.tags'), callback_data: 'm:tags' }],
    homeRow(lang),
  ];
}

/* The picker is written in every language at once: the user may not read the current one. */
export async function sendLanguagePicker(ctx, next = '') {
  const text = LANGS.map((l) => t(l, 'lang.prompt')).join('\n');
  const kb = [LANGS.map((l) => ({ text: LOCALES[l]._name, callback_data: `lang:${l}${next ? `:${next}` : ''}` }))];
  await send(ctx, 'lang.pick', text, kb);
}

export async function sendWelcome(ctx, from, nowSec, role = null) {
  if (role === 'owner') await ensureOwnerMenus(ctx, nowSec);
  const bot = await botUsername(ctx, nowSec);
  await send(ctx, 'start', t(ctx.lang, 'start.welcome', { name: esc(cut(from.first_name || '', 40)), bot: esc(bot) }), mainKeyboard(ctx.lang, role, isYalda(nowSec)));
}

export async function sendHelp(ctx, nowSec, messageId = null, role = null) {
  const bot = await botUsername(ctx, nowSec);
  const text = t(ctx.lang, 'help', { bot: esc(bot), limit: DAILY_UPLOADS });
  if (messageId && (await edit(ctx, 'help', messageId, text, mainKeyboard(ctx.lang, role, isYalda(nowSec))))) return;
  await send(ctx, 'help', text, mainKeyboard(ctx.lang, role, isYalda(nowSec)));
}

export async function sendUploadHow(ctx) {
  await send(ctx, 'upload.how', t(ctx.lang, 'upload.how'));
}

/* Text that is not a command and not awaited: explain, and offer to search for it. */
export async function sendHint(ctx, text, nowSec) {
  const bot = await botUsername(ctx, nowSec);
  const q = cut(String(text).replace(/\s+/g, ' ').trim(), 60);
  const kb = q ? [[{ text: t(ctx.lang, 'hint.search_btn', { q: cut(q, 24) }), switch_inline_query_current_chat: q }]] : null;
  await send(ctx, 'hint', t(ctx.lang, 'hint', { bot: esc(bot) }), kb);
}
