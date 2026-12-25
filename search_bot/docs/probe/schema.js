// The probe's tables (phase 0 only). run.mjs creates them with `tgcloud migrate` and drops them at the end.
import { table, integer, text, primaryKey } from 'sdk/db';

export const entries = table('entries', {
  id: integer('id').primaryKey(),
  chatId: integer('chat_id'),
  username: text('username'),
  kind: integer('kind'),
  cat: integer('cat'),
  lang: text('lang'),
  title: text('title'),
  about: text('about'),
  keywords: text('keywords'),
  members: integer('members'),
  r: integer('r'),
  terms: text('terms'),
});
export const posts = table('posts', {
  term: text('term').notNull(),
  r: integer('r').notNull(),
  entryId: integer('entry_id').notNull(),
  w: integer('w'),
  kind: integer('kind'),
  cat: integer('cat'),
  size: integer('size'),
}, (t) => ({ pk: primaryKey({ columns: [t.term, t.r, t.entryId] }) })).withoutRowid();
export const terms = table('terms', { term: text('term').primaryKey(), df: integer('df') }).withoutRowid();
export const typos = table('typos', { del: text('del').notNull(), term: text('term').notNull() },
  (t) => ({ pk: primaryKey({ columns: [t.del, t.term] }) })).withoutRowid();
