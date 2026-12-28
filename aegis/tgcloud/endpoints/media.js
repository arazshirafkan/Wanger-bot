/*
 * The media Mini App (webapp/media.html): reading text (OCR, Tesseract.js) and QR codes in a photo,
 * on the member's own device. { action: 'get', job } gives the page its texts and the photo (base64);
 * { action: 'send', job, text } sends the text read to the member's private chat. A job belongs to
 * the member who asked for it (ui/media.js); who is asking comes from the init data Telegram signs and
 * the platform verifies, never from the input.
 * Also the 🖼 gift wall as a picture (webapp/wall.html, drawn on the member's device): { action: 'wall' } gives
 * what the wall shows (the same as ui/owner.js wallScreen), { action: 'wall_send', image } sends the picture
 * (a JPEG or PNG, base64) to the member's own private chat, a few an hour.
 * And 🎆 the year with gifts, drawn the same way: { action: 'recap', who: 'yr' (the owner's year, the owner only) | 'me' (the
 * caller's own share), back: 0 | 1 } gives the texts; wall_send with m: 'yr' | 'me' sends it with the year's caption.
 * 😂 A meme from a photo job (webapp/meme.html): { action: 'meme', job } gives the photo and the texts, { action: 'meme_send',
 * job, image } sends the finished picture to the member's own chat. 🪪 The /me card (webapp/card.html): { action: 'card', chat }
 * gives the caller's own card in that group, { action: 'card_send', chat, image } sends its picture. Pictures: ui/media.js
 * sendPicture (JPEG or PNG, ≤ 3 MB, a few an hour). 📚 { action: 'catalog' } gives every fun feature, by group, in the
 * caller's language (webapp/catalog.html; the rest of that page comes from site-strings.js).
 */
import { EndpointError, InputFile } from 'sdk';
import { OWNER_ID } from '../lib/config.js';
import * as audit from '../lib/core/audit.js';
import * as errors from '../lib/core/errors.js';
import * as kv from '../lib/core/kv.js';
import { base64, unbase64 } from '../lib/core/files.js';
import { sniff } from '../lib/core/image.js';
import { call, createCtx, me, send } from '../lib/core/tg.js';
import { tzOf } from '../lib/core/clock.js';
import { esc, fullName, nowSec, short, toInt } from '../lib/core/util.js';
import * as chats from '../lib/engines/chats.js';
import * as fun from '../lib/engines/fun.js';
import { gifts } from '../lib/engines/system.js';
import * as settings from '../lib/engines/settings.js';
import * as users from '../lib/engines/users.js';
import { sendPicture } from '../lib/ui/media.js';
import { cardData } from '../lib/ui/social.js';
import { isRtl, num, pickLang, t } from '../lib/i18n/index.js';

const plain = (s) => String(s).replace(/[\u200F\u2068\u2069]/g, '');
const bare = (s) => plain(s).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const OCR_LANGS = { fa: 'fas+eng', en: 'eng', ru: 'rus+eng', zh: 'chi_sim+eng', fr: 'fra+eng', ar: 'ara+eng', uz: 'uzb+eng', es: 'spa+eng', uk: 'ukr+eng',
  id: 'ind+eng', de: 'deu+eng', pt: 'por+eng', tr: 'tur+eng' };

const PIC_MAX = 3 * 1024 * 1024;

