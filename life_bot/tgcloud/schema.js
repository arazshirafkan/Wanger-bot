// Database tables. Create them with `npx tgcloud migrate` (the deploy workflow runs `migrate --safe`).
// No foreign keys (the platform forbids them). Times are unix seconds.
import { table, integer, text, index, uniqueIndex, sql } from 'sdk/db';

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
// Add them below. Every user-data query filters by user_id and is served by an index and LIMITed.

/**
 * Every creature. Its body is one Telegram message sent through inline mode, so inline_message_id (imid) is its
 * identity. Nothing here says who sent it or where it lives: people are only in life_links.
 */
export const lifeCreatures = table('life_creatures', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  imid: text('imid').notNull().unique(),
  parentId: integer('parent_id').notNull().default(0), // 0 = a first cell
  gen: integer('gen').notNull().default(1),
  kind: integer('kind').notNull().default(0), // phase 0: which experiment (rules.KINDS); 0 = a child
  bkey: text('bkey').notNull(), // the offer it was born from (birth.js)
  via: text('via').notNull(), // 'chosen' (chosen_inline_result) or 'button' (the first press completed the birth)
  lang: text('lang').notNull(), // the language of its one line of text
  bornAt: integer('born_at').notNull(),
  baseAt: integer('base_at').notNull(), // when it dies if nobody ever touches it
  capAt: integer('cap_at').notNull(), // no touch can take it past this
  touchSec: integer('touch_sec').notNull(),
  diesAt: integer('dies_at').notNull(), // min(cap_at, base_at + touches * touch_sec); past = dead, whatever is drawn
  touches: integer('touches').notNull().default(0),
  probed: integer('probed').notNull().default(0), // phase 0: bit i = the message shows probe i
  drawn: text('drawn'), // what the message shows now; an edit happens only when this would change
  nextAt: integer('next_at'), // when the message has to be looked at again; null = never
  fails: integer('fails').notNull().default(0),
  gone: integer('gone').notNull().default(0), // 1 = the message was deleted: no more edits
}, (t) => ({
  byParent: index('idx_life_creatures_parent').on(t.parentId, t.bkey),
  byNext: index('idx_life_creatures_next').on(t.nextAt).where(sql`next_at IS NOT NULL`),
}));

/** The only place that ties people to creatures (role 's' = sent it, 't' = touched it). Erasing a person = their rows. */
export const lifeLinks = table('life_links', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatureId: integer('creature_id').notNull(),
  userId: integer('user_id').notNull(),
  role: text('role').notNull(),
}, (t) => ({
  once: uniqueIndex('uidx_life_links').on(t.creatureId, t.userId, t.role),
  byUser: index('idx_life_links_user').on(t.userId, t.role),
}));

/** Phase 0: the timed edits of each first cell (rules.PROBES) and what Telegram answered. */
export const lifeProbes = table('life_probes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatureId: integer('creature_id').notNull(),
  step: integer('step').notNull(),
  dueAt: integer('due_at').notNull(),
  doneAt: integer('done_at'),
  ok: integer('ok'),
  err: text('err'),
}, (t) => ({
  byCreature: uniqueIndex('uidx_life_probes').on(t.creatureId, t.step),
  byDue: index('idx_life_probes_due').on(t.dueAt).where(sql`done_at IS NULL`),
}));

/** Phase 0: edit-speed runs. */
export const lifeSpeed = table('life_speed', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatureId: integer('creature_id').notNull(),
  startedAt: integer('started_at').notNull(), // unix ms
  endedAt: integer('ended_at'), // unix ms, as seen by the next task (so an upper bound)
  sent: integer('sent').notNull().default(0),
  err: text('err'),
});
