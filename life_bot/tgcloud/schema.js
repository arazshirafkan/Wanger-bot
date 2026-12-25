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
  imid: text('imid').notNull().unique(), // '~<id>' once packed
  parentId: integer('parent_id').notNull().default(0), // 0 = a first cell
  gen: integer('gen').notNull().default(1),
  genome: text('genome').notNull(), // lib/genome.js
  lab: integer('lab').notNull().default(0), // > 0: an experiment of the owner's (rules.LAB), outside the tree
  speciesId: integer('species_id').notNull().default(1),
  branchId: integer('branch_id').notNull().default(0), // the ancestor that first strayed too far from its species
  bkey: text('bkey').notNull().default(''), // which offer it was born from (birth.js); '' once its sender is erased
  lang: text('lang').notNull(), // the language of its one line of text
  bornAt: integer('born_at').notNull(),
  hatchedAt: integer('hatched_at'), // null = an egg
  baseAt: integer('base_at').notNull(), // when it dies if nobody touches it again
  capAt: integer('cap_at').notNull(), // no touch can take it past this
  diesAt: integer('dies_at').notNull(), // min(cap_at, base_at + every touch's gain); past = dead, whatever is drawn
  leap: integer('leap').notNull().default(0), // a big mutation: its distance from the parent x 100
  kin: integer('kin').notNull().default(0), // descendants that hatched
  deepest: integer('deepest').notNull().default(0), // the last generation among them
  probed: integer('probed').notNull().default(0), // lab: bit i = the message shows probe i
  drawn: text('drawn'), // a digest of what the message shows; an edit happens only when it would change
  nextAt: integer('next_at'), // when the message has to be looked at again; null = never
  fails: integer('fails').notNull().default(0),
  gone: integer('gone').notNull().default(0), // 1 = the message was deleted: no more edits
  packed: integer('packed').notNull().default(0), // 1 = long dead: only its place in the tree is kept
}, (t) => ({
  byParent: index('idx_life_creatures_parent').on(t.parentId, t.bkey),
  byNext: index('idx_life_creatures_next').on(t.nextAt).where(sql`next_at IS NOT NULL`),
  byDeath: index('idx_life_creatures_death').on(t.diesAt).where(sql`packed = 0`),
  bySpecies: index('idx_life_creatures_species').on(t.speciesId, t.diesAt),
  byBranch: index('idx_life_creatures_branch').on(t.branchId).where(sql`branch_id > 0`),
  byKin: index('idx_life_creatures_kin').on(t.kin, t.id).where(sql`hatched_at IS NOT NULL AND lab = 0`),
  byLeap: index('idx_life_creatures_leap').on(t.leap).where(sql`leap > 0`),
}));

/**
 * The only table that ties people to creatures: role 's' = sent it, 't' = touched it (gain = the seconds that
 * touch gave). When a person erases themselves, the 's' rows go and the 't' rows keep only their gain (user_id
 * becomes minus the row's id), so nobody's life gets shorter.
 */
export const lifeLinks = table('life_links', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatureId: integer('creature_id').notNull(),
  userId: integer('user_id').notNull(),
  role: text('role').notNull(),
  gain: integer('gain').notNull().default(0),
}, (t) => ({
  once: uniqueIndex('uidx_life_links').on(t.creatureId, t.userId, t.role),
  byUser: index('idx_life_links_user').on(t.userId, t.role, t.creatureId),
}));

/** A person's own settings: cell = 1 once their first cell has hatched (kept when they erase themselves). */
export const lifePeople = table('life_people', {
  userId: integer('user_id').primaryKey(),
  cell: integer('cell').notNull().default(0),
  news: integer('news').notNull().default(0), // 1 = wants news of rare events (off by default)
  newsAt: integer('news_at').notNull().default(0),
  erasedAt: integer('erased_at').notNull().default(0), // so that erasing can't be used to touch again and again
});

/** Births per person and day, for the daily limit: '<day>:<user>'. Rows older than two days are deleted. */
export const lifeDays = table('life_days', {
  key: text('key').primaryKey(),
  n: integer('n').notNull().default(0),
});

/** Species 1 is the first cells'. The rest arise by themselves (lib/species.js). */
export const lifeSpecies = table('life_species', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  parentId: integer('parent_id').notNull().default(0),
  rootId: integer('root_id').notNull().unique(), // the creature the branch began with; 0 = species 1
  proto: text('proto').notNull(), // its first specimen's genome
  latin: text('latin').notNull(), // the automatic scientific name
  name: text('name'), // the discoverer's name for it, public only when name_status = 2
  nameStatus: integer('name_status').notNull().default(0), // 0 none, 1 waiting for the owner, 2 public, 3 refused
  finderId: integer('finder_id'), // who sent the root creature
  finderName: text('finder_name'), // only if they agreed to be named
  bornAt: integer('born_at').notNull(),
  extinctAt: integer('extinct_at'),
  lastId: integer('last_id'), // its last member
  checkAt: integer('check_at').notNull(), // when to look again whether anyone is left
}, (t) => ({
  byCheck: index('idx_life_species_check').on(t.checkAt).where(sql`extinct_at IS NULL`),
  byExtinct: index('idx_life_species_extinct').on(t.extinctAt),
  byFinder: index('idx_life_species_finder').on(t.finderId),
  byStatus: index('idx_life_species_status').on(t.nameStatus),
}));

/** Branches on their way to becoming species: who has opened their members (deleted when the species is born). */
export const lifeBranchPeople = table('life_branch_people', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  branchId: integer('branch_id').notNull(),
  userId: integer('user_id').notNull(),
}, (t) => ({
  once: uniqueIndex('uidx_life_branch_people').on(t.branchId, t.userId),
  byUser: index('idx_life_branch_people_user').on(t.userId),
}));

/** Lab: the timed edits of each lab cell (rules.PROBES) and what Telegram answered. */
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

/** Lab: edit-speed runs. */
export const lifeSpeed = table('life_speed', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatureId: integer('creature_id').notNull(),
  startedAt: integer('started_at').notNull(), // unix ms
  endedAt: integer('ended_at'), // unix ms, as seen by the next task (so an upper bound)
  sent: integer('sent').notNull().default(0),
  err: text('err'),
});
