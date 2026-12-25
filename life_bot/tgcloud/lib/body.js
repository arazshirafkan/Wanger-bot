// What a creature looks like: genes + age -> lines of text. Pure. Everything is ASCII inside <pre>, which keeps
// its columns on Android, iOS and desktop and is always laid out left to right. The first line is a bit of sky
// that never starts with a space: Telegram trims the start of a message, which would break the first line.
// The parts hold no digits, no letters but o O u v w x z, no crosses and no lightning, so no two of them can
// spell a word or draw a hate symbol; the owner can also forbid a look (planet.js).
import { t } from './core/i18n.js';
import { esc, num } from './core/text.js';
import { look, sleep } from './genome.js';
import { DAY, EGG_SEC, HOUR, MIN, PROBES } from './rules.js';

const EYES = ['o', 'O', '@', '*', '^', '.', 'u', '"', '~'];
const MOUTHS = [' _ ', ' ~ ', '\\_/', '._.', ' w ', ' v ', '===', ' ^ ', "'-'"];
// top left, top, top right, left, right, bottom left, bottom, bottom right
const SHAPES = ['.-.()\'-\'', '+-+||+-+', '.~.{}\'~\'', '/-\\<>\\-/', '._.||\'_\'', ',~,)(\'~\'', '/"\\()\\_/', '.=.[]\'=\'', '.:.::\':\''];
const PATTERNS = ['', '. ', ': ', '~', '" ', '=', '/ ', '* ', '- '];
// two rows above the body: [tips, stems]; a space = nothing there
const HORNS = [['', ''], ['', '\\/'], ['oo', '\\/'], ['', '||'], ['**', '||'], ['', '^^'], ['..', '\\/'], ['~~', '||'], ['', '""']];
const LEGS = ['', '/\\', '||', '^^', '~', '|', 'vv', '""', '_'];
const SKY = { day: ['.', "'"], night: ['z', 'z'], stone: [':', '.'] };

const center = (s, w) => {
  const left = Math.floor((w - s.length) / 2);
  return ' '.repeat(Math.max(0, left)) + s + ' '.repeat(Math.max(0, w - s.length - left));
};
const fill = (unit, w) => (unit ? center(unit.repeat(w).slice(0, unit.length > 1 && w % 2 === 0 ? w - 1 : w).trimEnd(), w) : ' '.repeat(w));
/** Puts one character near each end of a row (the second one may be missing). */
const pair = (w, l, r, inset = 1) => {
  const row = new Array(w).fill(' ');
  if (l) row[inset] = l;
  if (r) row[w - 1 - inset] = r;
  return row.join('');
};
const sky = (kind, w) => {
  const row = new Array(w).fill(' ');
  row[0] = SKY[kind][0];
  row[Math.floor(w / 2) - 1] = SKY[kind][1];
  row[w - 1] = SKY[kind][0];
  return row.join('');
};

/** The drawing: stage is 'egg', 'baby', 'adult', 'old' or 'fossil'. */
export function draw(genome, stage, asleep = false) {
  const g = look(genome);
  const w = [5, 7, 7, 9][g.eyes - 1];
  const full = w + 2;
  const s = SHAPES[g.shape];
  if (stage === 'egg') {
    const inside = PATTERNS[g.pattern];
    return [sky('day', 9), '   .-.   ', `  /${fill(inside, 3)}\\  `, `  \\${fill('_', 3)}/  `].map((r) => r.trimEnd());
  }
  const top = s[0] + s[1].repeat(w) + s[2];
  const row = (inner) => s[3] + inner + s[4];
  const eye = stage === 'fossil' ? 'x' : asleep ? '-' : EYES[g.eye];
  const eyes = new Array(g.eyes).fill(eye);
  if (g.odd === 2 && eye === EYES[g.eye] && g.eyes > 1) eyes[g.eyes - 1] = eye === '.' ? 'o' : '.';
  const mouth = stage === 'fossil' || asleep ? ' _ ' : MOUTHS[g.mouth];
  const lines = [sky(stage === 'fossil' ? 'stone' : asleep ? 'night' : 'day', full)];
  const whole = stage === 'adult' || stage === 'old';
  if (whole) {
    const [tips, stems] = HORNS[g.horns];
    const both = g.odd !== 1;
    if (tips) lines.push(pair(full, tips[0], both ? tips[1] : '', 0));
    if (stems) lines.push(pair(full, stems[0], both ? stems[1] : ''));
  }
  lines.push(top, row(center(eyes.join(' '), w)));
  if (whole && g.pattern) lines.push(row(fill(PATTERNS[g.pattern], w)));
  lines.push(row(center(mouth, w)));
  lines.push(s[5] + (stage === 'old' ? 'v' : s[6]).repeat(w) + s[7]); // the old grow a beard
  if (whole && g.legs) {
    const l = LEGS[g.legs];
    if (l.length === 2) lines.push(pair(full, g.odd === 3 ? '' : l[0], l[1], 2));
    else lines.push(center(fill(`${l} `, w - (g.odd === 3 ? 2 : 0)).trim(), full));
  }
  if (stage === 'fossil') lines.push(fill(': ', full).trimEnd());
  return lines.map((r) => r.trimEnd());
}