/* 🖼 The gift wall for the picture: plain texts only (the page draws them), never who gave anonymously. */
async function wall(input, user, lang) {
  const ctx = createCtx({ kind: 'endpoint' });
  try {
    const cfg = await gifts.config(ctx);
    const year = input.action === 'recap' || (input.action === 'wall_send' && (input.m === 'yr' || input.m === 'me'));
    if (!cfg.wall && user.id !== OWNER_ID && !year) throw new EndpointError(bare(t(lang, 'gift.wall_closed')), { code: 'OFF' });
    const now = nowSec();
    const owner = cfg.name || bare(t(lang, 'gift.owner_default')).replace(/<[^>]+>/g, '');
    if (input.action === 'wall_send') {
      const bytes = unbase64(String(input.image || '').replace(/^data:image\/[a-z]+;base64,/, ''));
      const kind = bytes ? sniff(bytes) : null;
      if (!bytes || bytes.length > PIC_MAX || (kind !== 'jpeg' && kind !== 'png')) throw new EndpointError(bare(t(lang, 'gift.pic_bad')), { code: 'BAD' });
      if ((await gifts.picsLately(user.id, now)) >= gifts.PICS_HOUR) throw new EndpointError(bare(t(lang, 'gift.pic_limit', { n: gifts.PICS_HOUR })), { code: 'LIMIT' });
      await call(ctx, 'sendPhoto', { chat_id: user.id, photo: new InputFile(bytes, kind === 'png' ? 'gift-wall.png' : 'gift-wall.jpg', { type: `image/${kind}` }),
        caption: t(lang, year ? 'gift.pic_year_caption' : 'gift.pic_caption', { owner: esc(owner), bot: esc((await me(ctx)).username) }), parse_mode: 'HTML' }, 'gift-wall-pic');
      await audit.log(user.id, 'system.gifts_wall_pic', { details: { bytes: bytes.length } });
      return { ok: true, text: bare(t(lang, 'gift.pic_sent')) };
    }
    if (input.action === 'recap') return recap(ctx, input, user, lang, cfg, owner, now);
    const tot = await gifts.totals(now);
    const kinds = (await gifts.byItem(8)).map((k) => [gifts.emojiOf(k.item), bare(num(lang, Number(k.n)))]);
    const friends = [];
    for (const f of await gifts.friends(12)) {
      const lv = gifts.levelOf(Number(((await gifts.giver(Number(f.user_id))) || {}).gifts) || 0);
      friends.push(`${lv.emoji ? `${lv.emoji} ` : ''}${short(await users.displayName(Number(f.user_id)), 20)}`);
    }
    const notes = [];
    for (const p of await gifts.pinned(2)) {
      const g = await gifts.giver(Number(p.user_id));
      const who = !Number(p.anon) && g && Number(g.shown) ? short(await users.displayName(Number(p.user_id)), 24) : bare(t(lang, 'gift.wall_a_friend'));
      notes.push({ e: gifts.emojiOf(p.item), text: short(p.note, 140), who });
    }
    const ch = await gifts.chainTotals();
    const words = ['pic_title', 'pic_send', 'pic_sending', 'pic_hint', 'pic_friends'];
    return {
      lang, rtl: isRtl(lang), owner, bot: (await me(ctx)).username,
      title: bare(t(lang, 'gift.pic_head', { owner })),
      total: bare(t(lang, 'gift.pic_total', { n: tot.all, people: tot.people })),
      extra: [tot.tg ? bare(t(lang, 'gift.wall_tg', { n: tot.tg })) : '', tot.cards ? bare(t(lang, 'gift.wall_cards', { n: tot.cards })) : '',
        ch.people ? bare(t(lang, 'gift.wall_chain', { n: ch.people })) : ''].filter(Boolean),
      kinds, friends, notes, text: Object.fromEntries(words.map((w) => [w, bare(t(lang, `gift.${w}`))])),
    };
  } catch (err) {
    if (err instanceof EndpointError) throw err;
    await errors.record(ctx, err, { source: 'endpoint.wall', userId: user.id });
    throw err;
  }
}

