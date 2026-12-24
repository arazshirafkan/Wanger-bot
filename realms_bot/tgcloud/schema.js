// Database tables. Create them with `npx tgcloud migrate` (the deploy workflow runs `migrate --safe`).
// No foreign keys (the platform forbids them). Times are unix seconds.
import { table, integer, text, index, uniqueIndex } from 'sdk/db';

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

// ---------- this bot's own tables (docs/DESIGN.md) ----------
// `day` is the number of a game day (lib/rules.js dayOf). Nothing a group writes is stored: only the game.

/** A world: up to 40 countries on one map for one season. day = the open day; sealed_day = the last day that takes no more moves. */
export const rWorlds = table('r_worlds', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  seed: integer('seed').notNull(),
  map: text('map').notNull(), // lib/hexmap.js packMap()
  size: integer('size').notNull().default(0), // the usual group size here (log2 of the members * 10), for matching
  status: text('status').notNull().default('forming'), // forming / live / ended / moved
  startDay: integer('start_day').notNull(),
  day: integer('day').notNull(),
  sealedDay: integer('sealed_day').notNull(),
  leaseUntil: integer('lease_until').notNull().default(0),
  createdAt: integer('created_at').notNull(),
}, (t) => ({ byStatus: index('idx_r_worlds_status').on(t.status, t.day) }));

/** One row per world and day: the whole result of a night, written by one statement. state = the start of `day`. */
export const rNights = table('r_nights', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  worldId: integer('world_id').notNull(),
  day: integer('day').notNull(),
  state: text('state').notNull(),
  input: text('input'), // the summed-up moves the night was computed from (no user ids)
  events: text('events'),
  at: integer('at').notNull(),
}, (t) => ({ key: uniqueIndex('idx_r_nights_key').on(t.worldId, t.day) }));

/** A country = a Telegram group. Others only ever see its code, name, emblem and colour. */
export const rCountries = table('r_countries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull().unique(),
  code: text('code').notNull().unique(), // random; what links and the Mini App use
  name: text('name').notNull(),
  color: integer('color').notNull().default(0),
  emblem: integer('emblem').notNull().default(0),
  lang: text('lang').notNull(),
  status: text('status').notNull().default('setup'), // setup / founding / queue / live / blocked / gone
  members: integer('members').notNull().default(0),
  worldId: integer('world_id'),
  slot: integer('slot'), // its number in the world's state; null until tonight for a late joiner
  founder: integer('founder'),
  queuedAt: integer('queued_at'),
  awaySince: integer('away_since'), // the bot was removed
  mute: integer('mute').notNull().default(0), // 1 = no second message a day, 2 = nothing unasked
  boardMsg: integer('board_msg'),
  warnedAt: integer('warned_at').notNull().default(0),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  byWorld: index('idx_r_countries_world').on(t.worldId, t.slot),
  byStatus: index('idx_r_countries_status').on(t.status, t.queuedAt),
}));

/** A person is a citizen of one country: the key makes a second one impossible. */
export const rCitizens = table('r_citizens', {
  userId: integer('user_id').primaryKey(),
  countryId: integer('country_id').notNull(),
  activeFrom: integer('active_from').notNull(), // first day with a move
  switchedDay: integer('switched_day'), // the day of the last change of country
  moveTo: integer('move_to'), // asked to change to this country; a second press confirms
  moveAskAt: integer('move_ask_at'),
  checkedAt: integer('checked_at').notNull().default(0), // still in the group, as Telegram said then
  remind: integer('remind').notNull().default(0),
  remindedDay: integer('reminded_day').notNull().default(0),
  joinedAt: integer('joined_at').notNull(),
}, (t) => ({
  byCountry: index('idx_r_citizens_country').on(t.countryId, t.userId),
  byRemind: index('idx_r_citizens_remind').on(t.remind, t.remindedDay),
}));

/** Today's move of each citizen (deleted after a few days; nights keep only sums). */
export const rMoves = table('r_moves', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  day: integer('day').notNull(),
  userId: integer('user_id').notNull(),
  worldId: integer('world_id').notNull(),
  countryId: integer('country_id').notNull(),
  kind: text('kind').notNull(), // a attack / d defend / w work / s scout
  cell: integer('cell'),
}, (t) => ({
  key: uniqueIndex('idx_r_moves_key').on(t.day, t.userId),
  byWorld: index('idx_r_moves_world').on(t.worldId, t.day, t.countryId, t.kind),
}));

/** What commanders order for a day: build / target / betray / say. */
export const rOrders = table('r_orders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  worldId: integer('world_id').notNull(),
  day: integer('day').notNull(),
  countryId: integer('country_id').notNull(),
  kind: text('kind').notNull(),
  value: integer('value').notNull(), // a cell, or a ready-made sentence's number
  target: integer('target'), // another country's id
  cost: integer('cost').notNull().default(0),
}, (t) => ({ byDay: index('idx_r_orders_day').on(t.worldId, t.day, t.countryId, t.kind) }));

/** Non-aggression pacts between two countries of a world (a < b). Days from_day..to_day-1. */
export const rPacts = table('r_pacts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  worldId: integer('world_id').notNull(),
  a: integer('a').notNull(),
  b: integer('b').notNull(),
  askedBy: integer('asked_by').notNull(),
  status: text('status').notNull().default('asked'), // asked / signed / refused / broken
  fromDay: integer('from_day').notNull().default(0),
  toDay: integer('to_day').notNull(), // an unanswered offer lapses then too
}, (t) => ({ byWorld: index('idx_r_pacts_world').on(t.worldId, t.toDay) }));

export const rCommanders = table('r_commanders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  countryId: integer('country_id').notNull(),
  userId: integer('user_id').notNull(),
}, (t) => ({ key: uniqueIndex('idx_r_commanders_key').on(t.countryId, t.userId) }));

/** Messages the bot sends to groups unasked. slot 1 = the newspaper, 2 = one more: never more than two a day. */
export const rOutbox = table('r_outbox', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  countryId: integer('country_id').notNull(),
  day: integer('day').notNull(),
  slot: integer('slot').notNull(),
  kind: text('kind').notNull(),
  worldId: integer('world_id').notNull(),
  data: text('data'), // JSON
  status: text('status').notNull().default('pending'), // pending / sending / sent / uncertain / dropped
  nextAt: integer('next_at').notNull().default(0),
  tries: integer('tries').notNull().default(0),
}, (t) => ({
  key: uniqueIndex('idx_r_outbox_key').on(t.countryId, t.day, t.slot),
  byStatus: index('idx_r_outbox_status').on(t.status, t.nextAt),
}));

/** What stays after a season. */
export const rTrophies = table('r_trophies', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  worldId: integer('world_id').notNull(),
  title: text('title').notNull(),
  countryId: integer('country_id').notNull(),
  value: integer('value').notNull().default(0),
  at: integer('at').notNull(),
}, (t) => ({
  key: uniqueIndex('idx_r_trophies_key').on(t.worldId, t.title),
  byCountry: index('idx_r_trophies_country').on(t.countryId),
}));

/** Reports of a country's name, one per person. */
export const rReports = table('r_reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  countryId: integer('country_id').notNull(),
  userId: integer('user_id').notNull(),
  at: integer('at').notNull(),
}, (t) => ({ key: uniqueIndex('idx_r_reports_key').on(t.countryId, t.userId) }));
