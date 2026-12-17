/*
 * Phase 8: what happens once when a meme becomes public for the first time (memes.pub_at, set
 * compare-and-set): its uploader gets XP.public, and people following one of its words are told
 * (lib/alerts.js). Called from lib/backup.js backupMeme / memePublished — the two places every
 * publication goes through — so it never runs twice for a meme.
 */
import { XP } from './config.js';
import { notifyFollowers } from './alerts.js';
import { giveXp } from './levels.js';
import * as store from './store.js';

export async function onPublic(ctx, id, nowSec) {
  try {
    const m = await store.markPublic(id, nowSec);
    if (!m) return false;
    await giveXp(ctx, m.uploader_id, XP.public);
    await notifyFollowers(ctx, { id, uploader_id: m.uploader_id, keywords: m.keywords }, nowSec);
    return true;
  } catch (err) {
    console.warn(`after publishing meme ${id}: ${String((err && err.message) || err)}`);
    return false;
  }
}
