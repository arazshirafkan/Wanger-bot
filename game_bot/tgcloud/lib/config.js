/*
 * Settings of this bot. OWNER_ID is checked by numeric id only (never by username).
 * Invitation links open the bot's Main Mini App (BotFather → Bot Settings → Configure Mini App):
 * https://t.me/<bot>?startapp=<payload>. Set APP_SHORT_NAME only if a separate Mini App was created
 * with /newapp under that short name: links then become https://t.me/<bot>/<APP_SHORT_NAME>?startapp=….
 * APP_URL is the address `npx tgcloud push`
 * prints (https://app<id>.tgcloud.ai/): it hosts the inline thumbnails and is the menu button's URL.
 * The own server (server/) sets OWNER_ID and APP_URL from its environment with configure(), so use them
 * inside functions, never while a module loads.
 */
export let OWNER_ID = 5557901897;
export const APP_SHORT_NAME = '';
export let APP_URL = 'https://app8740157051.tgcloud.ai/';
export function configure({ ownerId, appUrl }) {
  if (ownerId) OWNER_ID = ownerId;
  if (appUrl) APP_URL = appUrl;
}

/*
 * Accounts made on the website with Google get ids from here up. A Telegram id has at most 52 significant
 * bits (Bot API), so they never meet; bots' seats have negative ids.
 */
export const WEB_ID_MIN = 4503599627370496;
export const isWebId = (id) => id >= WEB_ID_MIN;

export const DEFAULT_CHANNELS = ['HIDE_i_SEEK', 'Nepenthw_ir', 'wangerBots'];
export const MAX_CHANNELS = 10;
export const JOIN_CACHE_SEC = 8 * 60; /* a passed membership check is trusted this long */
export const WARN_INTERVAL_SEC = 3 * 3600; /* at most one "channel check failed" warning per channel per 3 h */

export const GRACE_SEC = 2; /* turn timers: extra seconds before a timeout counts (clock skew, latency) */
export const MAX_TIMEOUTS = 3; /* consecutive timeouts that forfeit the game */
export const HOKM_BOTS_AFTER_SEC = 60; /* the creator may fill empty Hokm seats with bots after this */
export const RESERVE_TTL = 180; /* an inviter's reserved seat is released if they haven't opened the room by then */
export const ROOM_WAIT_TTL = 2 * 3600; /* a room nobody joined is deleted after this */
export const ROOM_IDLE_TTL = 15 * 60; /* a game where nothing happened for this long is closed */
export const ROOM_KEEP_TTL = 2 * 24 * 3600; /* finished / closed rooms are deleted after this */

export const CHAT_MAX = 200; /* characters in one chat message */
export const CHAT_KEEP = 150; /* messages kept per room */
export const CHAT_PHRASES = 10; /* ready-made phrases: chat_q0 … in lib/i18n */
export const INLINE_PAGE = 20; /* inline results per page (Telegram allows 50) */

export const POINTS = { win: 3, draw: 1 }; /* leaderboard points for multiplayer results */

export const BROADCAST_BATCH = 25; /* messages per batch: Telegram allows about 30 per second */
export const BROADCAST_GAP_MS = 1000; /* at least this long between batches */
export const BROADCAST_BUDGET_MS = 6000; /* stop a batch early after this long */

