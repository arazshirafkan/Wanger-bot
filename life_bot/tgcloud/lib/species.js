// History: what a hatching does to the tree. Ancestors count their descendants; a branch that has strayed far
// enough from its species, with enough members opened by enough different people, becomes a species; a species
// without living members is extinct. All of it follows from the genes: nobody can make or save one.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { pickLang, t } from './core/i18n.js';
import { esc, num } from './core/text.js';
import { send } from './core/tg.js';
import { isReachable, userLang } from './core/store.js';
import { distance } from './genome.js';
import { latinName } from './latin.js';
import { KIN_DEPTH, NEWS_EVERY_SEC, NEWS_KIN, SPECIES_DISTANCE, SPECIES_MEMBERS, SPECIES_PEOPLE } from './rules.js';

const n = (v) => Number(v || 0);

export const speciesById = (id) => db.get(sql`SELECT * FROM life_species WHERE id = ${id}`);

/** The name people see: the discoverer's once the owner has let it through, else the scientific one. */
export const speciesName = (s) => (n(s.name_status) === 2 && s.name ? s.name : s.latin);

/** A rare event, to someone who asked for such news: at most one a week. */
export async function tell(ctx, userId, now, key, vars = {}) {
  if (!userId || !(await isReachable(userId))) return false;
  const claim = await db.run(sql`UPDATE life_people SET news_at = ${now} WHERE user_id = ${userId} AND news = 1 AND news_at <= ${now - NEWS_EVERY_SEC}`);
  if (!claim.rowsAffected) return false;
  const saved = await userLang(userId);
  const lang = pickLang(saved.lang, saved.tgLang);
  const shown = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === 'number' ? num(lang, v) : v]));
  await send(ctx, `news_${key}`, t(lang, key, shown), null, userId);
  return true;
}

/** Who sent this creature, or null. */
export async function senderOf(id) {
  const r = await db.get(sql`SELECT user_id FROM life_links WHERE creature_id = ${id} AND role = 's' LIMIT 1`);
  return r ? n(r.user_id) : null;
}

/** `cr` (its row before hatching) has just been opened by `userId`. */
export async function onHatch(ctx, cr, userId, now) {
  if (cr.lab) return;
  if (!cr.parentId) {
    const owner = await senderOf(cr.id);
    if (owner) await db.run(sql`INSERT INTO life_people (user_id, cell) VALUES (${owner}, 1) ON CONFLICT(user_id) DO UPDATE SET cell = 1`);
  } else {
    const up = await db.run(sql`
      WITH RECURSIVE up(id, parent, depth) AS (
        SELECT id, parent_id, 1 FROM life_creatures WHERE id = ${cr.parentId}
        UNION ALL SELECT c.id, c.parent_id, up.depth + 1 FROM life_creatures c JOIN up ON c.id = up.parent WHERE up.depth < ${KIN_DEPTH}
      )
      UPDATE life_creatures SET kin = kin + 1, deepest = MAX(deepest, ${cr.gen}) WHERE id IN (SELECT id FROM up) RETURNING id, kin`);
    for (const r of up.rows || []) if (n(r.kin) === NEWS_KIN) await tell(ctx, await senderOf(r.id), now, 'news_kin', { n: NEWS_KIN });
  }
  await settleSpecies(ctx, cr, userId, now);
}

async function settleSpecies(ctx, cr, userId, now) {
  const row = await db.get(sql`SELECT c.species_id, c.branch_id, s.proto FROM life_creatures c JOIN life_species s ON s.id = c.species_id WHERE c.id = ${cr.id}`);
  if (!row) return;
  let branch = n(row.branch_id);
  // Its branch may have become a species while it was still an egg.
  const made = branch ? await db.get(sql`SELECT id, proto FROM life_species WHERE root_id = ${branch}`) : null;
  const species = made ? n(made.id) : n(row.species_id);
  if (made) branch = 0;
  if (distance(cr.genome, made ? made.proto : row.proto) <= SPECIES_DISTANCE) branch = 0;
  else if (!branch) branch = cr.id;
  if (species !== n(row.species_id) || branch !== n(row.branch_id)) {
    await db.run(sql`UPDATE life_creatures SET species_id = ${species}, branch_id = ${branch} WHERE id = ${cr.id}`);
  }
  if (!branch) return;
  await db.run(sql`INSERT OR IGNORE INTO life_branch_people (branch_id, user_id) VALUES (${branch}, ${userId})`);
  const size = await db.get(sql`
    SELECT (SELECT count(*) FROM life_creatures WHERE branch_id = ${branch} AND branch_id > 0 AND hatched_at IS NOT NULL) AS members,
      (SELECT count(*) FROM life_branch_people WHERE branch_id = ${branch}) AS people`);
  if (n(size.members) < SPECIES_MEMBERS || n(size.people) < SPECIES_PEOPLE) return;
  const root = await db.get(sql`SELECT id, genome FROM life_creatures WHERE id = ${branch}`);
  if (!root) return;
  const finder = await senderOf(branch);
  const born = await db.run(sql`
    INSERT OR IGNORE INTO life_species (parent_id, root_id, proto, latin, finder_id, born_at, check_at)
    VALUES (${species}, ${branch}, ${root.genome}, ${latinName(root.genome, branch)}, ${finder}, ${now}, ${now + 3600})
    RETURNING id, latin`);
  if (!born.rows || !born.rows.length) return; // someone else's press was a moment faster
  await db.run(sql`UPDATE life_creatures SET species_id = ${born.rows[0].id}, branch_id = 0 WHERE branch_id = ${branch} AND branch_id > 0`);
  await db.run(sql`DELETE FROM life_branch_people WHERE branch_id = ${branch}`);
  await tell(ctx, finder, now, 'news_species', { name: born.rows[0].latin });
}

/** Records extinctions. Species 1 never goes extinct: new first cells keep coming. */
export async function sweepSpecies(ctx, now, limit = 5) {
  const rows = await db.all(sql`SELECT * FROM life_species WHERE extinct_at IS NULL AND check_at > 0 AND check_at <= ${now} ORDER BY check_at LIMIT ${limit}`);
  for (const s of rows) {
    const latest = n((await db.get(sql`SELECT MAX(dies_at) AS at FROM life_creatures WHERE species_id = ${s.id}`)).at);
    if (latest > now) {
      await db.run(sql`UPDATE life_species SET check_at = ${latest + 1} WHERE id = ${s.id}`);
      continue;
    }
    const last = await db.get(sql`SELECT id, dies_at FROM life_creatures WHERE species_id = ${s.id} AND hatched_at IS NOT NULL ORDER BY dies_at DESC LIMIT 1`);
    const end = last ? n(last.dies_at) : now;
    const r = await db.run(sql`UPDATE life_species SET extinct_at = ${end}, last_id = ${last ? last.id : null} WHERE id = ${s.id} AND extinct_at IS NULL`);
    if (r.rowsAffected) await tell(ctx, n(s.finder_id) || null, now, 'news_extinct', { name: esc(speciesName(s)) });
  }
}
