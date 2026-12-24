// The laws of life, all in one file. Phase 0 values: a laboratory, not the real game. Once a planet has started
// (phase 2), every change here is written down with its date in docs/.
export const MIN = 60;
export const HOUR = 3600;
export const DAY = 86400;

/** Children one creature may have. */
export const MAX_CHILDREN = 3;

/** First cells a planet may have in phase 0 (only the owner makes them). */
export const MAX_CELLS = 60;

/** A life: base seconds without any touch, seconds per touch, and the most it can ever reach. */
const LIFE = { base: DAY, touch: 12 * HOUR, cap: 7 * DAY };
const QUICK = { base: 5 * MIN, touch: MIN, cap: 10 * MIN };

/**
 * Phase 0 experiments: the first cells the owner is offered. Index = life_creatures.kind; 0 is a child.
 * The owner sends 1 to a private chat, 2 to a group, 3 to a channel, 4 anywhere to watch a death, and 5 to
 * forward and then delete. The bot never learns where they really went.
 */
export const KINDS = [LIFE, LIFE, LIFE, LIFE, QUICK, LIFE];

/** Phase 0: when each first cell's message is edited to see whether Telegram still allows it. */
export const PROBES = [
  { label: '1h', after: HOUR },
  { label: '24h', after: DAY },
  { label: '49h', after: 49 * HOUR },
  { label: '7d', after: 7 * DAY + 10 * MIN },
];

/** Edits one speed test tries. */
export const SPEED_EDITS = 25;

/** Messages redrawn per background run, and on the side of another update. */
export const TICK_BATCH = 15;
export const SIDE_BATCH = 2;

/** The background task looks again at least this often while something is waiting. */
export const TICK_MAX_SEC = HOUR;
