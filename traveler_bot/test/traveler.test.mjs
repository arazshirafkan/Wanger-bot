// The travelers' words, the filter and the pure parts of the big story.
import assert from 'node:assert/strict';
import test from 'node:test';
import { LANGS } from '../tgcloud/lib/core/i18n.js';
import { charLength } from '../tgcloud/lib/core/text.js';
import { accept, sentences } from '../tgcloud/lib/ai.js';
import { FRESH_VISITS, ITEM_MAX, OFFSETS } from '../tgcloud/lib/config.js';
import { inTrouble, problem } from '../tgcloud/lib/filter.js';
import { cellsOf, SHAPES } from '../tgcloud/lib/story.js';
import { VOICES } from '../tgcloud/lib/voices.js';

const COUNT = { foods: 12, seats: 9, knock: 11, knock2: 3, opened: 3, host: 11, host2: 3, road: 11, tale: 11, ask: 11, ans2: 2, echo: 2, gift: 11, roadgift: 11, keep: 11, item2: 2, route: 11, letter: 11, shard: 3, moods: 4 };
const SINGLE = ['name', 's1first', 's1', 's2', 's3', 'end_home', 'end_lamps', 'end_letters', 'end_steps'];
/** The placeholders of every line of a category ('' = none). */
const VARS = { knock2: 'days', host2: 'food,seat', ans2: 'a', echo: 'a', item2: 'i', shard: 'who', s1: 'prev', s2: 'c,r', s3: 'n' };
const vars = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');
const most = (list) => Math.max(...list.map(sentences));

test('13 travelers, each with every category, in its own words', () => {
  assert.deepEqual(Object.keys(VOICES).sort(), [...LANGS].sort());
  assert.equal(new Set(LANGS.map((l) => VOICES[l].name)).size, 13);
  for (const lang of LANGS) {
    const v = VOICES[lang];
    assert.deepEqual(Object.keys(v).sort(), [...Object.keys(COUNT), ...SINGLE, 'way'].sort(), lang);
    for (const [cat, n] of Object.entries(COUNT)) {
      assert.ok(v[cat].length >= n, `${lang}.${cat}: ${v[cat].length}`);
      assert.equal(new Set(v[cat]).size, v[cat].length, `${lang}.${cat} repeats a line`);
      if (lang !== 'en') for (const s of v[cat]) assert.ok(!VOICES.en[cat].includes(s), `${lang}.${cat} is still English: ${s}`);
    }
    for (const k of ['m', 's', 'c']) assert.ok(v.way[k].length >= 3, `${lang}.way.${k}`);
  }
  assert.ok(Math.min(...['knock', 'host', 'road', 'tale', 'ask', 'gift', 'roadgift', 'keep', 'route', 'letter'].map((c) => COUNT[c])) > FRESH_VISITS);
});

test('placeholders, separators and lengths', () => {
  for (const lang of LANGS) {
    const v = VOICES[lang];
    for (const cat of [...Object.keys(COUNT), ...SINGLE]) {
      for (const s of [v[cat]].flat()) {
        if (cat === 'letter') assert.ok(['', 'food,seat'].includes(vars(s)), `${lang}.${cat}: ${s}`);
        else assert.equal(vars(s), VARS[cat] || '', `${lang}.${cat}: ${s}`);
        assert.equal(s.split('¦').length, ['tale', 'gift', 'roadgift', 'letter'].includes(cat) ? 2 : 1, `${lang}.${cat}: ${s}`);
        assert.ok(!/[<>&]/.test(s) && s.trim() === s && charLength(s) <= 500, `${lang}.${cat}: ${s}`);
      }
    }
    assert.ok(v.letter.filter((s) => !vars(s)).length >= 5, `${lang}: letters for a group where nobody voted`);
  }
});

test('no message is longer than five sentences', () => {
  for (const lang of LANGS) {
    const v = VOICES[lang];
    const before = { knock: most(Object.values(v.way).flat()), ask: most(v.ans2), keep: most(v.item2), route: most(v.echo) };
    for (const cat of ['knock', 'knock2', 'opened', 'host', 'host2', 'road', 'tale', 'ask', 'gift', 'roadgift', 'keep', 'route', 'letter', 'shard', 'end_home', 'end_lamps', 'end_letters', 'end_steps']) {
      for (const s of [v[cat]].flat()) {
        const body = ['roadgift', 'letter'].includes(cat) ? s.split('¦')[1] : s.replace('¦', '. ');
        assert.ok(sentences(body) + (before[cat] || 0) <= 5, `${lang}.${cat}: ${s}`);
      }
    }
  }
});

