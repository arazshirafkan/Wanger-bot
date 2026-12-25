// This planet (this copy of the bot): its signing key, whether births are open, the forbidden looks, its name,
// and how crowded it is. Everything is in core_kv and comes with one read, because inline queries use it too.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { kvSet, nowSec } from './core/store.js';
import { FIRST } from './genome.js';
import { latinName } from './latin.js';
import { THRIFTY_ABOVE } from './rules.js';
import { mac, sha256Hex } from './sign.js';

const parse = (s, fallback) => {
  try {
    return JSON.parse(s) || fallback;
  } catch {
    return fallback;
  }
};

export async function planet() {
  const rows = await db.all(sql`SELECT key, value FROM core_kv WHERE key IN ('life:secret', 'life:open', 'life:banned', 'life:living', 'me') LIMIT 5`);
  const kv = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const secret = kv['life:secret'] || null;
  return {
    secret, // null before the owner's first /start
    open: kv['life:open'] === '1',
    banned: parse(kv['life:banned'], []),
    me: parse(kv.me, {}).u || '',
    thrifty: Number(kv['life:living'] || 0) > THRIFTY_ABOVE,
    ref: (id) => refOf(secret, id),
  };
}

/** A creature's id as people may carry it around: signed, so nobody can guess other creatures. */
export const refOf = (secret, id) => `k${Number(id).toString(36)}-${mac(secret, `k|${id}`, 8)}`;

export function readRef(secret, ref) {
  const m = /^k([0-9a-z]{1,9})-[0-9a-f]{8}$/.exec(String(ref || ''));
  if (!m || !secret) return null;
  const id = parseInt(m[1], 36);
  return refOf(secret, id) === ref ? id : null;
}

/** Called when the owner opens the bot: the signing key and species 1 (inline queries must not write). */
export async function ensurePlanet(noise = '') {
  const p = await planet();
  if (p.secret) return p;
  // The isolate has no crypto; this only has to be unguessable from outside.
  let s = `${Date.now()}|${noise}`;
  for (let i = 0; i < 16; i += 1) s += `|${Math.random()}`;
  await db.run(sql`INSERT OR IGNORE INTO core_kv (key, value) VALUES ('life:secret', ${sha256Hex(s)})`);
  await db.run(sql`
    INSERT OR IGNORE INTO life_species (id, parent_id, root_id, proto, latin, born_at, check_at)
    VALUES (1, 0, 0, ${FIRST}, ${latinName(FIRST, 1)}, ${nowSec()}, 0)`);
  return planet();
}

export const setOpen = (on) => kvSet('life:open', on ? 1 : 0);
export const setBanned = (looks) => kvSet('life:banned', JSON.stringify(looks.slice(-300)));

/** Counts the living, at most once an hour (it decides whether edits must be saved). */
export async function census(now) {
  const claim = await db.run(sql`
    INSERT INTO core_kv (key, value) VALUES ('life:census_at', ${String(now)})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(core_kv.value AS INTEGER) <= ${now - 3600}`);
  if (!claim.rowsAffected) return;
  await kvSet('life:living', Number((await db.get(sql`SELECT count(*) AS c FROM life_creatures WHERE packed = 0 AND dies_at > ${now}`)).c));
}
