// Offers and births. An inline result is an offer: nothing is written for it, because inline queries come with
// every keystroke. The offer travels in the result's id and in the message's first button as
//   b:<parent>:<kind>:<seq>:<tag>:<sig>
// parent 0 = a first cell; seq = which child this would be; tag = the sender, as a keyed hash nobody else can
// read; sig = our signature. The birth is recorded by whichever comes first: chosen_inline_result, or, if that
// never arrives, the first press of the button. inline_message_id is unique, so both together make one creature.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { kvGet } from './core/store.js';
import { KINDS, MAX_CELLS, MAX_CHILDREN } from './rules.js';
import { mac, sha256Hex } from './sign.js';

const SECRET_KEY = 'life:secret';

/** The planet's signing key, or null before the owner's first /start (inline queries must not write). */
export const secret = () => kvGet(SECRET_KEY);

export async function ensureSecret(noise = '') {
  const have = await secret();
  if (have) return have;
  // The isolate has no crypto; this only has to be unguessable from outside.
  let s = `${Date.now()}|${noise}`;
  for (let i = 0; i < 16; i += 1) s += `|${Math.random()}`;
  await db.run(sql`INSERT OR IGNORE INTO core_kv (key, value) VALUES (${SECRET_KEY}, ${sha256Hex(s)})`);
  return secret();
}

const tagOf = (key, userId, o) => mac(key, `u|${Number(userId)}|${o.parent}|${o.kind}|${o.seq}`);
const sigOf = (key, o, tag) => mac(key, `b|${o.parent}|${o.kind}|${o.seq}|${tag}`);

export function makeOffer(key, userId, o) {
  const tag = tagOf(key, userId, o);
  return `b:${o.parent.toString(36)}:${o.kind}:${o.seq.toString(36)}:${tag}:${sigOf(key, o, tag)}`;
}

/** The offer in a result id or button, or null if it isn't one of ours. */
export function readOffer(key, data) {
  const m = /^b:([0-9a-z]{1,9}):(\d):([0-9a-z]{1,4}):([0-9a-f]{10}):([0-9a-f]{10})$/.exec(String(data || ''));
  if (!m || !key) return null;
  const o = { parent: parseInt(m[1], 36), kind: Number(m[2]), seq: parseInt(m[3], 36), tag: m[4] };
  if (!KINDS[o.kind] || (o.parent === 0) !== (o.kind > 0) || sigOf(key, o, o.tag) !== m[5]) return null;
  o.key = `${o.parent}:${o.kind}:${o.seq}:${o.tag}`;
  return o;
}

export const isSender = (key, o, userId) => tagOf(key, userId, o) === o.tag;

/** What "send a child" types into the inline box; the signature stops people from guessing other creatures. */
export const childQuery = (key, id) => `k${id.toString(36)}-${mac(key, `k|${id}`, 8)}`;

export function readChildQuery(key, query) {
  const m = /^k([0-9a-z]{1,9})-([0-9a-f]{8})$/.exec(query);
  if (!m || !key) return null;
  const id = parseInt(m[1], 36);
  return childQuery(key, id) === query ? id : null;
}

/**
 * Records the birth of the message `imid`, in one statement: the parent must be alive now and still allowed
 * another child. Through the button, an offer already used by another message is refused: that press came from
 * a forwarded copy. False if nothing was born (also when this message already lives).
 */
export async function bear(o, { imid, via, lang, now }) {
  const life = KINDS[o.kind];
  const unused = via === 'button' ? sql`AND NOT EXISTS (SELECT 1 FROM life_creatures x WHERE x.parent_id = ${o.parent} AND x.bkey = ${o.key})` : sql``;
  const columns = sql`(imid, parent_id, gen, kind, bkey, via, lang, born_at, base_at, cap_at, touch_sec, dies_at, next_at)`;
  const row = (gen) => sql`${imid}, ${o.parent}, ${gen}, ${o.kind}, ${o.key}, ${via}, ${lang}, ${now}, ${now + life.base}, ${now + life.cap}, ${life.touch}, ${now + life.base}, ${now}`;
  const r = o.parent
    ? await db.run(sql`INSERT OR IGNORE INTO life_creatures ${columns}
        SELECT ${row(sql`p.gen + 1`)} FROM life_creatures p
        WHERE p.id = ${o.parent} AND p.dies_at > ${now}
          AND (SELECT count(*) FROM life_creatures k WHERE k.parent_id = p.id) < ${MAX_CHILDREN} ${unused}`)
    : await db.run(sql`INSERT OR IGNORE INTO life_creatures ${columns}
        SELECT ${row(1)}
        WHERE (SELECT count(*) FROM life_creatures k WHERE k.parent_id = 0) < ${MAX_CELLS} ${unused}`);
  return r.rowsAffected > 0;
}
