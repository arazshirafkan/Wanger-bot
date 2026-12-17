// Unit tests: Persian normalisation, search words, and the locale files (same keys, same
// placeholders, valid HTML in every language).
import assert from 'node:assert/strict';
import test from 'node:test';
import { aliasMap, cleanKeywords, firstWord, indexWords, normalize, parseQuery, queryWords, tags } from '../tgcloud/lib/normalize.js';
import { KINDS } from '../tgcloud/lib/config.js';
import { LOCALES, DEFAULT_LANG } from '../tgcloud/lib/locales/index.js';
import { ago, langOf, num, t } from '../tgcloud/lib/i18n.js';
import { parseHtml } from './mock-telegram.mjs';
import { parseCommand } from '../tgcloud/lib/router.js';
import { toResult } from '../tgcloud/lib/inline.js';

const ZWNJ = '‌';

test('Arabic yeh / kaf and other letter forms become Persian', () => {
  assert.equal(normalize('يك'), 'یک'); // يك → یک
  assert.equal(normalize('على'), 'علی'); // alef maksura
  assert.equal(normalize('مدرسة'), 'مدرسه');
  assert.equal(normalize('خانۀ'), 'خانه');
  assert.equal(normalize('آب أمير إمام'), 'اب امیر امام');
  assert.equal(normalize('مسئول'), 'مسیول');
});

test('Persian, Arabic-Indic and Latin digits are unified', () => {
  assert.equal(normalize('۱۲۳ ٤٥٦ 789'), '123 456 789');
  assert.deepEqual(queryWords('میم ۲'), queryWords('ميم 2'));
});

test('diacritics, tatweel, zero-width and bidi characters are removed', () => {
  assert.equal(normalize('سَلامٌ'), 'سلام');
  assert.equal(normalize('ســـلام'), 'سلام');
  assert.equal(normalize('‏سلام​⁧x⁩﻿'), 'سلامx');
});

test('ZWNJ: joined word plus its parts are indexed; all spellings find it', () => {
  assert.deepEqual(indexWords(`می${ZWNJ}خوام برم`), ['میخوام', 'برم', 'می', 'خوام']);
  assert.deepEqual(queryWords(`می${ZWNJ}خوام`), ['میخوام']);
  assert.deepEqual(queryWords('میخوام'), ['میخوام']);
  assert.deepEqual(queryWords('می خوام'), ['می', 'خوام']);
  // a ZWNJ next to a space, doubled, or at the edges means nothing
  assert.equal(normalize(`می${ZWNJ} خوام ${ZWNJ}${ZWNJ}x`), 'می خوام x');
  assert.equal(normalize(`الف${ZWNJ}${ZWNJ}ب`), `الف${ZWNJ}ب`);
});

test('punctuation and runs of spaces separate words; apostrophes join', () => {
  assert.equal(normalize('  سلام،   دنیا!؟ «خوب» hello-world  '), 'سلام دنیا خوب hello world');
  assert.equal(normalize("Don't STOP"), 'dont stop');
  assert.equal(normalize('a\tb\nc d'), 'a b c d');
  assert.equal(normalize('#football @x'), 'football x');
});

test('each emoji is its own word, skin tones and variation selectors dropped', () => {
  assert.deepEqual(queryWords('😂😂 lol👍🏽'), ['😂', 'lol', '👍']);
  assert.deepEqual(queryWords('❤️'), ['❤']);
});

test('limits: query words, indexed words, word length', () => {
  assert.equal(queryWords('a b c d e f g').length, 5);
  assert.equal(indexWords(Array.from({ length: 50 }, (_, i) => `w${i}`).join(' ')).length, 30);
  assert.equal(Array.from(indexWords('ب'.repeat(100))[0]).length, 32);
  assert.deepEqual(queryWords('!!! ،،'), []);
});

