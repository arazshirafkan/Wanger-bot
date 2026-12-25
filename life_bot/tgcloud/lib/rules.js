// The laws of life, all in one file. Once a planet is open, every change of a number here is written down with
// its date in docs/LAWS.md: it changes evolution for everything alive.
export const MIN = 60;
export const HOUR = 3600;
export const DAY = 86400;

// ---------- birth ----------
export const LITTER = 3; // children offered at once; the sender's choice is the selection
export const EGG_SEC = 48 * HOUR; // an egg nobody opens dies after this and counts for nothing
export const PER_PARENT = 3; // children one person may send from one parent
export const PER_DAY = 20; // births per person and day (UTC)

// ---------- heredity ----------
export const RATE_MIN = 0.02; // chance per gene and birth, by the mutation gene
export const RATE_MAX = 0.15;
export const STEP_MAX = 6; // an ordinary mutation moves a gene (0-35) by 1..6
export const BIG_CHANCE = 1 / 200; // a big mutation gives several genes any value at all
export const BIG_GENES = 4;

// ---------- behaviour, from genes in 0..1 ----------
// Nothing is free: a long possible life costs children, and strong touches cost life without touches.
export function behaviour({ life, energy, brood }) {
  return {
    cap: Math.round((2 + 12 * life * (1 - 0.5 * brood)) * DAY), // no touch takes it past this: 2-14 days
    brood: 2 + Math.round(6 * brood * (1 - 0.5 * life)), // children it may have: 2-8
    touch: Math.round(6 + 18 * energy) * HOUR, // life per touch: 6-24 h
    base: Math.round(36 - 20 * energy) * HOUR, // life without any further touch: 36-16 h
  };
}
export const SLEEP_HOURS = 8; // it sleeps this long every day; the gene decides when
export const SLEEP_TOUCH = 0.5; // a touch in its sleep gives half

// ---------- species ----------
export const SPECIES_DISTANCE = 3; // genome distance from the species' first specimen (genome.js distance())
export const SPECIES_MEMBERS = 20; // hatched members a new branch needs
export const SPECIES_PEOPLE = 10; // with this many different people

// ---------- history ----------
export const KIN_DEPTH = 200; // ancestors that count a new descendant
export const NEWS_KIN = 1000; // the descendant worth a message
export const NEWS_EVERY_SEC = 7 * DAY;

// ---------- running ----------
export const TICK_BATCH = 24; // messages redrawn per background run
export const SIDE_BATCH = 2; // and on the side of another update
export const PARALLEL = 4;
export const TICK_MAX_SEC = HOUR;
export const THRIFTY_ABOVE = 40000; // living creatures above which messages change only when a stage changes
export const PACK_AFTER_SEC = 30 * DAY; // the dead are packed after this (their tree stays whole)
export const PACK_BATCH = 40;

// ---------- the owner's lab (docs/PHASE0.md): outside the tree, the species and every statistic ----------
const LIFE = { base: DAY, cap: 7 * DAY };
/** Index = life_creatures.lab. 4 is the quick death; 9 is a child of a lab creature. */
export const LAB = { 1: LIFE, 2: LIFE, 3: LIFE, 4: { base: 5 * MIN, cap: 10 * MIN }, 5: LIFE, 9: LIFE };
export const LAB_KINDS = [1, 2, 3, 4, 5];
export const PROBES = [
  { label: '1h', after: HOUR },
  { label: '24h', after: DAY },
  { label: '49h', after: 49 * HOUR },
  { label: '7d', after: 7 * DAY + 10 * MIN },
];
export const SPEED_EDITS = 25;
