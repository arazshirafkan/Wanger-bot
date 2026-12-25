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
