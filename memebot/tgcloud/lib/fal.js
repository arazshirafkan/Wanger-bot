/*
 * Phase 8: 🔮 the Hafez meme fortune (فال حافظ میمی). The user makes a wish and presses the button:
 * a random ghazal (its first two couplets, lib/hafez.js), a short funny reading by the AI (the
 * user's daily AI allowance; without AI, one of the locale's ready readings), and a meme that fits
 * the reading's mood (search for the AI's mood words, else words found in the couplets, else a
 * random meme). Buttons: another fortune, send one to a friend (inline "@bot 🔮"), the whole
 * ghazal on Ganjoor. Inline "@bot 🔮" (or فال) answers with memes captioned with a fortune — no
 * AI there, inline must be fast.
 * Yalda (30 Azar, the longest night): the fortune says so, and the channel gets one Yalda fortune
 * post with the first update after YALDA_HOUR (kv yalda:<year>; off with the meme-of-the-day switch).
 *
 * callback_data: hf:o (open a fortune) | hf:n (another one). /fal, /start fal, m:hf.
 */
import { ENV } from './env.js';
import { YALDA_HOUR } from './config.js';
import * as admin from './adminstore.js';
import * as ai from './ai.js';
import { botUsername } from './bot.js';
import { GHAZALS } from './hafez.js';
import { t } from './i18n.js';
import { DEFAULT_LANG } from './locales/index.js';
import { indexWords, normalize } from './normalize.js';
import { bumpDay } from './statsstore.js';
import * as store from './store.js';
import { answer, captionable, send, sendMeme } from './tg.js';
import { cut, esc, jalali, tehranDay, tehranHour } from './util.js';

const READINGS = 8;

export const pickGhazal = () => GHAZALS[Math.floor(Math.random() * GHAZALS.length)];
export const ganjoorUrl = (g) => `https://ganjoor.net/hafez/ghazal/sh${g[0]}`;

/* Yalda: the last two days of Azar and the first of Dey (the night of 30 Azar is the longest). */
export function isYalda(nowSec) {
  const [, m, d] = jalali(tehranDay(nowSec));
  return (m === 9 && d >= 29) || (m === 10 && d === 1);
}
const isYaldaNight = (nowSec) => {
  const [, m, d] = jalali(tehranDay(nowSec));
  return m === 9 && d === 30;
};

/* Mood words found in the couplets themselves (when there is no AI reading). */
const THEMES = [
  [/عشق|یار|دلبر|جانان|معشوق|نگار|دلدار|حبیب/, 'عشق'],
  [/ساقی|باده|شراب|جام|مطرب|میکده|خرابات|سرمست/, 'جشن'],
  [/غم|درد|اشک|هجر|فراق|هجران|خون/, 'غم'],
  [/صبر|امید|وصل|بهار|گل|صبا/, 'امید'],
  [/زاهد|شیخ|واعظ|صوفی|محتسب/, 'مسخره'],
  [/زر|گنج|سیم|دولت/, 'پول'],
];
export function themeWords(g) {
  const text = normalize(g.slice(1).join(' '));
  const out = THEMES.filter(([re]) => re.test(text)).map(([, w]) => w);
  return out.length ? out : ['خنده'];
}

export const couplets = (g) => `<i>${esc(g[1])}\n${esc(g[2])}\n${esc(g[3])}\n${esc(g[4])}</i>`;
const readyReading = (lang) => t(lang, `fal.fb.${Math.floor(Math.random() * READINGS)}`);

const SCHEMA = {
  type: 'OBJECT',
  properties: { reading: { type: 'STRING' }, keywords: { type: 'ARRAY', items: { type: 'STRING' } } },
  required: ['reading', 'keywords'],
};
const prompt = (g, yalda) => 'You are a witty, kind Persian (Farsi) fortune teller in a meme bot. Someone took a "فال حافظ" and got:\n'
  + `${g[1]}\n${g[2]}\n${g[3]}\n${g[4]}\n`
  + 'reading: a short funny modern interpretation for their day in colloquial Persian, 2 sentences, at most 220 characters, '
  + `like a friend joking${yalda ? ', with a Yalda night touch (watermelon, pomegranate, the longest night)' : ''}; nothing rude or sad. `
  + 'keywords: 3 short Persian words for the mood of your reading, to find a fitting meme (e.g. خنده، عشق، امتحان، خواب).';

/* A meme that fits the words (random among the best few), else any captionable public meme. */
async function memeFor(words, uid) {
  const rows = words.length ? (await store.searchAny(words, 5, uid)).filter((m) => m.kind !== 'sticker') : [];
  if (rows.length) return rows[Math.floor(Math.random() * rows.length)];
  const [m] = await store.randomMemes(1, null, true);
  return m || null;
}

