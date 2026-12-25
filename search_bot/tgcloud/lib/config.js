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

// ---------- Wanger Search ----------

/** The private sync channel of the three copies (-100…). 0 = the owner sets it in the bot with /sync <id>. */
export const SYNC_CHAT = 0;

export const PAGE = 5; // results per page
export const SUBMITS_PER_DAY = 3;
export const REPORTS_PER_DAY = 5;
export const SEARCHES_PER_MINUTE = 20;
export const REPORTS_TO_HIDE = 3; // reports by different people that hide an entry until the owner looks
export const UNFAIR_LIMIT = 3; // after this many refused "dangerous" reports, one person's report hides nothing
export const CODE_TTL_SEC = 30 * 60; // an ownership code
export const POPULAR_MIN = 5; // people who must have searched a phrase before it is shown to anyone
export const SMALL_MAX = 1000; // members of a "small" channel
export const MEDIUM_MAX = 20000;
export const READY_TOTAL = 300; // approved Persian entries before the bot drops "beta"
export const READY_PER_CAT = 10;
export const RECHECK_SEC = 14 * 86400; // each entry is looked at again this often
export const HEALTH_EVERY_SEC = 900; // a round of checks
export const HEALTH_BATCH = 12;
export const BULK_MAX = 25; // usernames per bulk message
export const MAX_SAVED = 200;
export const MAX_LISTS = 10;
export const MAX_LIST_ITEMS = 30;
export const MAX_ALERTS = 10;

/** "From the Wanger family": shown only on their own page, never in the results by themselves. */
export const FAMILY = [
  ['Wanger Media', 'Wanger_mediabot'], ['Wanger Music', 'Wange_Musicbot'], ['Wanger Chaos', 'Wanger_Chaosbot'], ['Wanger Motion', 'Wanger_Motionbot'],
  ['Wanger Shadow', 'Wanger_Shadowbot'], ['Wanger Game', 'Wanger_gamebot'], ['Wanger Aegis', 'Wanger_Aegisbot'], ['Wanger X', 'Wanger_xbot'], ['Wanger To-do', 'Wanger_todolistbot'],
];
