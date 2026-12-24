// The creatures' rows, and keeping each message equal to its row. Life and death follow from the clock alone:
// a creature whose dies_at has passed is dead even while its message still shows it alive.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { call, describeError, isApiError, retryAfter } from './core/tg.js';
import { kvGet, kvSet, nowSec } from './core/store.js';
import { render } from './body.js';
import { sleep, traits } from './genome.js';
import { planet } from './planet.js';
import { DAY, HOUR, PACK_AFTER_SEC, PACK_BATCH, PARALLEL, PROBES, SLEEP_TOUCH } from './rules.js';
import { sweepSpecies } from './species.js';

const n = (v) => Number(v || 0);
const PAUSE_KEY = 'life:pause'; // Telegram answered 429: no edits before this time

export function shape(r) {
  if (!r) return null;
  const hatchedAt = r.hatched_at === null || r.hatched_at === undefined ? null : n(r.hatched_at);
  const dead = hatchedAt !== null && n(r.dies_at) <= nowSec();
  return {
    id: n(r.id), imid: r.imid, parentId: n(r.parent_id), gen: n(r.gen), genome: r.genome, lab: n(r.lab), speciesId: n(r.species_id),
    branchId: n(r.branch_id), bkey: r.bkey, lang: r.lang, bornAt: n(r.born_at), hatchedAt, diesAt: n(r.dies_at), capAt: n(r.cap_at),
    leap: n(r.leap), kin: n(r.kin), deepest: n(r.deepest), brood: traits(r.genome).brood,
    kids: dead ? n(r.hatched_kids) : n(r.kids), // the living count their eggs too (they fill the brood)
    probed: n(r.probed), drawn: r.drawn, nextAt: r.next_at === null ? null : n(r.next_at), fails: n(r.fails), gone: n(r.gone) === 1, packed: n(r.packed) === 1,
  };
}

const ROW = () => sql`c.*,
  (SELECT count(*) FROM life_creatures k WHERE k.parent_id = c.id AND k.hatched_at IS NOT NULL) AS hatched_kids,
  (SELECT count(*) FROM life_creatures k WHERE k.parent_id = c.id AND (k.hatched_at IS NOT NULL OR k.dies_at > ${nowSec()})) AS kids`;
export const byId = async (id) => shape(await db.get(sql`SELECT ${ROW()} FROM life_creatures c WHERE c.id = ${id}`));
export const byImid = async (imid) => shape(await db.get(sql`SELECT ${ROW()} FROM life_creatures c WHERE c.imid = ${imid}`));

/** True the first time: now this creature's sender is known. */
export async function linkSender(creatureId, userId) {
  const r = await db.run(sql`INSERT OR IGNORE INTO life_links (creature_id, user_id, role) VALUES (${creatureId}, ${userId}, 's')`);
  return r.rowsAffected > 0;
}

/**
 * One touch by one person: { result: 'hatched' | 'ok' | 'again' | 'dead', asleep }. The first statement decides
 * who counts, atomically; the life is then derived from the sum of all touches, so two at the same moment can't
 * lose one. Opening an egg is the opener's touch.
 */
