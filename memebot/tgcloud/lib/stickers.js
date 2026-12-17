/*
 * Phase 8: 🧩 a personal sticker pack. The user's favourite stickers and their own sticker uploads
 * become a real Telegram sticker set, m<user id>_by_<bot>, that they can add with one tap. Each
 * press adds up to PACK_STEP more (Telegram allows PACK_MAX in a set); "➕ more" continues. The
 * format (static / animated / video) comes from the file (getFile's path, else its first bytes).
 * Photos can't become stickers here: that needs resizing to 512 px, which the isolate can't do.
 * callback_data: pk (build / add more). In /fav and the "more" menu.
 */
import { api } from 'sdk';
import { PACK_MAX, PACK_STEP } from './config.js';
import { botUsername } from './bot.js';
import { t } from './i18n.js';
import * as social from './socialstore.js';
import { answer, call, describeError, send } from './tg.js';
import { cut } from './util.js';

export const packName = (uid, bot) => `m${uid}_by_${bot}`;

/* 'static' | 'animated' | 'video', or null. */
export async function stickerFormat(ctx, fileId) {
  try {
    const f = await call(ctx, 'getFile', { file_id: fileId }, 'pack.file');
    const path = String((f && f.file_path) || '');
    if (/\.tgs$/i.test(path)) return 'animated';
    if (/\.webm$/i.test(path)) return 'video';
    if (/\.webp$/i.test(path)) return 'static';
    const b = await api.getFileContent(fileId);
    if (b[0] === 0x1f && b[1] === 0x8b) return 'animated';
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'static';
  } catch (err) {
    console.warn(`sticker format: ${describeError(err)}`);
  }
  return null;
}

async function exists(ctx, name) {
  try {
    await call(ctx, 'getStickerSet', { name }, 'pack.get');
    return true;
  } catch (err) {
    return false;
  }
}

/* pk */
export async function buildPack(ctx, user, nowSec) {
  await answer(ctx, t(ctx.lang, 'pack.wait'));
  const bot = await botUsername(ctx, nowSec);
  const name = packName(user.id, bot);
  const have = await social.countPack(user.id);
  const room = Math.max(0, Math.min(PACK_STEP, PACK_MAX - have));
  const items = room ? await social.packCandidates(user.id, room + 1) : [];
  const link = [[{ text: t(ctx.lang, 'pack.open_btn'), url: `https://t.me/addstickers/${name}` }]];
  if (!items.length) {
    return send(ctx, 'pack.none', t(ctx.lang, have ? 'pack.up_to_date' : 'pack.empty', { n: have }), have ? link : null);
  }
  const batch = items.slice(0, room);
  let made = have > 0 && (await exists(ctx, name));
  let added = 0;
  for (const m of batch) {
    const format = await stickerFormat(ctx, m.file_id);
    if (!format) continue;
    const sticker = { sticker: m.file_id, format, emoji_list: ['😂'] };
    try {
      if (!made) {
        const title = cut(t(ctx.lang, 'pack.title', { name: user.first_name || '', bot }), 64);
        await call(ctx, 'createNewStickerSet', { user_id: user.id, name, title, stickers: [sticker] }, 'pack.create');
        made = true;
      } else {
        await call(ctx, 'addStickerToSet', { user_id: user.id, name, sticker }, 'pack.add');
      }
      await social.addPackItem(user.id, m.id, nowSec);
      added += 1;
    } catch (err) {
      console.warn(`sticker ${m.id} for the pack: ${describeError(err)}`);
      if (!made) break;
    }
  }
  if (!made) return send(ctx, 'pack.fail', t(ctx.lang, 'pack.fail'));
  const more = items.length > room && have + added < PACK_MAX;
  const kb = [...link, ...(more ? [[{ text: t(ctx.lang, 'pack.more_btn'), callback_data: 'pk' }]] : [])];
  return send(ctx, 'pack.ready', t(ctx.lang, 'pack.ready', { added, n: have + added }), kb);
}
