// This bot's settings. The core (lib/core/) reads these names, so keep all of them.

/** Owners by numeric Telegram id (never by username). The first one gets the bot's warnings. */
export const OWNERS = [5557901897];

/**
 * The language of users who haven't picked one: 'auto' (their Telegram language, if it is one of the 13)
 * or a language code ('fa', 'en', 'ru', ...). FALLBACK_LANG is used when 'auto' finds none.
 */
export const DEFAULT_LANG = 'auto';
export const FALLBACK_LANG = 'en';

/** The owner's own forced-join channels (the mother bot's central channels come on top). */
export const MAX_CHANNELS = 10;

/** A pending "send me ..." prompt older than this is dropped, so a stale one can't swallow a message. */
export const STATE_TTL_SEC = 30 * 60;

/** Users per "▶️ next batch" press of a broadcast (well under Telegram's ~30 messages a second). */
export const BROADCAST_BATCH = 25;

// ---------- the travelers ----------

export const MIN = 60;
export const HOUR = 3600;
export const DAY = 86400;

/** Joining: people a group needs (Telegram counts other bots too), openers, and how long it waits outside. */
export const MIN_MEMBERS = 5;
export const NEED_OPEN = 3;
export const KNOCK_SEC = 2 * HOUR;
/** How long a visit lasts, by the number of lit groups of that language. */
export const STAY = [{ over: 100, sec: 6 * HOUR }, { over: 30, sec: 12 * HOUR }, { over: 0, sec: 24 * HOUR }];
/** Stage number -> the share of the stay after which it comes (1 is the knock, 8 the letter). */
export const STAGE_AT = { 2: 0, 3: 0.08, 4: 0.25, 5: 0.45, 6: 0.55, 7: 0.85, 8: 1 };
/** Between two groups the traveler is on the road at least this long. */
export const ROAD_SEC = HOUR;
/** Groups whose turn is within this time are told, and keep their place. */
export const NOTICE_SEC = 24 * HOUR;
/** Coming back: normally after REVISIT_SEC; sooner only if nobody else waits, never before REVISIT_MIN_SEC. */
export const REVISIT_SEC = 30 * DAY;
export const REVISIT_MIN_SEC = 7 * DAY;
/** Nobody opened: the place is kept once, and the traveler tries again after this. */
export const RETRY_SEC = 12 * HOUR;
/** The traveler knocks between these local hours. */
export const DAY_FROM = 9;
export const DAY_TO = 22;
/** Local time to start from, minutes from UTC, by language; the group's admins correct it in /settings. */
export const OFFSETS = { ru: 180, en: 0, fa: 210, ar: 180, zh: 480, uz: 300, es: 60, uk: 120, fr: 60, id: 420, de: 60, pt: -180, tr: 180 };

/** Keepsakes. */
export const ITEM_MAX = 200;
export const PROPOSALS = 5;
export const BAG_SIZE = 12;
export const CARDS_PER_WEEK = 2;
export const REVIEW_NOTE_SEC = 6 * HOUR;
export const FREEZE_AFTER_CLEARED = 3; // reports that stop a keepsake the owner already kept once

/** A frame isn't used again within this many visits of the same traveler. */
export const FRESH_VISITS = 10;

/** The clock: due steps done per update, and per tick of the outside clock. */
export const CLOCK_STEPS = 3;
export const TICK_STEPS = 40;

/** The story. */
export const SEASON_DAYS = 90;
export const CHAPTER_DAYS = 30;
export const SEASON_LANGS = 5; // it starts when this many languages have lit groups
export const SHARD_CHANCE = 1 / 3;
export const COUNT_DAY = 75; // the third riddle's numbers are taken on this day
export const SOLVE_GROUPS = 5; // a riddle counts for the ending when this many groups ...
export const SOLVE_LANGS = 3; // ... of this many languages solved it

/** Gemini (optional; the key is set in /desk and lives only in the database). */
export const AI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const AI_MODEL = 'gemini-3.5-flash-lite';
export const AI_DAILY = 200;
export const AI_PAUSE_SEC = HOUR;

/** The main copy: how long a read of the register is trusted, and how long a new main copy waits. */
export const ROLE_TTL_SEC = 5 * MIN;
export const ROLE_WAIT_SEC = 10 * MIN;
