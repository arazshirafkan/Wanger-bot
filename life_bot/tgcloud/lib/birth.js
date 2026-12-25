// Offers and births. An inline result is an offer: nothing is written for it, because inline queries come with
// every keystroke. The offer travels in the result's id and in the message's first button as
//   b:<parent>:<slot>:<seq>:<tag>:<sig>
// parent 0 = no parent (slot 0 a first cell, 1-5 the owner's lab cells); otherwise slot = which of the children
// offered together. seq = this sender's how-many-eth child of this parent; tag = the sender, as a keyed hash that
// nobody else can read; sig = our signature. The child's genes follow from these and the parent's, so what was
// shown is what is born. The birth is recorded by whichever comes first: chosen_inline_result, or, if that never
// arrives, the first press of the button. inline_message_id is unique, so both together make one creature.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { distance, FIRST, litter, lookKey, traits } from './genome.js';
import { DAY, EGG_SEC, LAB, LITTER, PER_DAY, PER_PARENT } from './rules.js';
import { mac } from './sign.js';

const n = (v) => Number(v || 0);
export const tagOf = (secret, userId, parent) => mac(secret, `u|${Number(userId)}|${parent}`);
const sigOf = (secret, o, tag) => mac(secret, `b|${o.parent}|${o.slot}|${o.seq}|${tag}`);

export function makeOffer(secret, userId, o) {
  const tag = tagOf(secret, userId, o.parent);
  return `b:${o.parent.toString(36)}:${o.slot}:${o.seq.toString(36)}:${tag}:${sigOf(secret, o, tag)}`;
}

/** The offer in a result id or button, or null if it isn't one of ours. */
export function readOffer(secret, data) {
  const m = /^b:([0-9a-z]{1,9}):(\d):([0-9a-z]{1,4}):([0-9a-f]{10}):([0-9a-f]{10})$/.exec(String(data || ''));
  if (!m || !secret) return null;
  const o = { parent: parseInt(m[1], 36), slot: Number(m[2]), seq: parseInt(m[3], 36), tag: m[4] };
  if (sigOf(secret, o, o.tag) !== m[5]) return null;
  o.lab = o.parent === 0 ? o.slot : 0;
  o.key = `${o.tag}:${o.seq}:${o.slot}`;
  return o;
}

export const isSender = (secret, o, userId) => tagOf(secret, userId, o.parent) === o.tag;

/** The children this person is offered from this parent (parent null: their first cell). Always the same ones. */
export function offspring(planet, parent, tag, seq) {
  const id = parent ? parent.id : 0;
  const from = parent ? parent.genome : FIRST;
  return litter(from, mac(planet.secret, `g|${id}|${tag}|${seq}`, 32), { size: parent ? LITTER : 1, banned: planet.banned });
}

