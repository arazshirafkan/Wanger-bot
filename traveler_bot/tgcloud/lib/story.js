// The big story, one season at a time (docs/STORY.md). Riddles are drawn when a season starts and live only
// in the database, so the public repository doesn't hold the answers: 1) the order in which the 13 left the
// house, 2) the picture its footprints draw, 3) how many doors opened this season (real numbers).
import { kvClaim, kvGet, kvSet } from './core/store.js';
import { num } from './core/text.js';
import { db, n, nowSec, parse, sql, t, tally, vote } from './base.js';
import { CHAPTER_DAYS, COUNT_DAY, DAY, HOUR, SEASON_DAYS, SEASON_LANGS, SHARD_CHANCE, SOLVE_GROUPS, SOLVE_LANGS } from './config.js';
import { LANGS } from './core/i18n.js';
import { voice } from './voices.js';

/** Four pictures of 13 squares each on a 5x5 map. */
export const SHAPES = {
  '🏠': ['..#..', '.###.', '#####', '#...#', '#...#'],
  '🔑': ['.###.', '.#.#.', '.###.', '..#..', '.####'],
  '⛵': ['..#..', '..##.', '..##.', '#####', '.###.'],
  '🌳': ['.###.', '#####', '.###.', '..#..', '..#..'],
};
export const cellsOf = (shape) => SHAPES[shape].flatMap((row, r) => [...row].map((x, c) => (x === '#' ? [r + 1, c + 1] : null)).filter(Boolean));

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const season = async () => parse(await kvGet('tv_season'), null);
const save = (s) => kvSet('tv_season', JSON.stringify(s));
export const dayOf = (s) => Math.floor((nowSec() - s.start) / DAY) + 1;
export const chapterOf = (s) => Math.min(3, Math.ceil(dayOf(s) / CHAPTER_DAYS));

async function opensNow() {
  const out = {};
  for (const r of await db.all(sql`SELECT lang, opens FROM tv_travelers LIMIT 13`)) out[r.lang] = n(r.opens);
  return out;
}

/** Starts, counts and ends seasons; called by the clock, does something at most once an hour. */
export async function tick() {
  if (!(await kvClaim('tv_story_at', HOUR))) return;
  const s = await season();
  const now = nowSec();
  if (!s || (s.end && now > s.endedAt + 14 * DAY)) {
    const r = await db.get(sql`SELECT count(DISTINCT lang) AS c FROM tv_groups WHERE active = 1 AND lamp IN ('on', 'called')`);
    if (n(r.c) < SEASON_LANGS) return;
    const names = Object.keys(SHAPES);
    await save({ n: s ? s.n + 1 : 1, start: now, order: shuffle(LANGS), shape: names[Math.floor(Math.random() * names.length)], cells: shuffle([...Array(13).keys()]), base: await opensNow() });
    return;
  }
  if (s.end) return;
  if (!s.count && dayOf(s) >= COUNT_DAY) {
    const opens = await opensNow();
    const count = {};
    let small = 0;
    for (const lang of LANGS) {
      count[lang] = Math.max(0, n(opens[lang]) - n(s.base[lang]));
      if (count[lang] < 5) { // too few to say without pointing at a group: counted with the biggest one
        small += count[lang];
        count[lang] = 0;
      }
    }
    const big = LANGS.reduce((a, b) => (count[b] > count[a] ? b : a));
    count[big] += small;
    await save({ ...s, count, total: Object.values(count).reduce((a, b) => a + b, 0) });
    return;
  }
  if (dayOf(s) > SEASON_DAYS) {
    let solved = 0;
    for (const ch of [1, 2, 3]) {
      const r = await db.get(sql`SELECT count(*) AS c, count(DISTINCT lang) AS l FROM tv_solves WHERE k = ${`${s.n}:${ch}`} AND solved = 1`);
      if (n(r.c) >= SOLVE_GROUPS && n(r.l) >= SOLVE_LANGS) solved += 1;
    }
    const v = await tally(`s:${s.n}:end`);
    const end = solved === 3 ? (n(v.home) > n(v.lamps) ? 'end_home' : 'end_lamps') : solved === 2 ? 'end_letters' : 'end_steps';
    // "The night of thirteen": no new visits until every stay is over and one whole day passed with everyone on the road.
    if (end === 'end_home') await kvSet('tv_block', String(now + 50 * HOUR));
    await save({ ...s, end, endedAt: now });
  }
}

/** After a season each traveler tells its ending in the story stage for two weeks (once per visit). */
export async function ending() {
  const s = await season();
  return s && s.end && nowSec() >= n(await kvGet('tv_block')) ? s.end : null;
}

const code = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');

/** What `who` wrote for this chapter, in that sibling's own language. */
export function pieceText(s, ch, who) {
  const v = voice(who);
  if (ch === 1) {
    const i = s.order.indexOf(who);
    return i === 0 ? v.s1first : v.s1.replace('{prev}', voice(s.order[i - 1]).name);
  }
  if (ch === 2) {
    const [r, col] = cellsOf(s.shape)[s.cells[LANGS.indexOf(who)]];
    return v.s2.replace('{r}', num(who, r)).replace('{c}', num(who, col));
  }
  return v.s3.replace('{n}', num(who, s.count ? s.count[who] : 0));
}