/* The games played in a room, two or more together. */
export const ROOM_GAMES = [
  'hokm', 'haft', 'bg', 'ludo', 'chess', 'checkers', 'domino', 'sea', 'four', 'mancala', 'yacht', 'mines',
  'reversi', 'dots', 'ttt', 'rps',
  'pasur', 'shelem', 'poker', 'hearts', 'spades', 'gin', 'bluff', 'big2', 'crib', 'truco', 'fish', 'maid',
  'pool', 'darts', 'bowling', 'golf', 'penalty', 'hoops', 'carrom', 'archery', 'tanks', 'arena', 'cups', 'skee', 'slide',
  'letters', 'wordhunt', 'estate', 'realm', 'gems', 'polys', 'go', 'legion',
  'draw', 'trivia', 'bingo', 'blanks', 'island', 'wolf', 'council',
];
/* Solo games played from a seed and replayed by the server (lib/solo.js); their score is the best one, not a sum. */
export const BEST_GAMES = ['fusion', 'tiles', 'bubble', 'burst', 'hop', 'dungeon'];
/* The best known games come first wherever games are listed: this is the first page of inline results. */
const FIRST = ['hokm', 'ttt', 'chess', 'bg', 'codeword', 'ludo', 'haft', 'pool', 'draw', 'shelem', 'poker', 'pasur', 'letters', 'four', 'wolf', 'domino', 'penalty', 'checkers', 'sea', 'bubble'];
/* Every game, in the order they are offered (inline results, home screen, leaderboards). */
export const GAMES = FIRST.concat(ROOM_GAMES.concat(BEST_GAMES).filter((g) => !FIRST.includes(g)));
/* The home screen's filters (a game may be in several). */
export const CATEGORIES = {
  new: ['pool', 'draw', 'shelem', 'poker', 'pasur', 'letters', 'wolf', 'penalty', 'bubble', 'tanks', 'bowling', 'golf', 'gems', 'realm', 'tiles', 'dungeon'],
  card: ['hokm', 'pasur', 'shelem', 'haft', 'poker', 'hearts', 'spades', 'gin', 'bluff', 'big2', 'crib', 'truco', 'fish', 'maid'],
  board: ['chess', 'checkers', 'bg', 'domino', 'reversi', 'mancala', 'ludo', 'dots', 'estate', 'polys', 'go', 'letters'],
  dice: ['bg', 'ludo', 'yacht'],
  quick: ['four', 'mines', 'sea', 'ttt', 'rps', 'dots', 'penalty', 'cups', 'arena', 'wordhunt', 'gems', 'trivia', 'bingo'],
  solo: ['codeword', 'fusion', 'tiles', 'bubble', 'burst', 'hop', 'dungeon'],
  sport: ['pool', 'darts', 'bowling', 'golf', 'penalty', 'hoops', 'carrom', 'archery', 'cups', 'skee', 'slide'],
  battle: ['tanks', 'arena', 'sea', 'chess', 'realm', 'gems', 'legion'],
  word: ['letters', 'wordhunt', 'codeword', 'trivia'],
  party: ['draw', 'trivia', 'blanks', 'bingo', 'island', 'wolf', 'council', 'rps'],
};
/* Seats per room game ([min, max] where a game can start short of full). */
export const GAME_SEATS = {
  hokm: [4, 4], haft: [2, 4], bg: [2, 2], ludo: [2, 4], chess: [2, 2], checkers: [2, 2], domino: [2, 4], sea: [2, 2],
  four: [2, 2], mancala: [2, 2], yacht: [2, 4], mines: [2, 2], reversi: [2, 2], dots: [2, 2], ttt: [2, 2], rps: [2, 2],
  pasur: [2, 4], shelem: [4, 4], poker: [2, 6], hearts: [4, 4], spades: [4, 4], gin: [2, 2], bluff: [2, 6], big2: [2, 4],
  crib: [2, 2], truco: [2, 2], fish: [2, 4], maid: [2, 6],
  pool: [2, 2], darts: [2, 4], bowling: [2, 4], golf: [2, 4], penalty: [2, 2], hoops: [2, 4], carrom: [2, 2], archery: [2, 4], tanks: [2, 4], arena: [2, 4], cups: [2, 2], skee: [2, 4], slide: [2, 2],
  letters: [2, 4], wordhunt: [2, 6], estate: [2, 4], realm: [2, 4], gems: [2, 2], polys: [2, 4], go: [2, 2], legion: [2, 2],
  draw: [2, 8], trivia: [2, 8], bingo: [2, 8], blanks: [3, 8], island: [2, 6], wolf: [5, 8], council: [5, 8],
};
/* One or two letters per game in start payloads: <letter>_<room id>, or the letter alone for solo games. */
export const PAYLOAD_LETTER = {
  ttt: 't', bg: 'b', hokm: 'h', codeword: 'c', fusion: 'f', ludo: 'l', chess: 's', reversi: 'r', dots: 'd', rps: 'p',
  haft: 'e', checkers: 'k', domino: 'n', sea: 'w', four: 'o', mancala: 'm', yacht: 'y', mines: 'x',
  pasur: 'pa', shelem: 'sh', poker: 'po', hearts: 'he', spades: 'sp', gin: 'gi', bluff: 'bl', big2: 'bt', crib: 'cr', truco: 'tr', fish: 'fi', maid: 'ma',
  pool: 'ep', darts: 'da', bowling: 'bo', golf: 'go', penalty: 'pe', hoops: 'hp', carrom: 'ca', archery: 'ar', tanks: 'ta', arena: 'an', cups: 'cu', skee: 'sk', slide: 'sl',
  letters: 'le', wordhunt: 'wh', estate: 'es', realm: 're', gems: 'ge', polys: 'pl', go: 'gg', legion: 'lg',
  draw: 'dw', trivia: 'tv', bingo: 'bn', blanks: 'bk', island: 'is', wolf: 'wf', council: 'cc',
  tiles: 'ti', bubble: 'bu', burst: 'br', hop: 'ho', dungeon: 'du',
};