test('display keywords keep the text but unify yeh/kaf and collapse whitespace', () => {
  assert.equal(cleanKeywords(`  گربه${ZWNJ}ي   عصباني\nكیک ‏ `), `گربه${ZWNJ}ی عصبانی کیک`);
  assert.equal(cleanKeywords('آب'), 'آب');
  assert.equal(firstWord('«سلام»، دنیا'), 'سلام');
});

test('every locale has exactly the default locale\'s keys and placeholders, and valid HTML', () => {
  const base = LOCALES[DEFAULT_LANG];
  const forms = (v) => (typeof v === 'object' ? Object.values(v) : [v]);
  const holes = (v) => [...new Set(forms(v).flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort().join(',');
  for (const [code, loc] of Object.entries(LOCALES)) {
    assert.ok(typeof loc._name === 'string' && loc._name, `${code}: _name`);
    const keys = Object.keys(loc).filter((k) => !k.startsWith('_'));
    const baseKeys = Object.keys(base).filter((k) => !k.startsWith('_'));
    assert.deepEqual(keys.filter((k) => !baseKeys.includes(k)), [], `${code}: keys not in ${DEFAULT_LANG}`);
    assert.deepEqual(baseKeys.filter((k) => !keys.includes(k)), [], `${code}: missing keys`);
    for (const k of baseKeys) {
      assert.equal(holes(loc[k]), holes(base[k]), `${code}.${k}: placeholders differ`);
      for (const s of forms(loc[k])) {
        assert.equal(typeof s, 'string', `${code}.${k}`);
        assert.equal(parseHtml(s.replace(/\{\w+\}/g, 'x')).error, undefined, `${code}.${k}: HTML`);
      }
      if (typeof loc[k] === 'object') assert.ok(loc[k].other, `${code}.${k}: plural needs "other"`);
    }
  }
});

test('t(): digits, plural forms, fallback; langOf()', () => {
  assert.equal(num('fa', 120), '۱۲۰');
  assert.equal(num('en', 120), '120');
  assert.equal(t('en', 'ago.m', { n: 1 }), '1 minute ago');
  assert.equal(t('en', 'ago.m', { n: 5 }), '5 minutes ago');
  assert.equal(t('fa', 'ago.m', { n: 5 }), '۵ دقیقه پیش');
  assert.equal(t('xx', 'cancel.done'), t('fa', 'cancel.done'));
  assert.equal(ago('en', 0, 7200), '2 hours ago');
  assert.equal(langOf({ lang: 'en' }, { language_code: 'fa' }), 'en');
  assert.equal(langOf(null, { language_code: 'en-US' }), 'en');
  assert.equal(langOf(null, { language_code: 'de' }), 'fa');
});

test('parseCommand', () => {
  assert.deepEqual(parseCommand('/start upload'), { name: 'start', arg: 'upload', to: '' });
  assert.deepEqual(parseCommand('/My@meme_bot'), { name: 'my', arg: '', to: 'meme_bot' });
  assert.deepEqual(parseCommand('/meme@Meme_Bot خنده'), { name: 'meme', arg: 'خنده', to: 'meme_bot' });
  assert.equal(parseCommand('hello /start'), null);
});

test('inline results: video and voice get a title, stickers none', () => {
  const m = (kind) => toResult({ id: 7, kind, file_id: 'F', keywords: 'k'.repeat(100) });
  assert.deepEqual(m('photo'), { type: 'photo', id: 'm7', photo_file_id: 'F', title: 'k'.repeat(63) + '…' });
  assert.equal(m('animation').type, 'gif');
  assert.ok(m('video').title && m('voice').title);
  assert.deepEqual(m('sticker'), { type: 'sticker', id: 'm7', sticker_file_id: 'F' });
});

test('hashtags: extracted anywhere, normalised, parts joined with _; indexed first, their words too', () => {
  assert.deepEqual(tags('گل زیبا #جام_جهانی، #فوتبالي! #World_Cup x#no #'), ['#جام_جهانی', '#فوتبالی', '#world_cup']);
  assert.deepEqual(indexWords('گل #فوتبال'), ['#فوتبال', 'گل', 'فوتبال']);
  assert.deepEqual(queryWords('#فوتبال'), ['#فوتبال'], 'a #tag query matches tags only');
  assert.deepEqual(queryWords('#فوت گل'), ['#فوت', 'گل']);
});

test('query modifiers come from every locale\'s _words: fav, hot, random and a type, in any order, once each', () => {
  const A = aliasMap(LOCALES);
  for (const loc of Object.values(LOCALES)) {
    assert.ok(loc._words, `${loc._name}: _words`);
    for (const k of Object.keys(loc._words)) assert.ok(['fav', 'hot', 'random', 'fal'].includes(k) || KINDS.includes(k), `${loc._name}: _words.${k}`);
  }
  const Q = (o) => ({ fav: false, hot: false, random: false, fal: false, kind: null, words: [], ...o });
  assert.deepEqual(parseQuery('gif خنده', A), Q({ kind: 'animation', words: ['خنده'] }));
  assert.deepEqual(parseQuery('گیف', A), Q({ kind: 'animation' }));
  assert.deepEqual(parseQuery('fav', A), Q({ fav: true }));
  assert.deepEqual(parseQuery(`علاقه${ZWNJ}مندی${ZWNJ}ها استیکر سلام`, A), Q({ fav: true, kind: 'sticker', words: ['سلام'] }));
  assert.deepEqual(parseQuery('⭐️ ویدیو', A), Q({ fav: true, kind: 'video' }));
  assert.deepEqual(parseQuery('fav fav', A), Q({ fav: true }), 'repeated words count once');
  assert.deepEqual(parseQuery('gif sticker', A), Q({ kind: 'animation', words: ['sticker'] }), 'one type: the second is a word');
  assert.deepEqual(parseQuery('#فوتبال گیف', A), Q({ kind: 'animation', words: ['#فوتبال'] }));
  assert.deepEqual(parseQuery('خنده gif', A), Q({ words: ['خنده', 'gif'] }), 'modifiers lead');
  assert.deepEqual(parseQuery('عکس', A).kind, 'photo');
  assert.deepEqual(parseQuery('🔥', A), Q({ hot: true }));
  assert.deepEqual(parseQuery('داغ گیف', A), Q({ hot: true, kind: 'animation' }));
  assert.deepEqual(parseQuery('🎲 sticker', A), Q({ random: true, kind: 'sticker' }));
  assert.deepEqual(parseQuery('تصادفی', A), Q({ random: true }));
  assert.deepEqual(parseQuery('trending lol', A), Q({ hot: true, words: ['lol'] }));
  assert.deepEqual(parseQuery('🔮', A), Q({ fal: true }));
  assert.deepEqual(parseQuery('فال', A), Q({ fal: true }));
});

test('phase 7: stems for search (plural and comparative endings, only when 3 letters stay; English -s)', async () => {
  const { stem } = await import('../tgcloud/lib/normalize.js');
  const s = (q) => queryWords(q).map(stem);
  assert.deepEqual(s(`خنده${ZWNJ}ها`), ['خنده']);
  assert.deepEqual(s(`خنده${ZWNJ}های`), ['خنده']);
  assert.deepEqual(s('خندههایی'), ['خنده']);
  assert.deepEqual(s(`باحال${ZWNJ}ترین`), ['باحال']);
  assert.deepEqual(s(`خفن${ZWNJ}تر`), ['خفن']);
  assert.deepEqual(s('تنها بهتر دختر'), ['تنها', 'بهتر', 'دختر'], 'short words are left alone');
  assert.deepEqual(s('cats memes boss bus'), ['cat', 'meme', 'boss', 'bus']);
  assert.deepEqual(s('#فوتبالها'), ['#فوتبالها'], 'tags are never stemmed');
});

test('phase 7: extra search words from the AI (OCR, speech, Finglish), from a row or a pending upload', async () => {
  const { withExtra } = await import('../tgcloud/lib/normalize.js');
  assert.deepEqual(withExtra(['گربه'], { ocr: 'سلام دنیا', speech: 'بریم خونه', ai_alt: 'gorbe khande' }), ['گربه', 'سلام', 'دنیا', 'بریم', 'خونه', 'gorbe', 'khande']);
  assert.deepEqual(withExtra(['گربه'], { o: 'گربه سیاه', s: '', a: ['siah'] }), ['گربه', 'سیاه', 'siah'], 'no duplicates');
  assert.deepEqual(withExtra(['a'], null), ['a']);
});

test('phase 7: synonym groups are single normalised words, split by = , ، ; newlines', async () => {
  const { parseGroup } = await import('../tgcloud/lib/synonyms.js');
  assert.deepEqual(parseGroup('خنده = لبخند، قهقهه'), ['خنده', 'لبخند', 'قهقهه']);
  assert.deepEqual(parseGroup(`LOL, haha\nRofl`), ['lol', 'haha', 'rofl']);
  assert.deepEqual(parseGroup(`می${ZWNJ}خوام = میخوام`), ['میخوام'], 'ZWNJ removed like index words; duplicates once');
  assert.equal(parseGroup('خنده دار = بامزه'), null, 'an item with two words is refused');
});

test('phase 7: UTF-8 bytes without TextEncoder (Persian, emoji, lone surrogates)', async () => {
  const { utf8Bytes } = await import('../tgcloud/lib/util.js');
  for (const s of ['abc', 'سلام دنیا', `می${ZWNJ}خوام 😂🔥`, '{"a":"ﷺ"}', '']) {
    assert.deepEqual(Buffer.from(utf8Bytes(s)), Buffer.from(s, 'utf8'), s);
  }
  assert.deepEqual([...utf8Bytes('\ud83d')], [0xef, 0xbf, 0xbd], 'a lone surrogate becomes U+FFFD');
});

test('calendar: Jalali dates, Saturday-first weeks, Tehran hours, dates in each language', async () => {
  const { jalali, weekOfDay, firstDayOfWeek, tehranDay, tehranHour } = await import('../tgcloud/lib/util.js');
  const { date } = await import('../tgcloud/lib/i18n.js');
  const day = (y, m, d) => tehranDay(Date.UTC(y, m - 1, d, 12) / 1000);
  assert.deepEqual(jalali(day(2025, 3, 21)), [1404, 1, 1], 'Nowruz 1404');
  assert.deepEqual(jalali(day(2024, 3, 20)), [1403, 1, 1], 'Nowruz 1403');
  assert.deepEqual(jalali(day(2026, 10, 31)), [1405, 8, 9]);
  assert.deepEqual(jalali(day(2027, 3, 20)), [1405, 12, 29]);
  const sat = day(2026, 10, 31);
  assert.equal(firstDayOfWeek(weekOfDay(sat)), sat, '2026-10-31 is a Saturday: a week starts');
  assert.equal(weekOfDay(sat - 1), weekOfDay(sat) - 1, 'Friday belongs to the week before');
  assert.equal(weekOfDay(sat + 6), weekOfDay(sat), 'and the next Friday to this one');
  assert.equal(tehranHour(Date.UTC(2026, 9, 31, 8, 30) / 1000), 12, '08:30 UTC = 12:00 Tehran');
  assert.equal(tehranDay(Date.UTC(2026, 9, 31, 20, 29) / 1000), sat, '23:59 Tehran is still the same day');
  assert.equal(tehranDay(Date.UTC(2026, 9, 31, 20, 30) / 1000), sat + 1, '00:00 Tehran is the next day');
  assert.equal(date('fa', sat), '۱۴۰۵/۰۸/۰۹');
  assert.equal(date('en', sat), '2026/10/31');
});

test('phase 8: the Hafez couplets — 248 ghazals, four non-empty hemistichs each, clean Persian text', async () => {
  const { GHAZALS } = await import('../tgcloud/lib/hafez.js');
  assert.equal(GHAZALS.length, 248);
  const nums = new Set();
  for (const g of GHAZALS) {
    assert.equal(g.length, 5);
    assert.ok(Number.isInteger(g[0]) && g[0] >= 1 && g[0] <= 495);
    nums.add(g[0]);
    for (const h of g.slice(1)) {
      assert.ok(h.length > 10, `ghazal ${g[0]}`);
      assert.ok([...h].every((c) => ' !:«»'.includes(c) || c === ZWNJ || (c >= '\u0600' && c <= '\u06ff')), `ghazal ${g[0]}: Persian text`);
      assert.ok(!h.includes(`${ZWNJ}${ZWNJ}`) && !h.includes(` ${ZWNJ}`) && !h.includes(`${ZWNJ} `), `ghazal ${g[0]}: clean half-spaces`);
      assert.ok(!/ {2}/.test(h));
    }
  }
  assert.equal(nums.size, 248, 'no ghazal twice');
  const { themeWords, ganjoorUrl } = await import('../tgcloud/lib/fal.js');
  assert.deepEqual(themeWords([1, 'ساقی بیار باده', 'که عِشق آسان نمود', 'غم مخور', 'x']), ['عشق', 'جشن', 'غم'], 'vowel marks don\'t matter');
  const g193 = GHAZALS.find((g) => g[0] === 193);
  assert.ok(g193[1].endsWith('حیرانند'), 'a hemistich is never split (ghazal 193)');
  assert.deepEqual(themeWords([1, 'a', 'b', 'c', 'd']), ['خنده']);
  assert.equal(ganjoorUrl([101]), 'https://ganjoor.net/hafez/ghazal/sh101');
});

test('phase 8: levels and the progress bar', async () => {
  const { levelOf, progress } = await import('../tgcloud/lib/levels.js');
  assert.deepEqual([0, 19, 20, 99, 100, 299, 300, 999, 1000, 2999, 3000, 1e6].map(levelOf), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  assert.deepEqual(progress(60), { bar: '▰▰▰▰▰▱▱▱▱▱', next: 100 });
  assert.equal(progress(5000).next, null);
});

test('phase 8: year card — the Solar Hijri year starts on 1 Farvardin; personalities', async () => {
  const { yearStart, persona } = await import('../tgcloud/lib/wrapped.js');
  const { jalali, tehranDay } = await import('../tgcloud/lib/util.js');
  const day = tehranDay(Date.UTC(2026, 11, 21, 12) / 1000);
  assert.deepEqual(jalali(yearStart(day)), [1405, 1, 1]);
  assert.deepEqual(jalali(yearStart(day) - 1), [1404, 12, 29]);
  assert.equal(persona({ likes: 60, memes: 1 }, [], 0), 'star');
  assert.equal(persona({ likes: 0, memes: 5 }, [{ kind: 'voice' }], 0), 'voice');
  assert.equal(persona({ likes: 0, memes: 0 }, [], 30), 'sender');
  assert.equal(persona({ likes: 0, memes: 0 }, [], 0), 'new');
});

test('phase 8: alert words are search stems; base64 decoding', async () => {
  const { alertWord } = await import('../tgcloud/lib/alerts.js');
  assert.equal(alertWord(`گربه${ZWNJ}ها بامزه`), 'گربه');
  assert.equal(alertWord('#Football'), 'football');
  const { base64, fromBase64 } = await import('../tgcloud/lib/util.js');
  const b = new Uint8Array([0, 1, 2, 250, 255, 128, 7]);
  assert.deepEqual([...fromBase64(base64(b))], [...b]);
  assert.equal(fromBase64('not base64!'), null);
});