/** Now and then a visit has a piece by another sibling, one this group doesn't have yet; else null. */
export async function shard(T) {
  const s = await season();
  if (!s || s.end || Math.random() >= SHARD_CHANCE) return null;
  const ch = chapterOf(s);
  if (ch === 3 && !s.count) return null;
  const k = `${s.n}:${ch}`;
  const have = (await db.all(sql`SELECT who FROM tv_notes WHERE gid = ${T.gid} AND k = ${k} LIMIT 13`)).map((r) => r.who);
  const left = LANGS.filter((l) => l !== T.lang && !have.includes(l));
  if (!left.length) return null;
  const who = left[Math.floor(Math.random() * left.length)];
  const id = code();
  await db.run(sql`INSERT OR IGNORE INTO tv_shards (code, k, who, at) VALUES (${id}, ${k}, ${who}, ${nowSec()})`);
  await note(T.gid, k, who);
  return { who, name: voice(who).name, text: pieceText(s, ch, who), code: id };
}
const note = (gid, k, who) => db.run(sql`INSERT OR IGNORE INTO tv_notes (id, gid, k, who) VALUES (${`${gid}:${k}:${who}`}, ${gid}, ${k}, ${who})`);

/** /clue CODE: 'new', 'have' or 'bad'. */
export async function addCode(g, text) {
  const s = await season();
  const id = String(text).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const r = await db.get(sql`SELECT * FROM tv_shards WHERE code = ${id}`);
  if (!r || !s || r.k !== `${s.n}:${chapterOf(s)}`) return 'bad';
  return (await note(g.gid, r.k, r.who)).rowsAffected > 0 ? 'new' : 'have';
}

const btn = (text, data) => ({ text, callback_data: data });

/** The group's notebook: the pieces it has, the riddle, the answer buttons. */
export async function notebook(g) {
  const { lang } = g;
  const s = await season();
  if (!s) return { text: t(lang, 'story_soon') };
  if (s.end) return { text: `${t(lang, 'label_story')}\n\n${voice(lang)[s.end]}` };
  const ch = chapterOf(s);
  const k = `${s.n}:${ch}`;
  const rows = await db.all(sql`SELECT who FROM tv_notes WHERE gid = ${g.gid} AND k = ${k} ORDER BY id LIMIT 13`);
  const lines = rows.map((r) => `🧩 <b>${voice(r.who).name}</b>: ❝ ${pieceText(s, ch, r.who)} ❞`);
  let text = `📓 <b>${t(lang, `riddle${ch}`)}</b>\n${t(lang, 'pieces', { n: num(lang, rows.length), of: num(lang, 13) })}\n\n${lines.join('\n')}`;
  const kb = [];
  const mine = await db.get(sql`SELECT solved FROM tv_solves WHERE id = ${`${g.gid}:${k}`}`);
  if (mine && n(mine.solved)) text += `\n\n${t(lang, 'solved')}`;
  else if (ch === 1) for (let i = 0; i < 13; i += 3) kb.push(LANGS.slice(i, i + 3).map((l) => btn(voice(l).name, `q:1:${l}`)));
  else if (ch === 2) kb.push(Object.keys(SHAPES).map((x, i) => btn(x, `q:2:${i}`)));
  else if (s.count) kb.push(choices(s, g.gid).map((x) => btn(num(lang, x), `q:3:${x}`)));
  if (dayOf(s) > SEASON_DAYS - 7 && g.visits > 0) {
    text += `\n\n${t(lang, 'end_vote')}`;
    kb.push([btn(t(lang, 'btn_home'), 'q:v:home'), btn(t(lang, 'btn_lamps'), 'q:v:lamps')]);
  }
  return { text, kb: kb.length ? kb : null };
}
/** The true total among near ones, in a fixed order for each group. */
function choices(s, gid) {
  const at = gid % 4;
  const step = Math.max(2, Math.round(s.total * 0.07));
  return [0, 1, 2, 3].map((i) => s.total + (i - at) * step).map((x, i) => (x < 0 ? s.total + (i + 4) * step : x));
}

/** An answer button: the text for the presser. One try per group a day. */
export async function answer(g, ch, value, userId) {
  const { lang } = g;
  const s = await season();
  if (!s || s.end) return t(lang, 'closed_toast');
  if (ch === 'v') {
    if (dayOf(s) <= SEASON_DAYS - 7 || !['home', 'lamps'].includes(value)) return t(lang, 'closed_toast');
    await vote(`s:${s.n}:end`, userId, value);
    return t(lang, 'vote_toast');
  }
  if (Number(ch) !== chapterOf(s)) return t(lang, 'closed_toast');
  const k = `${s.n}:${ch}`;
  const right = ch === '1' ? value === s.order[12] : ch === '2' ? Object.keys(SHAPES)[Number(value)] === s.shape : s.count && Number(value) === s.total;
  const now = nowSec();
  const r = await db.run(sql`INSERT INTO tv_solves (id, gid, k, lang, solved, at) VALUES (${`${g.gid}:${k}`}, ${g.gid}, ${k}, ${lang}, ${right ? 1 : 0}, ${now})
    ON CONFLICT(id) DO UPDATE SET solved = excluded.solved, at = excluded.at WHERE tv_solves.solved = 0 AND tv_solves.at <= ${now - 20 * HOUR}`);
  if (!r.rowsAffected) return t(lang, 'try_tomorrow');
  return t(lang, right ? 'solved' : 'wrong');
}