/* m:hf, /fal, /start fal */
export async function showIntro(ctx, nowSec) {
  const key = isYalda(nowSec) ? 'fal.intro_yalda' : 'fal.intro';
  await send(ctx, 'fal.intro', t(ctx.lang, key), [[{ text: t(ctx.lang, 'fal.open_btn'), callback_data: 'hf:o' }]]);
  return answer(ctx);
}

/* The fortune as a caption: title, couplets, reading. */
export const falText = (lang, g, reading, yalda) => `${t(lang, yalda ? 'fal.title_yalda' : 'fal.title')}\n\n${couplets(g)}\n\n${t(lang, 'fal.reading', { text: esc(reading) })}`;

/* hf:o, hf:n — a fortune. */
export async function draw(ctx, user, role, settings, nowSec) {
  await answer(ctx);
  const g = pickGhazal();
  const yalda = isYalda(nowSec);
  let reading = '';
  let words = [];
  const a = await ai.allowance(user.id, role, settings, nowSec);
  if (a.key) {
    const r = await ai.askJson(a.key, nowSec, prompt(g, yalda), SCHEMA, { temperature: 0.9 });
    if (r.ok && r.data && r.data.reading) {
      reading = cut(String(r.data.reading).replace(/\s+/g, ' ').trim(), 300);
      words = [...new Set((Array.isArray(r.data.keywords) ? r.data.keywords : []).flatMap((k) => indexWords(String(k))))].slice(0, 6);
    }
  }
  if (!reading) {
    reading = readyReading(ctx.lang);
    words = themeWords(g).flatMap((w) => normalize(w).split(' '));
  }
  await bumpDay('fal', nowSec);
  const m = await memeFor(words, user.id);
  const kb = [
    [{ text: t(ctx.lang, 'fal.again_btn'), callback_data: 'hf:n' }],
    [{ text: t(ctx.lang, 'fal.share_btn'), switch_inline_query: '🔮' }, { text: t(ctx.lang, 'fal.full_btn'), url: ganjoorUrl(g) }],
  ];
  const text = falText(ctx.lang, g, reading, yalda);
  if (!m) return send(ctx, 'fal', text, kb);
  try {
    await sendMeme(ctx, 'fal', ctx.chatId, m.kind, m.file_id, text, kb);
  } catch (err) {
    await send(ctx, 'fal', text, kb);
  }
  return null;
}

/* Inline "@bot 🔮": up to `n` memes, each captioned with its own fortune (ready readings, no AI). */
export async function inlineFortunes(lang, n, bot, nowSec) {
  const rows = await store.randomMemes(n, null, true);
  const yalda = isYalda(nowSec);
  return rows.map((m) => {
    const g = pickGhazal();
    return { meme: m, caption: `${falText(lang, g, readyReading(lang), yalda)}\n\n${t(lang, 'fal.inline_tail', { bot: esc(bot) })}` };
  });
}

/* Yalda night: one fortune post in the channel (side task). True when posted. */
export async function maybeYaldaPost(ctx, nowSec) {
  const chat = ENV.motdChannelId || ENV.backupChannelId;
  if (!chat || !isYaldaNight(nowSec) || tehranHour(nowSec) < YALDA_HOUR) return false;
  const year = jalali(tehranDay(nowSec))[0];
  const done = await store.kvGet(`yalda:${year}`);
  if (done) return false;
  if (!(await store.claimEvery('yalda:try', nowSec, 1800))) return false;
  await store.kvSet(`yalda:${year}`, '', nowSec);
  if (!(await admin.getSettings()).motd) return false;
  const lang = DEFAULT_LANG;
  const bot = await botUsername(ctx, nowSec);
  const g = pickGhazal();
  const m = await memeFor(themeWords(g).flatMap((w) => normalize(w).split(' ')), 0);
  const text = `${t(lang, 'fal.yalda_post')}\n\n${couplets(g)}\n\n${t(lang, 'fal.reading', { text: esc(t(lang, 'fal.yalda_reading')) })}`;
  const kb = [[{ text: t(lang, 'fal.yalda_btn'), url: `https://t.me/${bot}?start=fal` }]];
  try {
    if (m && captionable(m.kind)) await sendMeme(ctx, 'fal.yalda', chat, m.kind, m.file_id, text, kb);
    else await send(ctx, 'fal.yalda', text, kb, { chatId: chat, rethrow: true });
    return true;
  } catch (err) {
    console.warn(`the Yalda post failed: ${String((err && err.description) || err)}`);
    return false;
  }
}
