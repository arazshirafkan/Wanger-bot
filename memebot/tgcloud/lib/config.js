/*
 * Limits and fixed settings. Deploy-time settings (owner id, backup channel) live in env.js,
 * which scripts/gen-env.mjs generates from memebot/.env or the environment.
 */

/* Uploads per user per day (Tehran calendar day). The owner has no limit. */
export const DAILY_UPLOADS = 20;

/* Keywords: the text a user types for a meme, and the words indexed for search. */
export const KW_MAX_CHARS = 200;
export const KW_MAX_WORDS = 30;
export const WORD_MAX_LEN = 32;
export const QUERY_MAX_WORDS = 5;

/* Inline mode. 50 is the Bot API maximum per answer. */
export const INLINE_PAGE = 50;
export const INLINE_MAX_OFFSET = 1000;
export const INLINE_CACHE = 10;
export const INLINE_PERSONAL_CACHE = 5;
export const RECENT_SHOW = 10;
export const OWN_SHOW = 5;
export const RECENT_KEEP = 30;

/* A user sending the same meme again within this many seconds doesn't count as another use. */
export const USE_COOLDOWN = 3600;

/* "My memes" list. */
export const MY_PAGE = 8;

/* Anti-spam in the private chat: more than SPAM_MAX messages in SPAM_WINDOW seconds mutes the
   user for SPAM_MUTE seconds (one warning, then silence). Inline queries are not counted. */
export const SPAM_WINDOW = 60;
export const SPAM_MAX = 20;
export const SPAM_MUTE = 600;

/* A media waiting for its keywords is dropped after this many seconds. */
export const PENDING_TTL = 86400;

/* Owner alerts (e.g. backup failures): at most one per kind in this many seconds. */
export const ALERT_EVERY = 3 * 3600;

/* Iran has had no daylight saving time since 2022: Tehran is UTC+3:30 all year. */
export const TEHRAN_OFFSET = 12600;

export const KINDS = ['photo', 'animation', 'video', 'sticker', 'voice'];
export const KIND_ICON = { photo: '🖼', animation: '🎞', video: '🎬', sticker: '🌟', voice: '🎤' };

/* Meme status: pending = only the uploader sees it; approved = public; hidden = taken down by
   reports until an admin reviews it; rejected = refused (the file can't be uploaded again). */
export const PENDING = 'pending';
export const APPROVED = 'approved';
export const HIDDEN = 'hidden';
export const REJECTED = 'rejected';
export const PRIVATE = 'private';

/* Deep-link parameters (/start <param>) of the "upload a meme" and "join the channels" buttons. */
export const START_UPLOAD = 'upload';
export const START_JOIN = 'join';
export const START_FAV = 'fav';
/* Phase 7: "request this meme" (inline, nothing found) and invite links (/start r<inviter id>). */
export const START_REQUEST = 'req';
export const START_REF_RE = /^r(\d{4,15})$/;
/* Phase 8: the Hafez meme fortune, and today's battle. */
export const START_FAL = 'fal';
export const START_BATTLE = 'battle';

/* Phase 3: favourites per user, hashtags listed by /tags. */
export const FAV_MAX = 500;
export const TAGS_TOP = 20;

/* Phase 2 settings (changed in the admin panel, stored in kv): defaults and limits. */
export const SETTINGS = {
  moderation: { key: 'set:moderation', def: 1, min: 0, max: 1 },
  trust: { key: 'set:trust', def: 5, min: 0, max: 100 },
  hide: { key: 'set:hide', def: 3, min: 0, max: 50 },
  join: { key: 'set:join', def: 1, min: 0, max: 1 },
  likebtn: { key: 'set:likebtn', def: 1, min: 0, max: 1 },
  motd: { key: 'set:motd', def: 1, min: 0, max: 1 },
  ai: { key: 'set:ai', def: 1, min: 0, max: 1 },
  /* Phase 7: memes a non-member may send through inline mode before forced join applies (0 = join
     first, as before); uploading always needs the join. The owner's daily report. */
  joinfree: { key: 'set:joinfree', def: 10, min: 0, max: 100, step: 5 },
  digest: { key: 'set:digest', def: 1, min: 0, max: 1 },
  /* Phase 8: the daily meme battle in the channel and the private chat. */
  battle: { key: 'set:battle', def: 1, min: 0, max: 1 },
};