export async function touch(cr, userId, now) {
  const tr = traits(cr.genome);
  const egg = cr.hatchedAt === null;
  const asleep = !egg && !cr.lab && sleep(cr.genome, now).asleep;
  const gain = cr.lab === 4 ? 60 : cr.lab ? 12 * HOUR : Math.round(tr.touch * (asleep ? SLEEP_TOUCH : 1));
  const r = await db.run(sql`
    INSERT OR IGNORE INTO life_links (creature_id, user_id, role, gain)
    SELECT c.id, ${userId}, 't', ${gain} FROM life_creatures c WHERE c.id = ${cr.id} AND c.dies_at > ${now}`);
  if (!r.rowsAffected && !egg) {
    const alive = await db.get(sql`SELECT 1 AS yes FROM life_creatures WHERE id = ${cr.id} AND dies_at > ${now}`);
    return { result: alive ? 'again' : 'dead', asleep };
  }
  let hatched = false;
  if (egg) {
    const h = await db.run(sql`
      UPDATE life_creatures SET hatched_at = ${now}, base_at = ${now + tr.base}, cap_at = ${now + tr.cap}, dies_at = ${now + tr.base}, next_at = ${now}
      WHERE id = ${cr.id} AND hatched_at IS NULL AND dies_at > ${now}`);
    hatched = h.rowsAffected > 0;
    if (!hatched && !r.rowsAffected) return { result: cr.diesAt > now ? 'again' : 'dead', asleep };
  }
  await db.run(sql`
    UPDATE life_creatures SET next_at = ${now},
      dies_at = MIN(cap_at, base_at + (SELECT COALESCE(SUM(gain), 0) FROM life_links l WHERE l.creature_id = life_creatures.id AND l.role = 't'))
    WHERE id = ${cr.id} AND hatched_at IS NOT NULL`);
  return { result: hatched ? 'hatched' : 'ok', asleep };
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

/** A short digest of what a message shows (two FNV-1a hashes). */
export function digest(look) {
  const s = `${look.text}|${JSON.stringify(look.kb)}`;
  let a = 2166136261;
  let b = 709607;
  for (let i = 0; i < s.length; i += 1) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b ^ s.charCodeAt(i), 435);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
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
  const p = await planet();
  const look = render(cr, now, { query: p.ref(cr.id), me: p.me, thrifty: p.thrifty });
  const sign = digest(look);
  if ((sign === cr.drawn && !force) || cr.packed) {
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
      UPDATE life_creatures SET drawn = ${sign}, fails = 0, gone = 0,
        next_at = CASE WHEN dies_at = ${cr.diesAt} AND probed = ${cr.probed} THEN ${look.nextAt} ELSE ${now} END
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

/** Does up to `limit` due edits, a few at a time. Each is leased for a minute, so two runs don't do the same one. */
export async function processDue(ctx, limit) {
  const now = nowSec();
  let done = 0;
  while (done < limit && (await pausedUntil()) <= now) {
    const few = Math.min(PARALLEL, limit - done);
    const probes = await db.all(sql`SELECT * FROM life_probes WHERE done_at IS NULL AND due_at <= ${now} ORDER BY due_at LIMIT ${few}`);
    const rows = await db.all(sql`SELECT id, next_at FROM life_creatures WHERE next_at IS NOT NULL AND next_at <= ${now} ORDER BY next_at LIMIT ${few - probes.length}`);
    if (!probes.length && !rows.length) break;
    await Promise.all([
      ...probes.map(async (p) => {
        const lease = await db.run(sql`UPDATE life_probes SET due_at = ${now + 60} WHERE id = ${p.id} AND due_at = ${p.due_at} AND done_at IS NULL`);
        if (lease.rowsAffected) await runProbe(ctx, p, now);
      }),
      ...rows.map(async (c) => {
        const lease = await db.run(sql`UPDATE life_creatures SET next_at = ${now + 60} WHERE id = ${c.id} AND next_at = ${c.next_at}`);
        if (lease.rowsAffected) await redraw(ctx, n(c.id));
      }),
    ]);
    done += probes.length + rows.length;
  }
  return done;
}

/**
 * Packs the long dead. An egg nobody opened leaves no trace; a creature keeps its genes, its times and its place
 * in the tree, and loses what only a living message needs. Its fossil's button still works (it carries the id).
 */
export async function pack(now, limit = PACK_BATCH) {
  const rows = await db.all(sql`
    SELECT id, hatched_at FROM life_creatures WHERE packed = 0 AND dies_at < ${now - PACK_AFTER_SEC} AND next_at IS NULL ORDER BY dies_at LIMIT ${limit}`);
  for (const r of rows) {
    await db.run(sql`DELETE FROM life_links WHERE creature_id = ${r.id} AND (role = 't' OR ${r.hatched_at === null ? 1 : 0} = 1)`);
    if (r.hatched_at === null) await db.run(sql`DELETE FROM life_creatures WHERE id = ${r.id}`);
    else await db.run(sql`UPDATE life_creatures SET packed = 1, imid = ${`~${r.id}`}, bkey = '', drawn = NULL WHERE id = ${r.id}`);
  }
  await db.run(sql`DELETE FROM life_days WHERE key < ${`${Math.floor(now / DAY) - 1}:`}`);
  return rows.length;
}

/** What a background run does: edits first, then species, then packing. */
export async function runDue(ctx, limit) {
  const done = await processDue(ctx, limit);
  await sweepSpecies(ctx, nowSec());
  await pack(nowSec());
  return done;
}

/** The earliest moment something has to be done, or null. */
export async function nextDue() {
  const rows = await Promise.all([
    db.get(sql`SELECT next_at AS at FROM life_creatures WHERE next_at IS NOT NULL ORDER BY next_at LIMIT 1`),
    db.get(sql`SELECT due_at AS at FROM life_probes WHERE done_at IS NULL ORDER BY due_at LIMIT 1`),
    db.get(sql`SELECT check_at AS at FROM life_species WHERE extinct_at IS NULL AND check_at > 0 ORDER BY check_at LIMIT 1`),
    db.get(sql`SELECT dies_at + ${PACK_AFTER_SEC + 1} AS at FROM life_creatures WHERE packed = 0 AND next_at IS NULL ORDER BY dies_at LIMIT 1`),
  ]);
  const times = rows.filter(Boolean).map((r) => n(r.at));
  return times.length ? Math.min(...times) : null;
}
