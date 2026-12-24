/*
 * Work done on the side of ordinary updates, because the platform has no scheduler or timers:
 * - a running broadcast advances by a small chunk (BC_CHUNK messages, BC_CHUNK_BUDGET_MS) — a full batch
 *   (BC_BATCH) in a run of its own — and wakes the bot again while work is left (core/tg.js wakeSoon), so
 *   it finishes by itself; its
 *   progress card is refreshed at most every BC_PROGRESS_EVERY_SEC (always when it finishes);
 *   a queued broadcast starts when nothing else is running;
 * - housekeeping at most once per GC_INTERVAL_SEC: old update ids, expired pending inputs, a few
 *   stale member counts, admin actions older than BETRAY_KEEP_SEC (anti-betrayal only counts recent ones),
 *   lock hits older than LOCK_HITS_KEEP_SEC, old security memory (flood rows, media/ad fingerprints, risk alerts);
 * - at most once a minute: expired captchas and finished lockdowns of every chat (ui/security.js),
 *   self-destructing messages, the night lock and scheduled cleanup (ui/advanced.js), scheduled
 *   channel posts and a step of copying a channel's older posts to its backup chat (ui/channel.js),
 *   contests whose time is up and polls past their end (ui/social.js); 💝 Telegram gifts to the owner due again (refunded
 *   when Telegram keeps refusing), a reached goal's delivery, a canceled goal's refunds, a delivered goal's givers (ui/owner.js);
 * - after every update: Aegis's own group messages are noted for cleanup / self-destructing notices;
 * - once a week, the automatic global backup to the owner's private chat, a file per run (ui/admin.js autoBackup).
 * - last, when the owner linked a mother bot: the reports the update noted, once a day the counts, the results of its
 *   commands, and a «poll» when its commands are on and nothing else went out (engines/system.js mother).
 * The «once a minute» work happens on time in quiet hours too once the outside clock ticks (core/tg.js).
 * - Phase 10: every housekeeping run seals the audit rows written since the last seal (engines/system.js).
 * - every housekeeping run also sets up a chat Aegis is in but missed setting up, and re-reads the stalest admin lists
 *   (ui/group.js adminSweep), so «My chats» finds every chat for its owner and admins.
 * While the owner has shut Aegis down, broadcasts don't advance (housekeeping still runs). While the team
 * has paused timed work (system setting g_jobs), neither broadcasts nor the once-a-minute sweeps run.
 * Never throws: failures are recorded (lib/core/errors.js) and the update's own result stands.
 */
import { BC_BATCH, BC_BUDGET_MS, BC_CHUNK, BC_CHUNK_BUDGET_MS, BC_PROGRESS_EVERY_SEC, BETRAY_KEEP_SEC, GC_INTERVAL_SEC, LOCK_HITS_KEEP_SEC, UPDATE_KEEP_SEC } from './config.js';
import * as dedupe from './core/dedupe.js';
import * as errors from './core/errors.js';
import * as kv from './core/kv.js';
import * as state from './core/state.js';
import { wakeSoon } from './core/tg.js';
import { nowSec } from './core/util.js';
import { adminActions } from './engines/betrayal.js';
import { globals, mother, seals, usage } from './engines/system.js';
import * as backup from './engines/backup.js';
import * as bc from './engines/broadcast.js';
import * as channels from './engines/channels.js';
import * as chats from './engines/chats.js';
import * as funData from './engines/fun.js';
import * as groupdata from './engines/groupdata.js';
import * as guards from './engines/guards.js';
import * as locks from './engines/locks.js';
import * as msglog from './engines/msglog.js';
import * as posts from './engines/posts.js';
import { stats } from './engines/social.js';
import { afterBatch, closeAlbums, refreshPanel } from './ui/owner_bc.js';
import * as advanced from './ui/advanced.js';
import * as channel from './ui/channel.js';
import { autoBackup, motherTaken } from './ui/admin.js';
import * as fun from './ui/fun.js';
import * as group from './ui/group.js';
import * as moderation from './ui/moderation.js';
import { giftSweep } from './ui/owner.js';
import * as security from './ui/security.js';
import * as social from './ui/social.js';

