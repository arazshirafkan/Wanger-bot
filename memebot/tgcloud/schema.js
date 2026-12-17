/*
 * Database schema. No media is stored: only Telegram's file_id / file_unique_id and metadata.
 * No foreign keys on this platform: memes.uploader_id, meme_words.meme_id and recent_uses.* are
 * kept consistent by lib/store.js. Apply changes with `npm run deploy` (migrate --safe).
 */
import { table, integer, text, index, uniqueIndex, sql } from 'sdk/db';

/* One row per person who wrote to the bot in private. */
export const users = table('users', {
  id: integer('id').primaryKey(),
  lang: text('lang'),
  firstName: text('first_name'),
  username: text('username'),
  state: text('state'),
  stateData: text('state_data'),
  stateAt: integer('state_at').notNull().default(0),
  upDay: integer('up_day').notNull().default(0),
  upCount: integer('up_count').notNull().default(0),
  spamWin: integer('spam_win').notNull().default(0),
  spamN: integer('spam_n').notNull().default(0),
  muteUntil: integer('mute_until').notNull().default(0),
  albumId: text('album_id'),
  createdAt: integer('created_at').notNull().default(0),
  seenAt: integer('seen_at').notNull().default(0),
  /* Phase 4: hide this user's name from the leaderboards */
  lbHidden: integer('lb_hidden').notNull().default(0),
  /* Phase 2 */
  uname: text('uname'),
  banned: integer('banned').notNull().default(0),
  banToldAt: integer('ban_told_at').notNull().default(0),
  approvedN: integer('approved_n').notNull().default(0),
  joinOk: integer('join_ok').notNull().default(0),
  joinUntil: integer('join_until').notNull().default(0),
  joinVer: integer('join_ver').notNull().default(0),
  blocked: integer('blocked').notNull().default(0),
  repDay: integer('rep_day').notNull().default(0),
  repN: integer('rep_n').notNull().default(0),
  /* Phase 7: who invited this user (/start r<id>), how many they invited, memes they sent inline
     (the free sends before forced join applies) */
  refBy: integer('ref_by'),
  refN: integer('ref_n').notNull().default(0),
  sends: integer('sends').notNull().default(0),
  /* Phase 8: experience points (levels), the personal daily AI allowance, keyword alerts a day */
  xp: integer('xp').notNull().default(0),
  aiDay: integer('ai_day').notNull().default(0),
  aiN: integer('ai_n').notNull().default(0),
  alertDay: integer('alert_day').notNull().default(0),
  alertN: integer('alert_n').notNull().default(0),
}, (t) => ({
  byXp: index('idx_users_xp').on(t.xp, t.id).where(sql`xp > 0`),
  byRef: index('idx_users_ref').on(t.refN, t.id).where(sql`ref_n > 0`),
  byUname: index('idx_users_uname').on(t.uname),
  byBanned: index('idx_users_banned').on(t.id).where(sql`banned = 1`),
  /* Phase 5: new and active users per period */
  byCreated: index('idx_users_created').on(t.createdAt),
  bySeen: index('idx_users_seen').on(t.seenAt),
}));

/* The memes. kind: photo | animation | video | sticker | voice.
   status: pending (only the uploader sees it) | approved (public) | hidden (by reports, until reviewed) |
   rejected | private (Phase 3: the uploader's private collection, never public, no approval).
   file_unique_id is UNIQUE: a private meme stores "p<uploader id>:<file_unique_id>" there, so a
   private copy never blocks a public upload of the same file (lib/store.js privateKey).
   The status default is a Phase 1 leftover (changing it would rebuild the table): inserts always set it. */