test('the filter: links, usernames, phones, addresses, ads and insults are refused; ordinary keepsakes pass', () => {
  for (const [text, why] of [
    ['https://example.com', 'link'], ['بیا t.me/x', 'link'], ['write to @someone', 'link'], ['my site example . com', 'link'],
    ['۰۹۱۲ ۳۴۵ ۶۷۸۹', 'phone'], ['+7 (912) 345-67-89', 'phone'], ['6037-9911-2233-4455', 'phone'],
    ['خیابان بهار پلاک ۱۲', 'address'], ['улица Ленина, дом 5', 'address'], ['Hauptstraße 12', 'address'],
    ['subscribe and win', 'ad'], ['عضو کانال شوید', 'ad'], ['подпишись', 'ad'], ['f\u200Buck off', 'rude'], ['mierda', 'rude'],
    ['x'.repeat(ITEM_MAX + 1), 'long'],
  ]) assert.equal(problem(text, ITEM_MAX), why, text);
  for (const text of ['هر که بامش بیش، برفش بیشتر', 'Two eggs, a pinch of salt, 10 minutes.', 'Тише едешь — дальше будешь', '千里之行，始于足下', 'Damlaya damlaya göl olur', 'Bir kun tuz ichgan joyga qirq kun salom ber',
    'Quien madruga, Dios le ayuda', 'Es ist noch kein Meister vom Himmel gefallen', 'Água mole em pedra dura', 'Petit à petit, l’oiseau fait son nid', 'Sedikit demi sedikit, lama-lama menjadi bukit', 'الصبر مفتاح الفرج', 'Без труда не витягнеш і рибки з ставка']) {
    assert.equal(problem(text, ITEM_MAX), null, text);
  }
  // Nothing a traveler says would be refused by its own filter.
  for (const lang of LANGS) for (const cat of Object.keys(COUNT)) for (const s of VOICES[lang][cat]) assert.ok(!['link', 'phone', 'ad', 'rude'].includes(problem(s, 999)), `${lang}: ${s} -> ${problem(s, 999)}`);
});

test('words of serious distress are noticed in all 13 languages; the travelers never use them', () => {
  const words = {
    fa: 'دیگه نمیخوام زنده باشم', en: 'I want to die', ru: 'я не хочу жить', ar: 'أفكر في الانتحار', zh: '我不想活了', uz: 'yashashni xohlamayman', es: 'quiero morir', uk: 'не хочу жити', fr: 'je veux mourir', id: 'aku ingin mati', de: 'ich will sterben', pt: 'quero morrer', tr: 'ölmek istiyorum',
  };
  for (const lang of LANGS) {
    assert.ok(inTrouble(words[lang]), lang);
    for (const cat of Object.keys(COUNT)) for (const s of VOICES[lang][cat]) assert.ok(!inTrouble(s), s);
  }
  assert.ok(!inTrouble('این جوک منو کشت از خنده'));
});

test('the story: four different pictures of 13 squares; every language has a clock', () => {
  const seen = new Set();
  for (const shape of Object.keys(SHAPES)) {
    assert.equal(cellsOf(shape).length, 13, shape);
    seen.add(JSON.stringify(cellsOf(shape)));
  }
  assert.equal(seen.size, 4);
  for (const lang of LANGS) assert.ok(Number.isInteger(OFFSETS[lang]), lang);
});

test("what Gemini may answer: two short pieces around the quote, without links, marks or the keepsake itself", () => {
  assert.equal(accept({ before: 'Here:', after: 'That was it.' }, 'x y'), 'Here: ¦ That was it.');
  for (const bad of [null, {}, { before: 'a', after: '' }, { before: 'a <b>', after: 'b' }, { before: 'a ¦', after: 'b' }, { before: 'see www.x.com', after: 'b' }, { before: 'x y again', after: 'b' }, { before: 'a'.repeat(501), after: 'b' }, { before: '1. A. B. C. D.', after: 'E. F.' }]) {
    assert.equal(accept(bad, 'x y'), null, JSON.stringify(bad));
  }
});