/* 🎆 The year with gifts for the picture: the owner's whole year, or the caller's own share (counts only, no names). */
async function recap(ctx, input, user, lang, cfg, owner, now) {
  const mine = input.who !== 'yr';
  if (!mine && user.id !== OWNER_ID) throw new EndpointError(bare(t(lang, 'gift.wall_closed')), { code: 'OFF' });
  const o = await users.get(OWNER_ID);
  const y = gifts.yearOf(now, tzOf('auto', (o && o.lang) || 'en', now), toInt(input.back) === 1 ? 1 : 0);
  const r = await gifts.recap(y.start, y.end, mine ? user.id : 0);
  const year = bare(t(lang, lang === 'fa' ? 'gift.yr_name_j' : 'gift.yr_name', { jy: y.jy, gy: y.gy, gy2: y.gy + 1 }));
  const kinds = r.top.map((k) => [gifts.emojiOf(k.item), bare(num(lang, Number(k.n)))]);
  const extra = mine
    ? [r.tg ? bare(t(lang, 'gift.my_tg', { n: r.tg, s: r.stars })) : '', r.passed ? bare(t(lang, 'gift.my_passed', { n: r.passed })) : '']
    : [r.newPeople ? bare(t(lang, 'gift.yr_new', { n: r.newPeople })) : '', r.tg ? bare(t(lang, 'gift.yr_tg', { n: r.tg, s: r.stars })) : '',
      r.cards ? bare(t(lang, 'gift.yr_cards', { n: r.cards })) : '', r.passed ? bare(t(lang, 'gift.yr_chain', { n: r.passed, d: r.longest })) : ''];
  const words = ['pic_title', 'pic_send', 'pic_sending', 'pic_hint', 'pic_friends'];
  return {
    lang, rtl: isRtl(lang), owner, bot: (await me(ctx)).username, emoji: '🎆', theme: 'year',
    title: bare(t(lang, mine ? 'gift.pic_my_head' : 'gift.pic_year_head', { owner, year })),
    total: bare(t(lang, mine ? 'gift.pic_my_total' : 'gift.pic_total', { n: r.n, people: r.people || 0 })),
    extra: extra.filter(Boolean), kinds, friends: [], notes: [],
    text: { ...Object.fromEntries(words.map((w) => [w, bare(t(lang, `gift.${w}`))])), pic_title: bare(t(lang, 'gift.pic_year_title')) },
  };
}

/* 📚 every fun feature by its group, in the caller's language: the catalog Mini App filters it on the device */
function catalog(lang) {
  const cats = [];
  for (const f of fun.FEATURES) {
    let c = cats.find((x) => x.code === f.cat);
    if (!c) cats.push((c = { code: f.cat, name: bare(t(lang, `fun.cat_${f.cat}`)), feats: [] }));
    c.feats.push({ e: f.emoji, n: bare(t(lang, `fun.n_${f.code}`)), d: bare(t(lang, `fun.d_${f.code}`)), cmds: f.cmds.slice(0, 5), priv: fun.PRIVATE_OK.has(f.code) });
  }
  return { lang, rtl: isRtl(lang), cats };
}

const picError = (lang, why) => new EndpointError(bare(t(lang, why === 'limit' ? 'media.pic_limit' : 'media.pic_bad', { n: fun.PICS_HOUR })), { code: why.toUpperCase() });
const PIC_WORDS = ['pic_send', 'pic_sending', 'pic_hint'];
const picWords = (lang) => Object.fromEntries(PIC_WORDS.map((w) => [w, bare(t(lang, `media.${w}`))]));

/* 🪪 the caller's own card in a group (as /me shows it), for the picture; only where the group keeps statistics or points */
async function cardPic(input, user, lang) {
  const ctx = createCtx({ kind: 'endpoint' });
  try {
    const c = toInt(input.chat);
    const chat = c < 0 ? await chats.get(c) : null;
    const s = chat && Number(chat.registered) && Number(chat.active) && chat.type !== 'channel' ? await settings.all(ctx, c) : null;
    const d = s && (settings.flag(s, 'stats_on') || settings.flag(s, 'pts_on')) ? await cardData(lang, chat, user.id) : null;
    if (!d || !d.known) throw new EndpointError(bare(t(lang, 'soc.card_pic_none')), { code: 'NONE' });
    const name = fullName(user).slice(0, 64);
    const title = bare(chat.title || '').slice(0, 64);
    const bot = (await me(ctx)).username;
    if (input.action === 'card_send') {
      const why = await sendPicture(ctx, user.id, input.image, t(lang, 'soc.card_caption', { user: esc(name), title: esc(short(title, 40)), bot: esc(bot) }), 'card');
      if (why) throw picError(lang, why);
      return { ok: true, text: bare(t(lang, 'media.pic_sent')) };
    }
    const labels = ['level', 'points', 'rank', 'messages', 'thanks', 'streak', 'badges'];
    return {
      lang, rtl: isRtl(lang), bot, name, title, level: bare(num(lang, d.level)), points: bare(num(lang, d.points)), rank: bare(num(lang, d.rank)),
      messages: bare(num(lang, d.messages)), thanks: bare(num(lang, d.thanks)), streak: bare(num(lang, d.streak)), badges: d.badges.map(bare).slice(0, 12),
      progress: d.next > 0 ? Math.max(0, Math.min(1, d.points / d.next)) : 1, toNext: bare(t(lang, 'soc.card_l_next', { n: Math.max(0, d.next - d.points) })),
      text: { ...picWords(lang), pic_title: bare(t(lang, 'soc.card_pic_title')), ...Object.fromEntries(labels.map((w) => [w, bare(t(lang, `soc.card_l_${w}`))])) },
    };
  } catch (err) {
    if (err instanceof EndpointError) throw err;
    await errors.record(ctx, err, { source: 'endpoint.media', userId: user.id });
    throw err;
  }
}

