// The platform has no scheduler: due work runs on the side of every update, and of the outside clock's tick
// (endpoints/tick.js). Nothing moves on a standby copy, while the owner paused the travelers, or while the
// mother bot has the bot closed.
import * as mother from './core/mother.js';
import { kvClaim, kvGet, kvSet, userLang } from './core/store.js';
import { send } from './core/tg.js';
import { pickLang } from './core/i18n.js';
import { db, newCtx, nowSec, sql, t } from './base.js';
import { CLOCK_STEPS, DAY, HOUR, MIN, OWNERS, REVIEW_NOTE_SEC } from './config.js';
import * as ai from './ai.js';
import { wipeNext } from './groups.js';
import { reviewCounts, sendCard } from './items.js';
import { plan } from './queue.js';
import { role } from './role.js';
import { tick as storyTick } from './story.js';
import { nextDue, seed } from './travelers.js';
import { safeStep } from './visit.js';

export const isPaused = async () => (await kvGet('tv_paused')) === '1';

async function reviewNote(c) {
  const { pending, frozen } = await reviewCounts();
  if (!pending && !frozen) return;
  if (!(await kvClaim(frozen ? 'tv_note_frozen' : 'tv_note', frozen ? HOUR : REVIEW_NOTE_SEC))) return;
  const u = await userLang(OWNERS[0]);
  const lang = pickLang(u.lang, u.tgLang);
  await send(c, 'desk_note', t(lang, 'desk_note', { n: pending, r: frozen }), [[{ text: t(lang, 'btn_review'), callback_data: 'd:next' }]], OWNERS[0]);
}

/** Runs what is due. Returns the number of travelers' steps, or a reason it did nothing. */
export async function clock(c = newCtx(), { steps = CLOCK_STEPS } = {}) {
  try {
    if (!(await role(c)).ready) return 'standby';
    if ((await isPaused())) return 'paused';
    if (!(await mother.peek(0)).ok) return 'closed';
    if (!(await kvGet('tv_seed'))) {
      await seed();
      await kvSet('tv_seed', '1');
    }
    if (await kvClaim('tv_plan_at', 5 * MIN)) {
      await db.run(sql`UPDATE tv_travelers SET due_at = ${nowSec()} WHERE state = 'road' AND due_at = 0
        AND EXISTS (SELECT 1 FROM tv_groups g WHERE g.lang = tv_travelers.lang AND g.active = 1 AND g.lamp = 'called')`);
      for (const r of await db.all(sql`SELECT DISTINCT lang FROM tv_groups WHERE active = 1 AND lamp = 'on' LIMIT 13`)) await plan(c, r.lang);
    }
    let done = 0;
    while (done < steps) {
      const T = await nextDue();
      if (!T) break;
      await safeStep(c, T);
      done += 1;
    }
    for (let i = 0; i < steps && (await sendCard(c)); i += 1);
    await wipeNext(c);
    await storyTick();
    await reviewNote(c);
    await ai.prepare();
    if (await kvClaim('tv_clean_at', DAY)) {
      const old = nowSec() - 7 * DAY;
      await db.run(sql`DELETE FROM tv_votes WHERE at < ${old} AND k NOT LIKE 'rp:%' AND k NOT LIKE 's:%'`);
      await db.run(sql`DELETE FROM tv_msgs WHERE at < ${old}`);
      await db.run(sql`DELETE FROM tv_answers WHERE id NOT IN (SELECT id FROM tv_answers ORDER BY id DESC LIMIT 20000)`);
    }
    return done;
  } catch (err) {
    console.error('clock failed:', err);
    await mother.reportError('clock', err);
    return 'error';
  }
}
