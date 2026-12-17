// This bot's settings. The core (lib/core/) reads these names, so keep all of them.

/** Owners by numeric Telegram id (never by username). The first one gets the bot's warnings. */
export const OWNERS = [5557901897];

/** 'fa' or 'en' for users who haven't picked a language, or 'auto' (from their Telegram language). */
export const DEFAULT_LANG = 'fa';

/** The owner's own forced-join channels (the mother bot's central channels come on top). */
export const MAX_CHANNELS = 10;

/** A pending "send me ..." prompt older than this is dropped, so a stale one can't swallow a message. */
export const STATE_TTL_SEC = 30 * 60;

/** Users per "▶️ next batch" press of a broadcast (well under Telegram's ~30 messages a second). */
export const BROADCAST_BATCH = 25;