export default async function (input, pctx) {
  const init = (pctx && pctx.initData) || {};
  const user = init.user;
  if (!user) throw new EndpointError('No user', { code: 'NO_USER' });
  const u = await users.get(user.id);
  const lang = u && Number(u.lang_set) ? u.lang : pickLang(user.language_code);
  /* the gift wall's picture is not a media tool: the team's media switch leaves it alone; a shutdown does not */
  if (input && (input.action === 'wall' || input.action === 'wall_send' || input.action === 'recap')) {
    if ((await kv.get('shutdown')) === '1') throw new EndpointError(bare(t(lang, 'gift.closed_toast')), { code: 'OFF' });
    return wall(input, user, lang);
  }
  if (input && input.action === 'catalog') return catalog(lang);
  if (input && (input.action === 'card' || input.action === 'card_send')) {
    if ((await kv.get('shutdown')) === '1') throw new EndpointError(bare(t(lang, 'gift.closed_toast')), { code: 'OFF' });
    return cardPic(input, user, lang);
  }
  if ((await kv.get('g_media')) === '0') throw new EndpointError('Media tools are turned off', { code: 'OFF' });
  const j = await fun.job(toInt(input && input.job));
  if (!j || Number(j.user_id) !== user.id || j.kind !== 'photo') throw new EndpointError(plain(t(lang, 'media.gone')), { code: 'GONE' });
  const ctx = createCtx({ kind: 'endpoint' });
  try {
    if (input.action === 'send') {
      const text = String(input.text || '').trim().slice(0, 3500);
      if (!text) throw new EndpointError(plain(t(lang, 'media.app_empty')), { code: 'EMPTY' });
      await send(ctx, user.id, t(lang, 'media.app_sent_text', { text: `<code>${esc(text)}</code>` }), null, 'media-ocr-text');
      return { ok: true, text: plain(t(lang, 'media.app_sent')) };
    }
    if (input.action === 'meme_send') {
      const why = await sendPicture(ctx, user.id, input.image, t(lang, 'media.meme_caption', { bot: esc((await me(ctx)).username) }), 'meme');
      if (why) throw picError(lang, why);
      return { ok: true, text: bare(t(lang, 'media.pic_sent')) };
    }
    const bytes = await call(ctx, 'getFileContent', { file_id: fun.jobData(j).big || j.file_id }, 'media-app-get');
    if (bytes.length > 6 * 1024 * 1024) throw new EndpointError(plain(t(lang, 'media.too_big')), { code: 'TOO_BIG' });
    const kind = sniff(bytes);
    const words = input.action === 'meme' ? ['meme_title', 'meme_top', 'meme_bottom', 'meme_size', ...PIC_WORDS]
      : ['app_title', 'app_ocr', 'app_qr', 'app_lang', 'app_run', 'app_running', 'app_copy', 'app_copied', 'app_send', 'app_none', 'app_qr_none', 'app_note'];
    return {
      lang, rtl: isRtl(lang), ocrLang: OCR_LANGS[lang] || 'eng', mime: kind === 'png' ? 'image/png' : 'image/jpeg', image: base64(bytes),
      text: Object.fromEntries(words.map((w) => [w, plain(t(lang, `media.${w}`))])),
    };
  } catch (err) {
    if (err instanceof EndpointError) throw err;
    await errors.record(ctx, err, { source: 'endpoint.media', userId: user.id });
    throw err;
  }
}
