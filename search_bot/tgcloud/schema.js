// Database tables. Create them with `npx tgcloud migrate` (the deploy workflow runs `migrate --safe`).
// No foreign keys (the platform forbids them). Times are unix seconds.
import { table, integer, text, index, uniqueIndex, primaryKey, sql } from 'sdk/db';

// ---------- the Wanger core's tables (lib/core/): don't change them here ----------
// scripts/check-bots.mjs checks they are all declared; the core's code and tests rely on every column.

/** Everyone who used the bot. lang: the language they picked (one of 13), else null. */
export const coreUsers = table('core_users', {
  id: integer('id').primaryKey(), // Telegram user id
  firstName: text('first_name'),
  lang: text('lang'),
  tgLang: text('tg_lang'), // their Telegram language_code, for messages the bot sends them unasked
  blocked: integer('blocked').notNull().default(0), // 1 = they blocked the bot; broadcasts skip them
  createdAt: integer('created_at').notNull(),
  lastSeen: integer('last_seen').notNull().default(0), // written at most once an hour per user
}, (t) => ({
  byBlocked: index('idx_core_users_blocked').on(t.blocked, t.id),
  bySeen: index('idx_core_users_seen').on(t.lastSeen),
}));

/** What the bot waits for from a user (c.ask(name, data)); names starting with "~" are the owner panel's. */
export const coreState = table('core_state', {
  userId: integer('user_id').primaryKey(),
  state: text('state').notNull(),
  data: text('data'), // JSON
  updatedAt: integer('updated_at').notNull(),
});

/** Bot-wide settings and counters: join ('0' = forced join off), users (count), warn:* (warning times). */
export const coreKv = table('core_kv', {
  key: text('key').primaryKey(),
  value: text('value'),
});

/** The owner's forced-join channels (at most config.MAX_CHANNELS); the mother bot's come from the hub. */
export const coreChannels = table('core_channels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  uname: text('uname').notNull().unique(), // lowercase username, for duplicate checks
  username: text('username').notNull(), // as Telegram spells it, without @
  chatId: integer('chat_id'),
  title: text('title'),
  warnedAt: integer('warned_at').notNull().default(0), // last "membership check failed" warning to the owner
  createdAt: integer('created_at').notNull(),
});

/** Owner broadcasts, sent in batches (one batch per press of "next batch"; the platform has no scheduler). */
export const coreBroadcasts = table('core_broadcasts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fromChat: integer('from_chat').notNull(), // where the message to copy is
  messageId: integer('message_id').notNull(),
  status: text('status').notNull().default('draft'), // draft / running / done / stopped
  total: integer('total').notNull().default(0),
  lastUser: integer('last_user').notNull().default(0), // the last user id handled
  sent: integer('sent').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  lockedUntil: integer('locked_until').notNull().default(0), // a batch is being sent until then
  createdAt: integer('created_at').notNull(),
});

/** The mother bot's hub (lib/core/mother.js): its config for this bot, bans, codes and the queued reports. */
export const motherHub = table('mother_hub', {
  key: text('key').primaryKey(),
  value: text('value'),
});

// ---------- this bot's own tables ----------
// Every user-data query filters by user_id and is served by an index and LIMITed.

/**
 * The directory. Copy 1 writes it; the other copies get the live entries through the sync channel (lib/sync.js)
 * with the same ids. status: pending / live / hidden / rejected / removed / blocked / dead. Rows are never
 * deleted (a removed one keeps its rev, so the copies hear about it).
 */
export const entries = table('entries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id'), // null only for a bot whose id isn't known
  ukey: text('ukey'), // lowercase username
  username: text('username'),
  invite: text('invite'), // a private group's link, only from its proven owner
  kind: integer('kind').notNull(), // 1 channel, 2 group, 3 bot
  cat: integer('cat').notNull(),
  lang: text('lang').notNull().default('fa'),
  title: text('title').notNull(), // as Telegram has it, never normalised
  about: text('about').notNull().default(''),
  keywords: text('keywords').notNull().default(''),
  members: integer('members'), // null = unknown
  size: integer('size').notNull().default(0), // 0 unknown, 1 small, 2 medium, 3 big
  verified: integer('verified').notNull().default(0),
  status: text('status').notNull().default('pending'),
  note: text('note'), // why it is hidden or rejected (a reason code)
  flags: text('flags'), // warnings for the owner: soft, brand, stuffed
  r: integer('r').notNull().default(99), // quality rank without a query, 0 = best
  terms: text('terms'), // JSON [r, kind, cat, size, lang, ...words] in the index now; null = not indexed
  good: integer('good').notNull().default(0),
  bad: integer('bad').notNull().default(0),
  reports: integer('reports').notNull().default(0),
  fails: integer('fails').notNull().default(0), // failed checks in a row
  checkedAt: integer('checked_at').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  rev: integer('rev').notNull().default(0), // grows with every change; the copies follow it
}, (t) => ({
  byChat: uniqueIndex('idx_entries_chat').on(t.chatId),
  byName: index('idx_entries_ukey').on(t.ukey),
  byStatus: index('idx_entries_status').on(t.status, t.id),
  byCat: index('idx_entries_cat').on(t.status, t.cat, t.r),
  bySize: index('idx_entries_size').on(t.status, t.size, t.r),
  byCheck: index('idx_entries_check').on(t.status, t.checkedAt),
  byRev: index('idx_entries_rev').on(t.rev),
  unindexed: index('idx_entries_unindexed').on(t.id).where(sql`status = 'live' AND terms IS NULL`), // what a cut-off run left
}));