export const memes = table('memes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileId: text('file_id').notNull(),
  fileUniqueId: text('file_unique_id').notNull().unique(),
  kind: text('kind').notNull(),
  keywords: text('keywords').notNull(),
  uploaderId: integer('uploader_id').notNull(),
  status: text('status').notNull().default('approved'),
  uses: integer('uses').notNull().default(0),
  backupChatId: integer('backup_chat_id'),
  backupMsgId: integer('backup_msg_id'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  /* Phase 2 */
  reviewedBy: integer('reviewed_by'),
  reviewedAt: integer('reviewed_at'),
  reports: integer('reports').notNull().default(0),
  /* Phase 4: likes, and the ranking score = uses + LIKE_WEIGHT × likes (kept up to date by lib/store.js) */
  likes: integer('likes').notNull().default(0),
  score: integer('score').notNull().default(0),
  /* Phase 6: AI — text read from the image (searchable), and a "may be inappropriate" flag for admins */
  ocr: text('ocr'),
  aiFlag: integer('ai_flag').notNull().default(0),
  aiReason: text('ai_reason'),
  /* Phase 7: AI — words spoken in a voice or video meme, Finglish spellings of the keywords (search
     only, space-separated), and when the AI looked at the meme (NULL = never: old memes, AI off) */
  speech: text('speech'),
  aiAlt: text('ai_alt'),
  aiAt: integer('ai_at'),
  /* Phase 8: the AI's story of the meme (cached), and when it first became public (keyword alerts
     and the uploader's XP happen once) */
  story: text('story'),
  pubAt: integer('pub_at'),
}, (t) => ({
  noAi: index('idx_memes_no_ai').on(t.id).where(sql`ai_at IS NULL`),
  byUploader: index('idx_memes_uploader').on(t.uploaderId, t.id),
  byPopular: index('idx_memes_popular').on(t.status, t.uses, t.id),
  noBackup: index('idx_memes_no_backup').on(t.id).where(sql`backup_msg_id IS NULL`),
  byStatus: index('idx_memes_status').on(t.status, t.id),
  reported: index('idx_memes_reported').on(t.reports, t.id).where(sql`reports > 0`),
  byKind: index('idx_memes_kind').on(t.status, t.kind, t.uses, t.id),
  byScore: index('idx_memes_score').on(t.status, t.score, t.id),
  byKindScore: index('idx_memes_kind_score').on(t.status, t.kind, t.score, t.id),
}));

/* Search index: one row per normalised keyword word per meme (lib/normalize.js). */
export const memeWords = table('meme_words', {
  word: text('word').notNull(),
  memeId: integer('meme_id').notNull(),
}, (t) => ({
  wordMeme: uniqueIndex('uidx_meme_words').on(t.word, t.memeId),
  byMeme: index('idx_meme_words_meme').on(t.memeId),
}));

/* Memes a user sent through inline mode (from chosen_inline_result), newest kept per user. */
export const recentUses = table('recent_uses', {
  userId: integer('user_id').notNull(),
  memeId: integer('meme_id').notNull(),
  usedAt: integer('used_at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_recent_uses').on(t.userId, t.memeId),
  byTime: index('idx_recent_uses_time').on(t.userId, t.usedAt),
}));

/* Small key/value store: cached bot username, alert throttles. */
export const kv = table('kv', {
  key: text('key').primaryKey(),
  value: text('value'),
  n: integer('n').notNull().default(0),
});

/* Phase 2: one open report per user per meme (rows are removed when an admin resolves the meme). */
export const reports = table('reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  memeId: integer('meme_id').notNull(),
  reporterId: integer('reporter_id').notNull(),
  reason: text('reason').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_reports_pair').on(t.memeId, t.reporterId),
}));

/* Phase 2: staff added by the owner (the owner is always staff and isn't stored here).
   role (Phase 5): admin = approval queue, reports, bans, stats | mod = approve / reject only. */
export const admins = table('admins', {
  userId: integer('user_id').primaryKey(),
  addedBy: integer('added_by').notNull(),
  addedAt: integer('added_at').notNull(),
  role: text('role').notNull().default('admin'),
});

/* Phase 2: forced-join channels. */
export const channels = table('channels', {
  chatId: integer('chat_id').primaryKey(),
  username: text('username'),
  title: text('title'),
  link: text('link'),
  addedAt: integer('added_at').notNull(),
});

/* Phase 2: broadcasts. status: draft | running | done | cancelled. cursor = the last user id handled. */
export const broadcasts = table('broadcasts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  srcChat: integer('src_chat').notNull(),
  srcMsg: integer('src_msg').notNull(),
  createdBy: integer('created_by').notNull(),
  createdAt: integer('created_at').notNull(),
  status: text('status').notNull(),
  cursor: integer('cursor').notNull().default(0),
  sent: integer('sent').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  total: integer('total').notNull().default(0),
  retryAt: integer('retry_at').notNull().default(0),
}, (t) => ({
  byStatus: index('idx_broadcasts_status').on(t.status, t.id),
}));

