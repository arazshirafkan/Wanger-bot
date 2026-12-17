/*
 * Work done on the side of ordinary updates, because Telegram Serverless has no scheduler: the next
 * broadcast batch, the meme of the day, the owner's daily report (Phase 7), the battle, the end of
 * the weekly challenge, the Yalda post and the groups' meme of the day (Phase 8), and (once a day)
 * pruning old stats and bulk-upload bookkeeping. Run after messages,
 * button presses and sent memes (chosen_inline_result) — never after inline queries, which must
 * answer fast. Never throws.
 */
import { BULK_WAIT } from './config.js';
import { pruneBulk } from './adminstore.js';
import { sideStep } from './broadcast.js';
import { maybeDigest } from './digest.js';
import { maybeBattle } from './battle.js';
import { maybeFinish } from './challenge.js';
import { maybeYaldaPost } from './fal.js';
import { groupDaily } from './groups.js';
import { maybePostMotd } from './motd.js';
import { pruneStats } from './statsstore.js';
import { claimEvery } from './store.js';

export async function sideTasks(ctx, nowSec) {
  await sideStep(ctx, nowSec);
  try {
    if (await claimEvery('prune:stats', nowSec, 86400)) {
      await pruneStats(nowSec);
      await pruneBulk(nowSec - BULK_WAIT);
    }
  } catch (err) {
    console.warn(`pruning stats failed: ${String((err && err.message) || err)}`);
  }
  try {
    await maybePostMotd(ctx, nowSec);
  } catch (err) {
    console.warn(`meme of the day failed: ${String((err && err.message) || err)}`);
  }
  try {
    await maybeDigest(ctx, nowSec);
  } catch (err) {
    console.warn(`daily report failed: ${String((err && err.message) || err)}`);
  }
  /* Phase 8: the battle, the end of the weekly challenge, Yalda, the groups' meme of the day. */
  for (const [name, job] of [['battle', maybeBattle], ['challenge', maybeFinish], ['yalda', maybeYaldaPost], ['group daily', groupDaily]]) {
    try {
      await job(ctx, nowSec);
    } catch (err) {
      console.warn(`${name} failed: ${String((err && err.message) || err)}`);
    }
  }
}