/** The word table (the platform has no FTS). r is part of the key: the best entries of a common word come first. */
export const posts = table('posts', {
  term: text('term').notNull(),
  r: integer('r').notNull(),
  entryId: integer('entry_id').notNull(),
  w: integer('w').notNull(),
  kind: integer('kind').notNull(),
  cat: integer('cat').notNull(),
  size: integer('size').notNull(),
  lang: text('lang').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.term, t.r, t.entryId] }) })).withoutRowid();

/** Every indexed word and how many live entries have it. */
export const terms = table('terms', {
  term: text('term').primaryKey(),
  df: integer('df').notNull().default(0),
});

/** Words of 4+ letters with one letter dropped, to find a mistyped word. */
export const typos = table('typos', {
  del: text('del').notNull(),
  term: text('term').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.del, t.term] }) })).withoutRowid();

/** Who sent an entry and who proved to run it (copy 1 only, never leaves it). */
export const people = table('people', {
  entryId: integer('entry_id').primaryKey(),
  submitter: integer('submitter'),
  owner: integer('owner'),
}, (t) => ({
  bySubmitter: index('idx_people_submitter').on(t.submitter),
  byOwner: index('idx_people_owner').on(t.owner),
}));

/** Ownership codes: one per person and chat, short-lived, used once. */
export const claims = table('claims', {
  userId: integer('user_id').notNull(),
  chatId: integer('chat_id').notNull(),
  code: text('code').notNull(),
  purpose: text('purpose').notNull(), // add / claim / remove
  expiresAt: integer('expires_at').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.chatId] }) }));

/** One report per person and entry, so simultaneous presses count once. state: open / fair / unfair. */
export const reports = table('reports', {
  entryId: integer('entry_id').notNull(),
  userId: integer('user_id').notNull(),
  reason: text('reason').notNull(),
  state: text('state').notNull().default('open'),
  at: integer('at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.entryId, t.userId] }),
  byUser: index('idx_reports_user').on(t.userId, t.state),
}));

/** A person's 👍 or 👎 on an entry. */
export const votes = table('votes', {
  entryId: integer('entry_id').notNull(),
  userId: integer('user_id').notNull(),
  v: integer('v').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.entryId, t.userId] }), byUser: index('idx_votes_user').on(t.userId) }));

/** Daily allowances (submissions, reports), removed after a few days. */
export const quotas = table('quotas', {
  userId: integer('user_id').notNull(),
  kind: text('kind').notNull(),
  day: integer('day').notNull(),
  n: integer('n').notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.kind, t.day] }), byDay: index('idx_quotas_day').on(t.day) }));

/** "My list". */
export const saved = table('saved', {
  userId: integer('user_id').notNull(),
  entryId: integer('entry_id').notNull(),
  at: integer('at').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.entryId] }) }));

/** Lists people share with a link. */
export const lists = table('lists', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  userId: integer('user_id').notNull(),
  title: text('title').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({ byUser: index('idx_lists_user').on(t.userId) }));

export const listItems = table('list_items', {
  listId: integer('list_id').notNull(),
  entryId: integer('entry_id').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.listId, t.entryId] }) }));

/** "Tell me when it's found": one message, then the row is gone. word = one of the query's words. */
export const alerts = table('alerts', {
  userId: integer('user_id').notNull(),
  q: text('q').notNull(), // the normalised words
  word: text('word').notNull(),
  at: integer('at').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.q] }), byWord: index('idx_alerts_word').on(t.word) }));

/** Totals per entry and day; no user in it. */
export const entryDays = table('entry_days', {
  entryId: integer('entry_id').notNull(),
  day: integer('day').notNull(),
  shown: integer('shown').notNull().default(0),
  opened: integer('opened').notNull().default(0),
  chosen: integer('chosen').notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.entryId, t.day] }), byDay: index('idx_entry_days_day').on(t.day) }));

/** Which (hashed) people searched a phrase in the current 7 days; wiped with its salt when they end. q = '<period>|<phrase>'. */
export const searchSeen = table('search_seen', {
  q: text('q').notNull(),
  who: text('who').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.q, t.who] }), byWho: index('idx_search_seen_who').on(t.who) })).withoutRowid();

export const searchPop = table('search_pop', {
  q: text('q').primaryKey(),
  n: integer('n').notNull().default(0),
}, (t) => ({ byN: index('idx_search_pop_n').on(t.n) }));

/** Labelled ads (off unless the owner turns them on). They never change the ranking. */
export const ads = table('ads', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  url: text('url').notNull(),
  cat: integer('cat').notNull().default(0), // 0 = any category
  until: integer('until').notNull(),
}, (t) => ({ byCat: index('idx_ads_cat').on(t.cat, t.until) }));