async function broadcastChunk(ctx) {
  let cur = await bc.active();
  if (!cur) {
    const id = await bc.promoteNext();
    if (!id) return;
    cur = await bc.get(id);
  }
  if (cur.status !== 'running') return;
  /* a run of its own (Aegis woke itself, or the outside clock ticked) sends a full batch; an ordinary update a small chunk */
  const own = !!ctx.wake;
  const r = await bc.runBatch(ctx, Number(cur.id), { limit: own ? BC_BATCH : BC_CHUNK, budgetMs: own ? BC_BUDGET_MS : BC_CHUNK_BUDGET_MS });
  if (!r.ran) {
    /* too soon after the last batch (the gap between batches): wake again; a longer wait (Telegram's retry_after) is left to the next update or tick */
    if (r.reason === 'wait' && r.row && Number(r.row.next_at_ms) - Date.now() <= 3000) await wakeSoon(ctx, 'broadcast');
    return;
  }
  if (r.finished || r.sourceGone) await afterBatch(ctx, r);
  else if (nowSec() - Number(r.row.progress_at) >= BC_PROGRESS_EVERY_SEC) await refreshPanel(ctx, r.row);
  /* work left (and Telegram isn't asking to wait): the next batch runs in a moment, by itself */
  if (!r.limited && !r.sourceGone && (!r.finished || (await bc.active()))) await wakeSoon(ctx, 'broadcast');
}

async function housekeeping(ctx) {
  const now = nowSec();
  const s = await kv.all(ctx);
  if (now - Number(s.gc_at || 0) < GC_INTERVAL_SEC) return;
  if (!(await kv.claim('gc_at', now, GC_INTERVAL_SEC))) return;
  ctx.gc = {
    updates: await dedupe.sweep(now, UPDATE_KEEP_SEC),
    presses: await dedupe.sweepPresses(now),
    fails: await dedupe.sweepFails(),
    states: await state.sweep(now),
    staleCounts: await chats.refreshStaleCounts(ctx, 3, 1500),
    adminActions: await adminActions.sweep(now, BETRAY_KEEP_SEC),
    lockHits: await locks.sweepHits(now, LOCK_HITS_KEEP_SEC),
    security: await guards.sweep(now),
    msgLog: await msglog.sweep(now),
    anonCmds: await groupdata.sweep(now),
    joinRequests: await channels.sweep(now),
    posts: await posts.sweep(now),
    statsDays: await stats.sweep(now),
    fun: await funData.sweep(now),
    usage: await usage.sweep(now),
    seals: (await seals.sealNow(ctx)).length,
    motherCmds: await mother.sweep(now),
    admins: await group.adminSweep(ctx, now),
  };
}

/* In a run of its own, the next step of copying a channel's older posts (the minute's sweep may have run already); it wakes the bot again while posts are left. */
async function copyChain(ctx) {
  if (!ctx.wake || ctx.shutdown) return;
  for (const job of await backup.runnable(nowSec(), 1)) if ((await channel.backupStep(ctx, job)) === 'ok') await wakeSoon(ctx, 'backup');
}

/*
 * Everything due by the clock, at most once a minute: expired captchas and finished lockdowns, timed
 * punishments that are over, night locks, cleanups and self-destructing messages, scheduled posts,
 * contests, polls and weekly reports, games and birthdays, the outside-admin reminder. It runs on the
 * side of any update — the outside clock's tick (core/tg.js isTickPost) makes that every minute even when
 * nobody writes.
 */
async function securitySweep(ctx) {
  if (ctx.shutdown) return;
  if (!(await kv.claim('sec_sweep_at', nowSec(), 60))) return;
  await security.sweep(ctx, null);
  await moderation.endSweep(ctx);
  await advanced.sweep(ctx);
  await channel.sweep(ctx);
  await social.sweep(ctx);
  await fun.sweep(ctx);
  await giftSweep(ctx);
  await group.reminderSweep(ctx);
}

export async function afterUpdate(ctx) {
  /* Phase 10: the team can pause timed work (g_jobs '0'); housekeeping and the audit seals still run. */
  let jobsOn = true;
  try {
    jobsOn = globals.on(await kv.all(ctx), 'g_jobs');
  } catch (err) {
    jobsOn = true;
  }
  try {
    if (!ctx.shutdown && jobsOn) await broadcastChunk(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.broadcast' });
  }
  try {
    /* an album the owner is sending for a broadcast: its preview once every part is in */
    if (ctx.wake || ctx.albumPart) await closeAlbums(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.album' });
  }
  try {
    await advanced.afterUpdate(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.msglog' });
  }
  try {
    if (jobsOn) await securitySweep(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.security' });
  }
  try {
    if (jobsOn) await copyChain(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.copy' });
  }
  try {
    if (jobsOn && !ctx.shutdown) await autoBackup(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.autobackup' });
  }
  try {
    await housekeeping(ctx);
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.housekeeping' });
  }
  try {
    /* last: the reports this update noted for the mother bot, once a day its counts, and the commands its answers carry */
    await mother.flush(ctx, { daily: jobsOn, onTaken: motherTaken });
  } catch (err) {
    await errors.record(ctx, err, { source: 'jobs.mother', notify: false });
  }
}
