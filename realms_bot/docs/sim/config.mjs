// Every number of the game in one place. SPEC = the owner's first numbers; GAME = SPEC with what the
// simulation changed (../SIMULATION.md says why). In phase 1-2 GAME becomes tgcloud/lib/rules.js.
// Forces are integers in hundredths (1 force = 100), so the same moves give the same map on any machine.

export const SPEC = {
  // world
  radius: 15, // hexagon of radius 15 = 721 cells
  water: 21, // 721 - 21 = 700 land cells
  sites: 40, // capital sites = most countries in a world
  smallOutside: false, // true: at the start of a world the big countries get the middle, the small ones the safer rim
  lateInside: false, // true: the free sites kept for late joiners are in the middle, not on the rim
  siteGap: 4, // least distance between two capitals
  terrainShare: { forest: 25, mountain: 15, mine: 8 }, // percent of land; the rest is plain
  seasonDays: 28,
  lateJoinDay: 14, // last day a country may join; free sites open for conquest the day after
  scoreDays: 7,
  // force
  forceK: 10, // force = 10 * sqrt(movers)
  moversCap: 100,
  guardEach: 0, // extra force for each of the first guardMovers movers (helps small groups)
  guardMovers: 5,
  // defence
  baseDefence: 5,
  terrainDefence: { plain: 0, forest: 5, mountain: 10, mine: 0 },
  homeland: [], // extra defence of a country's own cells 1, 2, … steps from its capital
  fortDefence: 10,
  fortMax: 2,
  fortCost: 20,
  fortUpkeep: 0, // coins per fort level per day
  siege: false, // an attack that only the walls stopped breaks one fort level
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
  workSqrt: false, // true: work income grows with the square root of the movers, like force
  cellCoins: 1,
  mineCoins: 3,
  coinsCap: 0, // 0 = no cap on the treasury
  startCoins: 0,
  lateCoins: 20,
  pactDays: 3,
  traitorDays: 7,
};

export const GAME = {
  ...SPEC,
  lateInside: true, // late joiners on the rim did better than those who came on time
  smallOutside: true, // the rim has fewer enemies: worth about 8 places of 40
  workSqrt: true, // was 2 coins a person: a big group could build 10+ walls a day
  siege: true, // without it walls only pile up and the map freezes
  fortCost: 30, // was 20
  guardEach: 4, // the first 5 movers bring 4 extra force each
};
