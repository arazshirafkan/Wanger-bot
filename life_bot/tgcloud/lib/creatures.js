// The creatures' rows, and keeping each message equal to its row. Life and death follow from the clock alone:
// a creature whose dies_at has passed is dead even while its message still shows it alive.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { call, describeError, isApiError, retryAfter } from './core/tg.js';
import { kvGet, kvSet, nowSec } from './core/store.js';
import { childQuery, secret } from './birth.js';
import { render } from './body.js';
import { PROBES } from './rules.js';

const n = (v) => Number(v || 0);
const PAUSE_KEY = 'life:pause'; // Telegram answered 429: no edits before this time

function shape(r) {
  if (!r) return null;
  return {
    id: n(r.id), imid: r.imid, parentId: n(r.parent_id), gen: n(r.gen), kind: n(r.kind), via: r.via, lang: r.lang,
    bornAt: n(r.born_at), diesAt: n(r.dies_at), capAt: n(r.cap_at), touches: n(r.touches), kids: n(r.kids),
    probed: n(r.probed), drawn: r.drawn, nextAt: r.next_at === null ? null : n(r.next_at), fails: n(r.fails), gone: n(r.gone) === 1,
  };
}

const KIDS = sql`(SELECT count(*) FROM life_creatures k WHERE k.parent_id = c.id) AS kids`;
export const byId = async (id) => shape(await db.get(sql`SELECT c.*, ${KIDS} FROM life_creatures c WHERE c.id = ${id}`));
export const byImid = async (imid) => shape(await db.get(sql`SELECT c.*, ${KIDS} FROM life_creatures c WHERE c.imid = ${imid}`));

