/*
 * Phase 7: /export (owner) — the bot's data as one JSON file sent to the owner: every meme row
 * (file ids, keywords, AI text, counters, channel post ids), users (no message history), favourites,
 * likes, staff, forced-join channels, synonyms, requests and the settings in effect. Never the Gemini key or any
 * other secret. With the file ids the memes can be restored for this same bot; the channel posts
 * (backup_msg_id) let a new bot recover the files themselves. Read page by page (EXPORT_PAGE rows).
 */
import { InputFile } from 'sdk';
import * as admin from './adminstore.js';
import { botUsername } from './bot.js';
import { t } from './i18n.js';
import { call, describeError, send } from './tg.js';
import { esc, gregorian, tehranDay, utf8Bytes } from './util.js';

const EXPORT_PAGE = 500;
const EXPORT_MAX = 100000;

async function all(read, cursorOf) {
  const out = [];
  let cursor = 0;
  while (out.length < EXPORT_MAX) {
    const rows = await read(cursor, EXPORT_PAGE);
    out.push(...rows);
    if (rows.length < EXPORT_PAGE) break;
    cursor = cursorOf(rows[rows.length - 1]);
  }
  return out;
}

export async function exportAll(ctx, nowSec) {
  await send(ctx, 'export.wait', t(ctx.lang, 'export.wait'));
  const strip = (rows) => rows.map(({ r, ...rest }) => rest);
  const data = {
    format: 'memebot-backup-1',
    bot: await botUsername(ctx, nowSec),
    exported_at: nowSec,
    memes: await all(admin.exportMemes, (r) => r.id),
    users: await all(admin.exportUsers, (r) => r.id),
    favorites: strip(await all(admin.exportFavorites, (r) => r.r)),
    likes: strip(await all(admin.exportLikes, (r) => r.r)),
    ...(await admin.exportSmall()),
    settings: await admin.getSettings(),
  };
  const [y, m, d] = gregorian(tehranDay(nowSec));
  const name = `memebot-backup-${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}.json`;
  const bytes = utf8Bytes(JSON.stringify(data));
  try {
    await call(ctx, 'sendDocument', {
      chat_id: ctx.chatId,
      document: new InputFile(bytes, name, { type: 'application/json' }),
      caption: t(ctx.lang, 'export.caption', { memes: data.memes.length, users: data.users.length, kb: Math.max(1, Math.round(bytes.length / 1024)) }),
      parse_mode: 'HTML',
    }, 'export.file');
  } catch (err) {
    await send(ctx, 'export.fail', t(ctx.lang, 'export.fail', { err: esc(describeError(err)) }));
  }
}