export const pre = (lines) => `<pre>${esc(lines.join('\n'))}</pre>`;

/** One line for a list or an inline title: the face alone, like "( o o )". */
export function face(genome) {
  const g = look(genome);
  const s = SHAPES[g.shape];
  return `${s[3]} ${new Array(g.eyes).fill(EYES[g.eye]).join(' ')} ${s[4]}`;
}

// ---------- age ----------

/** 'egg', 'dud' (an egg nobody opened), 'baby', 'adult', 'old' or 'fossil'. */
export function stageOf(cr, now) {
  if (!cr.hatchedAt) return now >= cr.diesAt ? 'dud' : 'egg';
  if (now >= cr.diesAt) return 'fossil';
  const life = cr.diesAt - cr.hatchedAt;
  if (now < cr.hatchedAt + Math.floor(life / 10)) return 'baby';
  if (now >= cr.diesAt - Math.floor(life / 5)) return 'old';
  return 'adult';
}

/** Remaining time in coarse steps, so that a quiet message is edited rarely: what to show, and for how long. */
export function leftSteps(left) {
  const step = left > 2 * DAY ? DAY : left > 12 * HOUR ? 12 * HOUR : left > 3 * HOUR ? 3 * HOUR : left > 10 * MIN ? HOUR : 5 * MIN;
  const n = Math.ceil(left / step);
  return { shown: n * step, lasts: left - (n - 1) * step };
}

/** A length of time in one unit: "3 d", "6 h", "20 min". */
export function span(lang, sec) {
  if (sec >= 2 * DAY) return t(lang, 'span_d', { n: num(lang, Math.floor(sec / DAY)) });
  if (sec >= HOUR) return t(lang, 'span_h', { n: num(lang, Math.floor(sec / HOUR)) });
  return t(lang, 'span_m', { n: num(lang, Math.max(1, Math.floor(sec / MIN))) });
}

const EPITAPHS = 6;

/**
 * { text, kb, nextAt }: the message now, and when it changes by itself (null = never again). `planet`:
 * { query: its signed id, which "send a child" types, me: the bot's username, thrifty: only stage changes are worth an edit }.
 */
export function render(cr, now, planet) {
  const { lang } = cr;
  const stage = stageOf(cr, now);
  const marks = cr.lab ? PROBES.filter((p, i) => cr.probed & (1 << i)).map((p) => p.label) : [];
  const lab = marks.length ? `\n🔬 ${marks.join(' · ')}` : '';
  const what = planet.me ? ` · <a href="https://t.me/${planet.me}?start=what">${t(lang, 'btn_what')}</a>` : '';
  const line = (s) => `\n${s}${what}${lab}`;
  const touch = [{ text: t(lang, 'btn_touch'), callback_data: 't' }];
  if (stage === 'egg') {
    return { text: pre(draw(cr.genome, 'egg')) + line(t(lang, 'line_egg', { gen: num(lang, cr.gen) })), kb: [touch], nextAt: cr.diesAt };
  }
  if (stage === 'dud') {
    return { text: pre(draw(cr.genome, 'egg')) + line(t(lang, 'unborn')), kb: [[{ text: t(lang, 'btn_fossil'), callback_data: 'x' }]], nextAt: null };
  }
  if (stage === 'fossil') {
    const settled = now < cr.diesAt + EGG_SEC ? cr.diesAt + EGG_SEC : null; // its last eggs may still hatch
    const facts = t(lang, 'line_fossil', { gen: num(lang, cr.gen), age: span(lang, cr.diesAt - cr.hatchedAt), n: num(lang, cr.kids) });
    const last = t(lang, `epitaph_${1 + (cr.id % EPITAPHS)}`);
    return { text: `${pre(draw(cr.genome, 'fossil'))}\n${facts}\n<i>${last}</i>${what}${lab}`, kb: [[{ text: t(lang, 'btn_tree'), callback_data: `f:${planet.query}` }]], nextAt: settled };
  }
  const life = cr.diesAt - cr.hatchedAt;
  const left = leftSteps(cr.diesAt - now);
  const nap = sleep(cr.genome, now);
  const quick = cr.lab === 4;
  const turns = [cr.hatchedAt + Math.floor(life / 10), cr.diesAt - Math.floor(life / 5), cr.diesAt];
  if (!planet.thrifty) turns.push(now + left.lasts, quick ? cr.diesAt : nap.until);
  const facts = planet.thrifty
    ? t(lang, 'line_short', { gen: num(lang, cr.gen) })
    : t(lang, 'line_alive', { gen: num(lang, cr.gen), age: span(lang, now - cr.hatchedAt), left: span(lang, left.shown) });
  const kb = [touch];
  if (cr.kids < cr.brood) kb.push([{ text: t(lang, 'btn_send'), switch_inline_query: planet.query }]);
  return {
    text: pre(draw(cr.genome, stage, nap.asleep && !quick && !planet.thrifty)) + line(facts),
    kb,
    nextAt: Math.min(...turns.filter((x) => x > now)),
  };
}