/* Phase 3: favourites (a user's starred memes, theirs or anyone's public ones). */
export const favorites = table('favorites', {
  userId: integer('user_id').notNull(),
  memeId: integer('meme_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_favorites').on(t.userId, t.memeId),
  byTime: index('idx_favorites_time').on(t.userId, t.createdAt),
  byMeme: index('idx_favorites_meme').on(t.memeId),
}));

/* Phase 4: one like per user per meme. */
export const likes = table('likes', {
  userId: integer('user_id').notNull(),
  memeId: integer('meme_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_likes').on(t.userId, t.memeId),
  byMeme: index('idx_likes_meme').on(t.memeId),
}));

/* Phase 4: counters per week (Saturday–Friday, Tehran) for the leaderboards, and per day for the
   meme of the day. score = uses + LIKE_WEIGHT × likes. Old rows are pruned. */
export const memeWeek = table('meme_week', {
  week: integer('week').notNull(),
  memeId: integer('meme_id').notNull(),
  uses: integer('uses').notNull().default(0),
  likes: integer('likes').notNull().default(0),
  score: integer('score').notNull().default(0),
  /* Added here by mistake in Phase 6 (they belong to memes); never used, dropped. */
  ocr: text('ocr').deprecated('belongs to memes, added here by mistake'),
  aiFlag: integer('ai_flag').deprecated('belongs to memes, added here by mistake'),
  aiReason: text('ai_reason').deprecated('belongs to memes, added here by mistake'),
}, (t) => ({
  pair: uniqueIndex('uidx_meme_week').on(t.week, t.memeId),
  byScore: index('idx_meme_week_score').on(t.week, t.score),
}));

export const userWeek = table('user_week', {
  week: integer('week').notNull(),
  userId: integer('user_id').notNull(),
  uses: integer('uses').notNull().default(0),
  likes: integer('likes').notNull().default(0),
  score: integer('score').notNull().default(0),
  /* Added here by mistake in Phase 6 (they belong to memes); never used, dropped. */
  ocr: text('ocr').deprecated('belongs to memes, added here by mistake'),
  aiFlag: integer('ai_flag').deprecated('belongs to memes, added here by mistake'),
  aiReason: text('ai_reason').deprecated('belongs to memes, added here by mistake'),
}, (t) => ({
  pair: uniqueIndex('uidx_user_week').on(t.week, t.userId),
  byScore: index('idx_user_week_score').on(t.week, t.score),
}));

export const memeDay = table('meme_day', {
  day: integer('day').notNull(),
  memeId: integer('meme_id').notNull(),
  score: integer('score').notNull().default(0),
}, (t) => ({
  pair: uniqueIndex('uidx_meme_day').on(t.day, t.memeId),
  byScore: index('idx_meme_day_score').on(t.day, t.score),
}));

/* Phase 4: memes of the day already posted (one per Tehran day). */
export const motd = table('motd', {
  day: integer('day').primaryKey(),
  memeId: integer('meme_id').notNull(),
  chatId: integer('chat_id').notNull(),
  msgId: integer('msg_id').notNull(),
  postedAt: integer('posted_at').notNull(),
});

/* Phase 5: daily counters (name: upload | search | search_miss | send | like). */
export const statDay = table('stat_day', {
  day: integer('day').notNull(),
  name: text('name').notNull(),
  n: integer('n').notNull().default(0),
}, (t) => ({
  pair: uniqueIndex('uidx_stat_day').on(t.day, t.name),
}));

/* Phase 5: searches per day by normalised query (n = searches, miss = searches with no result). */
export const searchQ = table('search_q', {
  day: integer('day').notNull(),
  q: text('q').notNull(),
  n: integer('n').notNull().default(0),
  miss: integer('miss').notNull().default(0),
}, (t) => ({
  pair: uniqueIndex('uidx_search_q').on(t.day, t.q),
}));