/** How many of this parent's children this person has already sent. */
export async function sentFrom(parentId, tag) {
  return n((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE parent_id = ${parentId} AND bkey >= ${`${tag}:`} AND bkey < ${`${tag};`}`)).c);
}

/** True if this person's first cell exists: it hatched, or is still an egg. */
export async function hasCell(userId, tag) {
  const r = await db.get(sql`
    SELECT (SELECT cell FROM life_people WHERE user_id = ${userId}) AS cell,
      EXISTS (SELECT 1 FROM life_creatures WHERE parent_id = 0 AND lab = 0 AND bkey >= ${`${tag}:`} AND bkey < ${`${tag};`}
        AND (hatched_at IS NOT NULL OR dies_at > ${Math.floor(Date.now() / 1000)})) AS alive`);
  return n(r.cell) === 1 || n(r.alive) === 1;
}

// ---------- the daily limit ----------

const dayKey = (userId, now) => `${Math.floor(now / DAY)}:${Number(userId)}`;

export async function bornToday(userId, now) {
  const r = await db.get(sql`SELECT n FROM life_days WHERE key = ${dayKey(userId, now)}`);
  return n(r && r.n);
}

/** Takes one of today's births; false when there are none left. */
export async function takeDay(userId, now) {
  const r = await db.run(sql`
    INSERT INTO life_days (key, n) VALUES (${dayKey(userId, now)}, 1)
    ON CONFLICT(key) DO UPDATE SET n = n + 1 WHERE n < ${PER_DAY}`);
  return r.rowsAffected > 0;
}

export async function giveDayBack(userId, now) {
  await db.run(sql`UPDATE life_days SET n = n - 1 WHERE key = ${dayKey(userId, now)} AND n > 0`);
}

// ---------- birth ----------

/**
 * Records the birth of the message `imid`, in one statement that checks everything again: the parent has hatched,
 * is alive now and may have another child, and this person hasn't sent too many. Through the button, an offer that
 * already became another message is refused: that press came from a forwarded copy. `parent` is the parent's row.
 * False if nothing was born (also when this message already lives).
 */
export async function bear(planet, o, parent, { imid, via, lang, now }) {
  if (o.parent && !parent) return false;
  const child = offspring(planet, parent, o.tag, o.seq)[o.parent ? o.slot : 0];
  if (!child || planet.banned.includes(lookKey(child.genome))) return false;
  const lab = o.lab || (parent && parent.lab ? 9 : 0);
  const life = LAB[lab];
  const from = `${o.tag}:`;
  const to = `${o.tag};`;
  const unused = via === 'button' ? sql`AND NOT EXISTS (SELECT 1 FROM life_creatures x WHERE x.parent_id = ${o.parent} AND x.bkey = ${o.key})` : sql``;
  const base = now + (life ? life.base : EGG_SEC);
  const cap = now + (life ? life.cap : EGG_SEC);
  const leap = child.big && !lab ? Math.max(1, Math.round(100 * distance(child.genome, parent ? parent.genome : FIRST))) : 0;
  const columns = sql`(imid, parent_id, gen, genome, lab, species_id, branch_id, bkey, lang, born_at, hatched_at, base_at, cap_at, dies_at, leap, deepest, next_at)`;
  const row = (gen, species, branch) => sql`${imid}, ${o.parent}, ${gen}, ${child.genome}, ${lab}, ${species}, ${branch}, ${o.key}, ${lang}, ${now}, ${life ? now : null}, ${base}, ${cap}, ${base}, ${leap}, ${gen}, ${now}`;
  if (!o.parent) {
    const once = lab ? sql`1 = 1` : sql`NOT EXISTS (
      SELECT 1 FROM life_creatures k WHERE k.parent_id = 0 AND k.lab = 0 AND k.bkey >= ${from} AND k.bkey < ${to}
        AND (k.hatched_at IS NOT NULL OR k.dies_at > ${now}))`;
    const r = await db.run(sql`INSERT OR IGNORE INTO life_creatures ${columns} SELECT ${row(1, 1, 0)} WHERE ${once} ${unused}`);
    return r.rowsAffected > 0;
  }
  const r = await db.run(sql`
    INSERT OR IGNORE INTO life_creatures ${columns}
    SELECT ${row(sql`p.gen + 1`, sql`p.species_id`, sql`p.branch_id`)} FROM life_creatures p
    WHERE p.id = ${o.parent} AND p.hatched_at IS NOT NULL AND p.dies_at > ${now}
      AND (SELECT count(*) FROM life_creatures k WHERE k.parent_id = p.id AND (k.hatched_at IS NOT NULL OR k.dies_at > ${now})) < ${traits(parent.genome).brood}
      AND (SELECT count(*) FROM life_creatures k WHERE k.parent_id = p.id AND k.bkey >= ${from} AND k.bkey < ${to}) < ${PER_PARENT} ${unused}`);
  if (!r.rowsAffected) return false;
  await db.run(sql`UPDATE life_creatures SET next_at = ${now} WHERE id = ${o.parent} AND gone = 0`); // its button may have to go
  return true;
}
