// Every number of the game in one place. docs/SIMULATION.md says how they were chosen; docs/sim/ plays seasons
// with exactly these. Forces are integers in hundredths (1 force = 100). Pure: never import the sdk here.

export const GAME = {
  // world
  radius: 15, // hexagon of radius 15 = 721 cells
  water: 21, // 721 - 21 = 700 land cells
  sites: 40, // capital sites = most countries in a world
  smallOutside: true, // true: at the start of a world the big countries get the middle, the small ones the safer rim
  lateInside: true, // true: the free sites kept for late joiners are in the middle, not on the rim
  siteGap: 4, // least distance between two capitals
  terrainShare: { forest: 25, mountain: 15, mine: 8 }, // percent of land; the rest is plain
  seasonDays: 28,
  lateJoinDay: 14, // last day a country may join; free sites open for conquest the day after
  scoreDays: 7,
  // force
  forceK: 10, // force = 10 * sqrt(movers)
  moversCap: 100,
  guardEach: 4, // extra force for each of the first guardMovers movers (helps small groups)
  guardMovers: 5,
  // defence
  baseDefence: 5,
  terrainDefence: { plain: 0, forest: 5, mountain: 10, mine: 0 },
  homeland: [], // extra defence of a country's own cells 1, 2, … steps from its capital
  fortDefence: 10,
  fortMax: 2,
  fortCost: 30,
  fortUpkeep: 0, // coins per fort level per day
  siege: true, // an attack that only the walls stopped breaks one fort level
  // limits
  maxCaptures: 6,
  wideFrom: 20, // above this many cells the base defence falls
  widePerCell: 25, // hundredths of force lost per extra cell
  wideFloor: 0, // hundredths; the base defence never goes below this
  startShield: 3,
  revoltShield: 2,
  revoltForce: 10,
  revoltEvery: 5, // days before a country can get the uprising again
  // coins
  workCoins: 2,
  workSqrt: true, // true: work income grows with the square root of the movers, like force
  cellCoins: 1,
  mineCoins: 3,
  coinsCap: 0, // 0 = no cap on the treasury
  startCoins: 0,
  lateCoins: 20,
  pactDays: 3,
  traitorDays: 7,
};

// ---------- the world around the battle ----------
export const DAY_CUT = 17 * 3600 + 30 * 60; // a game day ends at 17:30 UTC (21:00 in Tehran)
export const MIN_CITIZENS = 5; // to found a country
export const SWITCH_WAIT_DAYS = 3; // no moves for this long after changing country
export const SWITCH_EVERY_DAYS = 28; // one change of country per season
export const AWAY_SEC = 48 * 3600; // a removed bot may come back within this time
export const OPEN_AT = 12; // countries in the queue that open a new world at once
export const OPEN_MIN = 4; // ... or this many, once the oldest has waited OPEN_WAIT_SEC
export const OPEN_WAIT_SEC = 3 * 86400;
export const SPARE_SITES = 6; // middle sites kept for late joiners when a world opens
export const NAME_MAX = 24;
export const MAX_COMMANDERS = 3;
export const MAX_PACTS = 3;
export const MAX_TARGETS = 3;

/** The number of the game day a moment (unix seconds) belongs to. */
export const dayOf = (sec) => Math.floor((sec - DAY_CUT) / 86400);
/** The moment a game day ends. */
export const endOf = (day) => (day + 1) * 86400 + DAY_CUT;

export const COLORS = ['🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫', '⬛️'];
/** One for each country of a world at most. */
export const EMBLEMS = ['🦁', '🐺', '🦅', '🐻', '🦊', '🐯', '🦌', '🐗', '🦉', '🐢', '🐬', '🦈', '🐙', '🦂', '🐝', '🦋', '🐉', '🦄', '🐘', '🦏', '🐫', '🦍', '🐧', '🦜',
  '🦚', '🦩', '🐸', '🦎', '🐍', '🦇', '🐌', '🦔', '🦦', '🦥', '🐿', '🦘', '🐊', '🦑', '🦞', '🦀', '🐓', '🦢'];
