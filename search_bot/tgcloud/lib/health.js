// The background round (tasks/health.js): every 15 minutes, a chain of tasks that the next update restarts if it
// broke. The main copy looks at a few entries again, hides what isn't the same chat any more, deletes old rows,
// indexes what a cut-off run left, sends the changes to the copies and a weekly backup to the owner.
import { db, tasks } from 'sdk';
import { sql } from 'sdk/db';
import { HEALTH_BATCH, HEALTH_EVERY_SEC, OWNERS, RECHECK_SEC } from './config.js';
import { day, nowSec, period, rowsToEntries, update } from './entries.js';
import { lookUp } from './lookup.js';
import { tellOwner } from './notices.js';
import { indexMissing, sendBackup } from './review.js';
import { entryVerdict } from './safety.js';
import * as sync from './sync.js';
import * as store from './core/store.js';

/** After an update: starts the chain when it hasn't run for two rounds. */
export async function wake() {
  const last = Number(await store.kvGet('health_at')) || 0;
  if (nowSec() - last > 2 * HEALTH_EVERY_SEC && (await store.kvClaim('health_wake', HEALTH_EVERY_SEC))) await tasks.enqueue('health', {});
}

export async function round() {
  if (!(await store.kvClaim('health_run', HEALTH_EVERY_SEC - 60))) return { skipped: true }; // another chain runs
  await store.kvSet('health_at', String(nowSec()));
  await tasks.enqueue('health', {}, { delay: HEALTH_EVERY_SEC }); // first, so a failure below doesn't end the chain
  const c = { userId: 0, chatId: 0, trace: [] };
  const out = { main: await sync.isMain(c) };
  await prune();
  out.indexed = await indexMissing();
  if (out.main) {
    out.checked = await recheck(c);
    if (await store.kvClaim('backup_auto', 7 * 86400)) await weeklyBackup();
  } else if (await store.kvClaim('sync_reflag', 86400)) {
    // A flag that got lost: the main copy hears once a day about what is still hidden here.
    for (const e of await db.all(sql`SELECT id, note FROM entries WHERE status = 'hidden' ORDER BY id LIMIT 10`)) await sync.flag(c, Number(e.id), e.note);
  }
  await sync.keepUp(c);
  return out;
}

async function weeklyBackup() {
  let after = 0;
  for (let part = 1; part <= 5; part += 1) {
    const r = await sendBackup(OWNERS[0], after, part);
    if (!r.last) return;
    after = r.last;
  }
}

/** Looks at the entries that were checked longest ago. A 429 ends the round until Telegram allows more. */
export async function recheck(c) {
  if (Number(await store.kvGet('health_pause')) > nowSec()) return 0;
  const due = rowsToEntries(await db.all(sql`SELECT * FROM entries WHERE status = 'live' AND checked_at < ${nowSec() - RECHECK_SEC} AND checked_at > 0 ORDER BY checked_at LIMIT ${HEALTH_BATCH}`));
  let done = 0;
  for (const e of due) {
    const now = await lookUp(c, e.username ? { username: e.username, chatId: null } : { chatId: e.chatId });
    if (now.error === 'busy') {
      await store.kvSet('health_pause', String(nowSec() + Math.max(60, now.wait || 0)));
      break;
    }
    done += 1;
    if (!now.error && !now.guess && e.chatId && now.chatId !== e.chatId) {
      await update(e.id, { status: 'hidden', note: 'taken' }); // someone else has the username now
      await tellOwner(c);
    } else if (now.error || now.guess) {
      // Tomorrow again; two failures in a row and it is gone from the results.
      const fails = e.fails + 1;
      if (fails >= 2) await update(e.id, { status: 'dead', note: 'gone', fails });
      else await update(e.id, { fails, checkedAt: nowSec() - RECHECK_SEC + 86400 }, { quiet: true });
    } else {
      const v = entryVerdict({ ...e, title: now.title, description: now.description });
      const patch = { title: now.title, username: now.username || e.username, members: now.members === null ? e.members : now.members, checkedAt: nowSec(), fails: 0, flags: v.flags.join(',') || null };
      if (v.refuse) {
        await update(e.id, { ...patch, status: 'hidden', note: 'words' });
        await tellOwner(c);
      } else await update(e.id, patch);
    }
  }
  return done;
}

/** Old rows, a bounded number per round. */
async function prune() {
  const old = [
    ['quotas', sql`day < ${day() - 7}`], ['entry_days', sql`day < ${day() - 90}`], ['claims', sql`expires_at < ${nowSec() - 3600}`], ['alerts', sql`at < ${nowSec() - 180 * 86400}`],
  ];
  for (const [table, cond] of old) await db.run(sql`DELETE FROM ${sql.raw(table)} WHERE rowid IN (SELECT rowid FROM ${sql.raw(table)} WHERE ${cond} LIMIT 2000)`);
  // Searches of earlier periods. Keys sort as texts, so both sides of this period are looked at.
  const [from, to] = [`${period()}|`, `${period()}}`];
  await db.run(sql`DELETE FROM search_seen WHERE (q, who) IN (SELECT q, who FROM search_seen WHERE q < ${from} OR q >= ${to} LIMIT 3000)`);
  await db.run(sql`DELETE FROM search_pop WHERE q IN (SELECT q FROM search_pop WHERE q < ${from} OR q >= ${to} LIMIT 3000)`);
}
