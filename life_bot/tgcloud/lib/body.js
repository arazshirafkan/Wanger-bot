// What a creature looks like: the text and buttons of its message, made only from its row and the time.
// Phase 0 has one fixed body; genes come in phase 1. The body is <pre> with ASCII only, and its first character
// is never a space (Telegram trims the start of a message, which would break the first line).
import { t } from './core/i18n.js';
import { esc, num } from './core/text.js';
import { DAY, HOUR, MIN, PROBES } from './rules.js';

const BABY = [
  '.---.',
  '|o o|',
  "'---'",
];
const ADULT = [
  'o     o',
  ' \\   /',
  ' .---.',
  '( o o )',
  '(  ~  )',
  " '---'",
  '  / \\',
];
const OLD = [
  'o     .',
  ' \\   /',
  ' .---.',
  '( - - )',
  '(  _  )',
  " '---'",
  '  | |',
];
const FOSSIL = [
  '. . . . .',
  ':  ___  :',
  ': (x x) :',
  ':  |||  :',
  "' ' ' ' '",
];

export const BODIES = { baby: BABY, adult: ADULT, old: OLD, fossil: FOSSIL };

export const pre = (lines) => `<pre>${esc(lines.join('\n'))}</pre>`;

/** 'baby' for the first tenth of its present life, 'old' for the last fifth, 'fossil' after it. */
export function stageOf(cr, now) {
  if (now >= cr.diesAt) return 'fossil';
  const life = cr.diesAt - cr.bornAt;
  if (now < cr.bornAt + Math.floor(life / 10)) return 'baby';
  if (now >= cr.diesAt - Math.floor(life / 5)) return 'old';
  return 'adult';
}

/** Remaining time in coarse steps, so that a quiet message is edited rarely: what to show, and until when. */
export function leftSteps(left) {
  const step = left > 2 * DAY ? DAY : left > 6 * HOUR ? 6 * HOUR : left > HOUR ? HOUR : left > 10 * MIN ? 10 * MIN : 5 * MIN;
  const n = Math.ceil(left / step);
  return { shown: n * step, lasts: left - (n - 1) * step };
}

/** A length of time in one unit: "3 d", "6 h", "20 min". */
export function span(lang, sec) {
  if (sec >= 2 * DAY) return t(lang, 'span_d', { n: num(lang, Math.floor(sec / DAY)) });
  if (sec >= HOUR) return t(lang, 'span_h', { n: num(lang, Math.floor(sec / HOUR)) });
  return t(lang, 'span_m', { n: num(lang, Math.max(1, Math.floor(sec / MIN))) });
}

/** { text, kb, nextAt }: the message now, and when it will look different by itself (null = never again). */
export function render(cr, now, childQuery) {
  const { lang } = cr;
  const stage = stageOf(cr, now);
  const marks = PROBES.filter((p, i) => cr.probed & (1 << i)).map((p) => p.label);
  const lab = marks.length ? `\n🔬 ${marks.join(' · ')}` : '';
  if (stage === 'fossil') {
    const line = t(lang, 'line_fossil', { gen: num(lang, cr.gen), age: span(lang, cr.diesAt - cr.bornAt), n: num(lang, cr.kids) });
    return { text: `${pre(FOSSIL)}\n${line}${lab}`, kb: [[{ text: t(lang, 'btn_fossil'), callback_data: 'f' }]], nextAt: null };
  }
  const left = leftSteps(cr.diesAt - now);
  const life = cr.diesAt - cr.bornAt;
  const turns = [cr.bornAt + Math.floor(life / 10), cr.diesAt - Math.floor(life / 5), cr.diesAt, now + left.lasts];
  const line = t(lang, 'line_alive', { gen: num(lang, cr.gen), age: span(lang, now - cr.bornAt), left: span(lang, left.shown) });
  return {
    text: `${pre(BODIES[stage])}\n${line}${lab}`,
    kb: [[{ text: t(lang, 'btn_touch'), callback_data: 't' }], [{ text: t(lang, 'btn_send'), switch_inline_query: childQuery }]],
    nextAt: Math.min(...turns.filter((x) => x > now)),
  };
}