/* Reports: reasons a user can pick, and how many reports one user may file per day. */
export const REPORT_REASONS = ['nsfw', 'hate', 'spam', 'other'];
export const REPORTS_PER_DAY = 10;

/* Forced join: at most this many channels; a positive check is cached JOIN_CACHE seconds, a
   negative one JOIN_NEG_CACHE seconds (inline queries arrive per keystroke). */
export const MAX_CHANNELS = 5;
export const JOIN_CACHE = 600;
export const JOIN_NEG_CACHE = 15;

/* Broadcast: messages per button press, and per other update while one is running. */
export const BROADCAST_BATCH = 25;
export const BROADCAST_SIDE = 5;

/* Admins are told about waiting memes / new reports at most this often. */
export const NOTIFY_EVERY = 1800;

/* A banned user is told so at most this often (otherwise silence). */
export const BAN_NOTICE_EVERY = 86400;

/* Admin panel lists. */
export const ADMIN_PAGE = 8;

/* Phase 4: ranking score = uses + LIKE_WEIGHT × likes (memes.score, kept up to date). */
export const LIKE_WEIGHT = 3;

/* Leaderboards: the top N memes and uploaders of a week (Saturday to Friday, Tehran time). */
export const LB_TOP = 5;

/* Meme of the day: posted by the first update after MOTD_HOUR (Tehran) — there is no scheduler —
   tried at most every MOTD_RETRY seconds, never the same meme twice within MOTD_NO_REPEAT days. */
export const MOTD_HOUR = 12;
export const MOTD_RETRY = 1800;
export const MOTD_NO_REPEAT = 30;

/* Per-day and per-week counters are kept this long, then pruned (when the meme of the day posts). */
export const KEEP_DAYS = 14;
export const KEEP_WEEKS = 12;

/* Phase 5: staff roles below the owner. */
export const ROLE_ADMIN = 'admin';
export const ROLE_MOD = 'mod';

/* Phase 5 stats. Inline queries arrive per keystroke, so a query is counted once the user moves
   on: when they send a result, or when their next query is not a continuation of it (typing on,
   or deleting back) within SEARCH_SETTLE seconds. */
export const SEARCH_SETTLE = 30;
export const STATS_TOP = 20;
export const KEEP_SEARCH_DAYS = 60;
export const KEEP_STAT_DAYS = 400;

/* Phase 6: AI (Google Gemini, free tier). One call per upload, on a small image; the key is kept in
   the database (owner command /aikey), never in code. At most AI_DAILY calls per Tehran day (free
   tier quotas); after a 429 the bot pauses AI for AI_PAUSE seconds. Uploads always work without AI. */
export const AI_MODEL = 'gemini-3.5-flash-lite';
export const AI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const AI_DAILY = 500;
export const AI_PAUSE = 3600;
export const AI_IMG_MAX = 800;
export const AI_MAX_BYTES = 1500000;
export const AI_SUGGEST = 8;
export const AI_OCR_MAX = 500;
export const AI_OCR_WORDS = 20;
/* Phase 7: voice messages and short videos are sent whole, so the AI hears what is said (and sees
   the video); larger ones fall back to the thumbnail. Words spoken and Finglish spellings are
   indexed too. 429s: Google's per-minute limit pauses AI for the delay Google asks for (at most
   AI_RPM_PAUSE_MAX), the daily one for AI_PAUSE. Old memes are analysed AI_BACKFILL_BATCH at a time. */