/* Phase 5: each user's latest query, not counted yet (inline queries arrive per keystroke: a
   query is counted once the user moves on — lib/statsstore.js). */
export const searchPending = table('search_pending', {
  userId: integer('user_id').primaryKey(),
  q: text('q').notNull(),
  hits: integer('hits').notNull().default(0),
  at: integer('at').notNull(),
});

/* Phase 7: synonyms managed by admins. Both directions are stored (word → alt and alt → word);
   a search word also matches memes indexed with its alternatives (lib/store.js search). */
export const synonyms = table('synonyms', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  word: text('word').notNull(),
  alt: text('alt').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_synonyms').on(t.word, t.alt),
  byAlt: index('idx_synonyms_alt').on(t.alt),
}));

/* Phase 7: meme requests ("I want a meme for …"). status: open | done | deleted. */
export const requests = table('requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  text: text('text').notNull(),
  status: text('status').notNull(),
  createdAt: integer('created_at').notNull(),
  memeId: integer('meme_id'),
  doneBy: integer('done_by'),
  doneAt: integer('done_at'),
}, (t) => ({
  byStatus: index('idx_requests_status').on(t.status, t.id),
  byUser: index('idx_requests_user').on(t.userId, t.status),
}));

/* Phase 8: daily meme battles — two public memes, votes until the next one starts. status: open | done. */
export const battles = table('battles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  day: integer('day').notNull().unique(),
  aId: integer('a_id').notNull(),
  bId: integer('b_id').notNull(),
  aVotes: integer('a_votes').notNull().default(0),
  bVotes: integer('b_votes').notNull().default(0),
  status: text('status').notNull(),
  winnerId: integer('winner_id'),
  chatId: integer('chat_id'),
  msgId: integer('msg_id'),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  byStatus: index('idx_battles_status').on(t.status, t.id),
}));

/* One vote per user per battle (a user may switch sides). pick: a | b. */
export const battleVotes = table('battle_votes', {
  battleId: integer('battle_id').notNull(),
  userId: integer('user_id').notNull(),
  pick: text('pick').notNull(),
  at: integer('at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_battle_votes').on(t.battleId, t.userId),
}));

/* Phase 8: awards for the profile badges: kind battle | challenge | request, ref = the battle /
   week / request id (each counted once). */
export const awards = table('awards', {
  userId: integer('user_id').notNull(),
  kind: text('kind').notNull(),
  ref: integer('ref').notNull(),
  at: integer('at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_awards').on(t.userId, t.kind, t.ref),
  byKind: index('idx_awards_kind').on(t.kind, t.ref),
}));

/* Phase 8: keyword alerts ("tell me when a new meme about … is added"); word = a search stem. */
export const subs = table('subs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  word: text('word').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_subs').on(t.userId, t.word),
  byWord: index('idx_subs_word').on(t.word),
}));

/* Phase 8: groups the bot is in (/meme, the daily meme). daily: 1 = post the meme of the day. */
export const groups = table('groups', {
  chatId: integer('chat_id').primaryKey(),
  title: text('title'),
  addedAt: integer('added_at').notNull(),
  active: integer('active').notNull().default(1),
  daily: integer('daily').notNull().default(0),
  dailyDay: integer('daily_day').notNull().default(0),
  aiDay: integer('ai_day').notNull().default(0),
  aiN: integer('ai_n').notNull().default(0),
}, (t) => ({
  byDaily: index('idx_groups_daily').on(t.dailyDay, t.chatId).where(sql`daily = 1 AND active = 1`),
}));

/* Phase 8: stickers already put in a user's personal sticker pack. */
export const packItems = table('pack_items', {
  userId: integer('user_id').notNull(),
  memeId: integer('meme_id').notNull(),
  at: integer('at').notNull(),
}, (t) => ({
  pair: uniqueIndex('uidx_pack_items').on(t.userId, t.memeId),
}));

/*
 * The mother bot's hub (lib/mother.js): the config it posted for this bot, bans, discount codes and the
 * activity, errors and blocked users queued for its next batch. Keys are short strings like 'cfg' or 'u:<id>'.
 */
export const motherHub = table('mother_hub', {
  key: text('key').primaryKey(),
  value: text('value'),
});
