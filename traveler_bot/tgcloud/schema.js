// Database tables. Create them with `npx tgcloud migrate` (the deploy workflow runs `migrate --safe`).
// No foreign keys (the platform forbids them). Times are unix seconds.
import { table, integer, text, index, uniqueIndex, check, sql } from 'sdk/db';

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
// All named tv_*. Every query is served by a key or an index and LIMITed.

// Where a traveler is lives in ONE column, tv_travelers.gid; no other table says "the traveler is here", so
// one UPDATE moves it and it can never be in two groups (docs/DESIGN.md). Groups are known by their own gid:
// a group that becomes a supergroup changes one cell (tv_groups.chat_id).

/** One row per language. state: road (gid null) / knock / visit; trip: the current trip's number. */
export const tvTravelers = table('tv_travelers', {
  lang: text('lang').primaryKey(),
  trip: integer('trip').notNull().default(0),
  state: text('state').notNull().default('road'),
  gid: integer('gid'),
  stage: integer('stage').notNull().default(0), // the last stage taken (1 knock ... 8 letter)
  dueAt: integer('due_at').notNull().default(0), // when the next step is due
  openedAt: integer('opened_at').notNull().default(0),
  staySec: integer('stay_sec').notNull().default(0),
  route: text('route').notNull().default('m'), // the road it is on, or came by: m / s / c
  opens: integer('opens').notNull().default(0), // doors opened so far
}, (t) => ({
  byDue: index('idx_tv_travelers_due').on(t.dueAt),
  oneGuest: uniqueIndex('uidx_tv_travelers_gid').on(t.gid).where(sql`gid IS NOT NULL`),
  place: check('chk_tv_place', sql`(state = 'road' AND gid IS NULL) OR (state IN ('knock', 'visit') AND gid IS NOT NULL)`),
}));

export const tvGroups = table('tv_groups', {
  gid: integer('gid').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull().unique(),
  threadId: integer('thread_id'),
  lang: text('lang').notNull(),
  active: integer('active').notNull().default(1), // 0 = the bot is out of the group
  lamp: text('lamp').notNull().default('off'), // off / on (waiting) / called (told it is next) / wipe (being deleted)
  queuedAt: integer('queued_at').notNull().default(0),
  notBefore: integer('not_before').notNull().default(0),
  calledAt: integer('called_at').notNull().default(0),
  etaAt: integer('eta_at').notNull().default(0),
  held: integer('held').notNull().default(0), // its place is kept once after nobody opened
  noShow: integer('no_show').notNull().default(0),
  visits: integer('visits').notNull().default(0),
  lastVisitAt: integer('last_visit_at').notNull().default(0),
  lastTrip: integer('last_trip').notNull().default(0), // the last trip counted here
  cards: integer('cards').notNull().default(1),
  offsetMin: integer('offset_min').notNull().default(0),
  pendingBy: integer('pending_by'), // an admin who still has to join the channels
  pendingAt: integer('pending_at').notNull().default(0),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  byQueue: index('idx_tv_groups_queue').on(t.lang, t.active, t.lamp, t.queuedAt),
  byPending: index('idx_tv_groups_pending').on(t.pendingBy),
}));

/** One row per trip (vkey "fa12"): what the group chose and what was said. */
export const tvVisits = table('tv_visits', {
  vkey: text('vkey').primaryKey(),
  lang: text('lang').notNull(),
  trip: integer('trip').notNull(),
  gid: integer('gid').notNull(),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at').notNull().default(0),
  outcome: text('outcome'), // done / noshow / unsure / gone
  routeIn: text('route_in'),
  routeOut: text('route_out'),
  opts: text('opts'), // JSON: the foods and seats offered
  food: integer('food'),
  seat: integer('seat'),
  frames: text('frames'), // JSON: category -> frame number
  taleItem: integer('tale_item'),
  taleAi: text('tale_ai'),
}, (t) => ({
  byLang: index('idx_tv_visits_lang').on(t.lang, t.trip),
  byGroup: index('idx_tv_visits_gid').on(t.gid, t.trip),
}));

/** The bot's group messages that get replies or edits: id "fa12:ask". */
export const tvMsgs = table('tv_msgs', {
  id: text('id').primaryKey(),
  gid: integer('gid').notNull(),
  messageId: integer('message_id').notNull(),
  editedAt: integer('edited_at').notNull().default(0),
  at: integer('at').notNull(),
}, (t) => ({
  byMessage: index('idx_tv_msgs_message').on(t.gid, t.messageId),
}));