export const AI_VOICE_MAX = 2000000;
export const AI_VIDEO_MAX = 4000000;
export const AI_VIDEO_SECONDS = 90;
export const AI_SPEECH_MAX = 500;
export const AI_SPEECH_WORDS = 30;
export const AI_ALT_MAX = 6;
export const AI_RPM_PAUSE_MAX = 300;
export const AI_BACKFILL_BATCH = 2;

/* Phase 7: bulk upload (owner and admins): the mode ends by itself after BULK_TTL seconds; a meme
   without keywords waits BULK_WAIT seconds for a reply with them. */
export const BULK_TTL = 6 * 3600;
export const BULK_WAIT = 86400;

/* Phase 7: invites — each invited user adds REF_BONUS uploads a day, at most REF_BONUS_MAX. */
export const REF_BONUS = 2;
export const REF_BONUS_MAX = 20;
export const REF_TOP = 10;

/* Phase 7: meme requests — open ones are listed for REQ_DAYS days, REQ_OPEN_MAX per user. */
export const REQ_MAX_CHARS = 80;
export const REQ_OPEN_MAX = 3;
export const REQ_DAYS = 30;
export const REQ_PAGE = 8;
export const REQ_CLAIM = 3600;

/* Phase 7: synonyms (admin panel) and random memes. */
export const SYN_MAX_GROUP = 8;
export const SYN_LIST = 30;
export const RANDOM_INLINE = 20;

/* Phase 7: the owner's daily report, sent by the first update after DIGEST_HOUR (Tehran). */
export const DIGEST_HOUR = 9;

/* Phase 8: each user's own AI allowance a day (the meme fortune's reading, the smart finder, meme
   stories, caption ideas); staff have none. A group may ask the AI AI_GROUP_DAILY times a day. */
export const AI_USER_DAILY = 15;
export const AI_GROUP_DAILY = 30;

/* Phase 8: the smart finder ("describe the situation"): at most FIND_CANDIDATES memes go to the AI
   to choose from, FIND_SHOW are shown; the mode waits FIND_TTL seconds for the description. */
export const FIND_CANDIDATES = 15;
export const FIND_SHOW = 3;
export const FIND_TTL = 600;

/* Phase 8: groups — at most one /meme every GROUP_COOLDOWN seconds per group; the daily meme goes
   to GROUP_DAILY_BATCH groups per update after MOTD_HOUR. */
export const GROUP_COOLDOWN = 3;
export const GROUP_DAILY_BATCH = 10;

/* Phase 8: battles start with the first update after BATTLE_HOUR (Tehran); a meme is not in a
   battle again for BATTLE_NO_REPEAT days. The winner's uploader gets BATTLE_XP. */
export const BATTLE_HOUR = 17;
export const BATTLE_NO_REPEAT = 14;
export const BATTLE_XP = 10;

/* Phase 8: experience points and levels (thresholds; names in the locales as level.<i>). */
export const LEVELS = [0, 20, 100, 300, 1000, 3000];
export const XP = { use: 1, like: 3, public: 5, request: 5, battle: BATTLE_XP, challenge: 20 };
export const MILESTONES = [10, 50, 100, 500, 1000, 5000];

/* Phase 8: keyword alerts — words per user, alerts per user a day. */
export const ALERT_WORDS = 5;
export const ALERT_DAILY = 5;
export const ALERT_BATCH = 30;

/* Phase 8: the Hafez meme fortune: Yalda (30 Azar) is celebrated with a channel post after YALDA_HOUR. */
export const YALDA_HOUR = 18;

/* Phase 8: personal sticker pack — at most PACK_STEP stickers per press (Telegram: 120 per set). */
export const PACK_STEP = 30;
export const PACK_MAX = 120;

/* Phase 8: the meme maker (Mini App): the largest image it may save, base64 characters. */
export const MAKER_MAX_B64 = 1400000;