export async function childrenOf(parentId) {
  return n((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE parent_id = ${parentId}`)).c);
}

export async function link(creatureId, userId, role) {
  const r = await db.run(sql`INSERT OR IGNORE INTO life_links (creature_id, user_id, role) VALUES (${creatureId}, ${userId}, ${role})`);
  return r.rowsAffected > 0;
}

/**
 * One touch: 'ok', 'again' (this person already did) or 'dead'. The first statement decides, atomically; the
 * second derives the life from the number of touches, so two at the same moment can't lose one.
 */
export async function touch(id, userId, now) {
  const r = await db.run(sql`
    INSERT OR IGNORE INTO life_links (creature_id, user_id, role)
    SELECT c.id, ${userId}, 't' FROM life_creatures c WHERE c.id = ${id} AND c.dies_at > ${now}`);
  if (!r.rowsAffected) {
    const alive = await db.get(sql`SELECT 1 AS yes FROM life_creatures WHERE id = ${id} AND dies_at > ${now}`);
    return alive ? 'again' : 'dead';
  }
  await db.run(sql`
    UPDATE life_creatures SET next_at = ${now},
      touches = (SELECT count(*) FROM life_links l WHERE l.creature_id = life_creatures.id AND l.role = 't'),
      dies_at = MIN(cap_at, base_at + touch_sec * (SELECT count(*) FROM life_links l WHERE l.creature_id = life_creatures.id AND l.role = 't'))
    WHERE id = ${id}`);
  return 'ok';
}

// ---------- editing messages ----------

const GONE = /message to edit not found|message_id_invalid|message not found|message was deleted|chat not found|peer_id_invalid|channel_(private|invalid)/i;

/** Edits an inline message: { ok } or { retry: seconds } (429, network, Telegram's own trouble) or { gone } or { refused }. */
export async function edit(ctx, imid, text, kb, view) {
  try {
    await call(ctx, 'editMessageText', {
      inline_message_id: imid, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: kb },
    }, view);
    return { ok: true };
  } catch (err) {
    const why = describeError(err).slice(0, 120);
    if (/message is not modified/i.test(why)) return { ok: true };
    const wait = retryAfter(err);
    if (wait) {
      await kvSet(PAUSE_KEY, nowSec() + wait + 1);
      return { retry: wait + 1, limited: true, why };
    }
    if (!isApiError(err) || err.code >= 500) return { retry: 60, why };
    if (GONE.test(why)) return { gone: true, why };
    return { refused: true, why };
  }
}

export const pausedUntil = async () => n(await kvGet(PAUSE_KEY));

/**
 * Makes the message show what the row says, editing only if it would look different. `force` skips that check
 * (a birth, a probe). Returns edit()'s answer, or { same } / { missing } / { paused }.
 */
export async function redraw(ctx, id, { force = false, view = 'creature' } = {}) {
  const now = nowSec();
  const cr = await byId(id);
  if (!cr) return { missing: true };
  const key = await secret();
  const look = render(cr, now, childQuery(key, cr.id));
  if (look.text === cr.drawn && !force) {
    await db.run(sql`UPDATE life_creatures SET next_at = ${look.nextAt} WHERE id = ${id}`);
    return { same: true };
  }
  const pause = await pausedUntil();
  if (pause > now) {
    await db.run(sql`UPDATE life_creatures SET next_at = ${pause} WHERE id = ${id}`);
    return { paused: true, retry: pause - now };
  }
  const r = await edit(ctx, cr.imid, look.text, look.kb, view);
  if (r.ok) {
    // If the row changed while we were editing (another touch), look again right away instead of at nextAt.
    await db.run(sql`
      UPDATE life_creatures SET drawn = ${look.text}, fails = 0, gone = 0,
        next_at = CASE WHEN touches = ${cr.touches} AND probed = ${cr.probed} THEN ${look.nextAt} ELSE ${now} END
      WHERE id = ${id}`);
  } else if (r.gone) {
    await db.run(sql`UPDATE life_creatures SET gone = 1, next_at = NULL WHERE id = ${id}`);
    await db.run(sql`UPDATE life_probes SET done_at = ${now}, ok = 0, err = 'skipped' WHERE creature_id = ${id} AND done_at IS NULL AND due_at > ${now}`);
  } else if (r.retry) {
    await db.run(sql`UPDATE life_creatures SET next_at = ${now + r.retry} WHERE id = ${id}`);
  } else {
    // Refused for another reason: three tries, further and further apart, then leave it alone.
    await db.run(sql`UPDATE life_creatures SET fails = fails + 1, next_at = ${cr.fails >= 2 ? null : now + 300 * 6 ** cr.fails} WHERE id = ${id}`);
  }
  return r;
}

// ---------- what is due ----------

export async function planProbes(id, bornAt) {
  for (let i = 0; i < PROBES.length; i += 1) {
    await db.run(sql`INSERT OR IGNORE INTO life_probes (creature_id, step, due_at) VALUES (${id}, ${i}, ${bornAt + PROBES[i].after})`);
  }
}

async function runProbe(ctx, p, now) {
  const id = n(p.creature_id);
  const step = n(p.step);
  await db.run(sql`UPDATE life_creatures SET probed = probed | ${1 << step} WHERE id = ${id}`);
  const r = await redraw(ctx, id, { force: true, view: `probe_${PROBES[step].label}` });
  if (r.retry) {
    await db.run(sql`UPDATE life_probes SET due_at = ${now + r.retry} WHERE id = ${p.id}`);
    return;
  }
  await db.run(sql`UPDATE life_probes SET done_at = ${now}, ok = ${r.ok ? 1 : 0}, err = ${r.why || null} WHERE id = ${p.id}`);
}

/** Does up to `limit` due edits, oldest first. Each is leased for a minute, so two runs don't do the same one. */
export async function processDue(ctx, limit) {
  const now = nowSec();
  let done = 0;
  for (; done < limit; done += 1) {
    if ((await pausedUntil()) > now) break;
    const p = await db.get(sql`SELECT * FROM life_probes WHERE done_at IS NULL AND due_at <= ${now} ORDER BY due_at LIMIT 1`);
    if (p) {
      const lease = await db.run(sql`UPDATE life_probes SET due_at = ${now + 60} WHERE id = ${p.id} AND due_at = ${p.due_at} AND done_at IS NULL`);
      if (lease.rowsAffected) await runProbe(ctx, p, now);
      continue;
    }
    const c = await db.get(sql`SELECT id, next_at FROM life_creatures WHERE next_at IS NOT NULL AND next_at <= ${now} ORDER BY next_at LIMIT 1`);
    if (!c) break;
    const lease = await db.run(sql`UPDATE life_creatures SET next_at = ${now + 60} WHERE id = ${c.id} AND next_at = ${c.next_at}`);
    if (lease.rowsAffected) await redraw(ctx, n(c.id));
  }
  return done;
}

/** The earliest moment something has to be done, or null. */
export async function nextDue() {
  const a = await db.get(sql`SELECT next_at AS at FROM life_creatures WHERE next_at IS NOT NULL ORDER BY next_at LIMIT 1`);
  const b = await db.get(sql`SELECT due_at AS at FROM life_probes WHERE done_at IS NULL ORDER BY due_at LIMIT 1`);
  const times = [a, b].filter(Boolean).map((r) => n(r.at));
  return times.length ? Math.min(...times) : null;
}