/** One press per person: id "<k>:<user>", k = "fa12:open", "fa12:f", "it:7", ... Deleted a week after. */
export const tvVotes = table('tv_votes', {
  id: text('id').primaryKey(),
  k: text('k').notNull(),
  choice: text('choice').notNull(),
  at: integer('at').notNull(),
}, (t) => ({
  byKey: index('idx_tv_votes_k').on(t.k),
  byAt: index('idx_tv_votes_at').on(t.at),
}));

/** A few short answers to the question, without the writer, only for that group's own next visit. */
export const tvAnswers = table('tv_answers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  gid: integer('gid').notNull(),
  vkey: text('vkey').notNull(),
  text: text('text').notNull(),
}, (t) => ({
  byGroup: index('idx_tv_answers_gid').on(t.gid, t.vkey),
}));

/** Keepsakes. status: draft / ballot / pending / approved / bag / shelf / frozen. */
export const tvItems = table('tv_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  vkey: text('vkey').notNull(),
  lang: text('lang').notNull(),
  gid: integer('gid').notNull(), // where it was given: never shown to anyone
  authorId: integer('author_id').notNull(), // only so they can take it back
  kind: text('kind'),
  text: text('text').notNull(),
  status: text('status').notNull(),
  was: text('was'), // the status before a report froze it
  cleared: integer('cleared').notNull().default(0), // the owner looked at a report and kept it
  messageId: integer('message_id'),
  createdAt: integer('created_at').notNull(),
  approvedAt: integer('approved_at').notNull().default(0),
  opens0: integer('opens0').notNull().default(0), // the traveler's opened doors when it got into the bag
  told: integer('told').notNull().default(0),
}, (t) => ({
  byStatus: index('idx_tv_items_status').on(t.lang, t.status, t.approvedAt),
  byReview: index('idx_tv_items_review').on(t.status, t.id),
  byAuthor: index('idx_tv_items_author').on(t.authorId),
  byGroup: index('idx_tv_items_gid').on(t.gid),
  onePerVisit: uniqueIndex('uidx_tv_items_one').on(t.vkey, t.authorId),
}));

export const tvShelf = table('tv_shelf', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  vkey: text('vkey').notNull().unique(), // one gift per visit
  gid: integer('gid').notNull(),
  itemId: integer('item_id'), // null: an imaginary thing from the road
  road: integer('road'), // its number in the voice's road gifts
  homes: integer('homes').notNull().default(0),
  messageId: integer('message_id'),
  at: integer('at').notNull(),
}, (t) => ({
  byGroup: index('idx_tv_shelf_gid').on(t.gid, t.id),
  byItem: index('idx_tv_shelf_item').on(t.itemId),
}));

export const tvCards = table('tv_cards', {
  itemId: integer('item_id').primaryKey(),
  gid: integer('gid').notNull(),
  homes: integer('homes').notNull(),
  status: text('status').notNull().default('new'), // new / sent / dropped
  dueAt: integer('due_at').notNull(),
  createdAt: integer('created_at').notNull(),
  sentAt: integer('sent_at').notNull().default(0),
}, (t) => ({
  byDue: index('idx_tv_cards_due').on(t.status, t.dueAt),
  byGroup: index('idx_tv_cards_gid').on(t.gid, t.sentAt),
}));

/** Who may not suggest keepsakes any more (kind u: a user, g: a group): id "u:123". */
export const tvBlocks = table('tv_blocks', {
  id: text('id').primaryKey(),
  at: integer('at').notNull(),
});

/** Story pieces left in groups: the code another group can type. */
export const tvShards = table('tv_shards', {
  code: text('code').primaryKey(),
  k: text('k').notNull(), // "season:chapter"
  who: text('who').notNull(), // the sibling (a language)
  at: integer('at').notNull(),
});

/** A group's notebook: id "gid:season:chapter:who". */
export const tvNotes = table('tv_notes', {
  id: text('id').primaryKey(),
  gid: integer('gid').notNull(),
  k: text('k').notNull(),
  who: text('who').notNull(),
}, (t) => ({
  byGroup: index('idx_tv_notes_gid').on(t.gid, t.k),
}));

/** Answers to the riddles: id "gid:season:chapter"; one try a day. */
export const tvSolves = table('tv_solves', {
  id: text('id').primaryKey(),
  gid: integer('gid').notNull(),
  k: text('k').notNull(),
  lang: text('lang').notNull(),
  solved: integer('solved').notNull().default(0),
  at: integer('at').notNull(),
}, (t) => ({
  byKey: index('idx_tv_solves_k').on(t.k, t.solved),
  byGroup: index('idx_tv_solves_gid').on(t.gid),
}));
