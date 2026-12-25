// /privacy and /delete_me. Both work before forced join: leaving never has a condition.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { rowsToEntries, update } from './entries.js';
import { hashOf } from './find.js';

export const privacy = (c) => c.show('privacy', c.t('privacy'), [[c.btn(c.t('btn_delete_me'), 'delete_me')], [c.menuBtn()]]);

export async function deleteMe(c, [yes]) {
  if (yes !== 'yes') return c.show('delete_ask', c.t('delete_ask'), [[c.btn(c.t('btn_delete_yes'), 'delete_me:yes')], [c.menuBtn()]]);
  const id = c.userId;
  // Entries stay (they are public facts), without anyone behind them: the badge goes. A private group's link was
  // there only by its owner's word, so the entry goes too.
  const own = rowsToEntries(await db.all(sql`SELECT * FROM entries WHERE id IN (SELECT entry_id FROM people WHERE owner = ${id} LIMIT 200)`));
  for (const e of own) await update(e.id, e.username ? { verified: 0 } : { verified: 0, status: 'removed', note: 'owner', invite: null, title: '-', about: '', keywords: '' });
  await db.run(sql`UPDATE people SET owner = NULL WHERE owner = ${id}`);
  await db.run(sql`UPDATE people SET submitter = NULL WHERE submitter = ${id}`);
  await db.run(sql`DELETE FROM people WHERE owner IS NULL AND submitter IS NULL`);
  await db.run(sql`UPDATE entries SET good = max(0, good - (SELECT count(*) FROM votes v WHERE v.entry_id = entries.id AND v.user_id = ${id} AND v.v = 1)),
    bad = max(0, bad - (SELECT count(*) FROM votes v WHERE v.entry_id = entries.id AND v.user_id = ${id} AND v.v = 0)) WHERE id IN (SELECT entry_id FROM votes WHERE user_id = ${id})`);
  await db.run(sql`DELETE FROM list_items WHERE list_id IN (SELECT id FROM lists WHERE user_id = ${id})`);
  for (const table of ['votes', 'lists', 'saved', 'alerts', 'claims', 'quotas', 'reports']) await db.run(sql`DELETE FROM ${sql.raw(table)} WHERE user_id = ${id}`);
  await db.run(sql`DELETE FROM search_seen WHERE who = ${await hashOf(id)}`);
  await c.show('deleted', c.t('deleted'));
  return c.forgetUser();
}
