// Unit tests of the pure parts this bot relies on (run with the SDK emulator: npm test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { esc, fill, num, parseCommand, short } from '../tgcloud/lib/core/text.js';
import { dir, fromTelegram, LANG_NAMES, LANGS, langPicker, pickLang, t } from '../tgcloud/lib/core/i18n.js';
import { isMember } from '../tgcloud/lib/core/join.js';
import { parseChannelInput } from '../tgcloud/lib/core/admin.js';
import { btn } from '../tgcloud/lib/core/tg.js';
import { INSTANCES } from '../tgcloud/lib/core/instances.js';
import en from '../tgcloud/lib/core/lang/en.js';
import * as config from '../tgcloud/lib/config.js';
import { texts } from '../tgcloud/lib/texts.js';
import '../tgcloud/lib/bot.js'; // adds the bot's texts

const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const tags = (s) => [...String(s).matchAll(/<\/?([a-z]+)/g)].map((m) => m[0]).sort();
const RLM = '\u200F';

test('config has every name the core reads', () => {
  assert.ok(Array.isArray(config.OWNERS) && config.OWNERS.length > 0 && config.OWNERS.every(Number.isSafeInteger));
  assert.ok(config.DEFAULT_LANG === 'auto' || LANGS.includes(config.DEFAULT_LANG));
  assert.ok(LANGS.includes(config.FALLBACK_LANG));
  for (const name of ['MAX_CHANNELS', 'STATE_TTL_SEC', 'BROADCAST_BATCH']) assert.ok(Number(config[name]) > 0, name);
});

test('the core speaks 13 languages, each with every text, placeholder and tag of English', async () => {
  assert.deepEqual(LANGS, ['ru', 'en', 'fa', 'ar', 'zh', 'uz', 'es', 'uk', 'fr', 'id', 'de', 'pt', 'tr']);
  for (const lang of LANGS) {
    const dict = (await import(`../tgcloud/lib/core/lang/${lang}.js`)).default;
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(en).sort(), lang);
    for (const key of Object.keys(en)) {
      assert.deepEqual(placeholders(dict[key]), placeholders(en[key]), `${lang}.${key} placeholders`);
      assert.deepEqual(tags(dict[key]), tags(en[key]), `${lang}.${key} tags`);
    }
  }
});

test("this bot's own texts exist in all 13 languages, with English's placeholders", () => {
  assert.deepEqual(Object.keys(texts).sort(), [...LANGS].sort());
  for (const lang of LANGS) {
    assert.deepEqual(Object.keys(texts[lang]).sort(), Object.keys(texts.en).sort(), lang);
    for (const key of Object.keys(texts.en)) {
      assert.deepEqual(placeholders(texts[lang][key]), placeholders(texts.en[key]), `${lang}.${key}`);
      assert.deepEqual(tags(texts[lang][key]), tags(texts.en[key]), `${lang}.${key} tags`);
      assert.notEqual(t(lang, key), key, `${lang}.${key}`);
    }
  }
});

test('what is shown as an alert fits: Telegram cuts it at 200 characters', () => {
  const name = '🦁 ' + 'n'.repeat(24);
  const vars = { country: name, old: name, cell: '⛰ AA31 🦁', n: 28, walls: 2, def: 140, max: 24, min: 5, cost: 30, coins: 999 };
  const keys = Object.keys(texts.en).filter((k) => /^(mv_|cit_|offer_|say_|pact_(signed|refused)|betray_ok|build_(ok|no)|admin_only|not_|too_late|founder_join|blocked|reported)/.test(k));
  for (const lang of LANGS) for (const k of keys) assert.ok(t(lang, k, vars).length <= 200, `${lang}.${k}: ${t(lang, k, vars).length}`);
});

test('Telegram languages, the fallback, and the picker', () => {
  assert.equal(fromTelegram('zh-hans'), 'zh');
  assert.equal(fromTelegram('pt-br'), 'pt');
  assert.equal(fromTelegram('in'), 'id');
  assert.equal(fromTelegram('az'), 'tr');
  assert.equal(fromTelegram('kk'), 'ru');
  assert.equal(fromTelegram('ja'), null);
  assert.equal(pickLang('de', 'fa'), 'de');
  if (config.DEFAULT_LANG === 'auto') {
    assert.equal(pickLang(null, 'uk'), 'uk');
    assert.equal(pickLang(null, 'ja'), config.FALLBACK_LANG);
    assert.equal(pickLang(null, undefined), config.FALLBACK_LANG);
  } else {
    assert.equal(pickLang(null, 'uk'), config.DEFAULT_LANG);
  }
  const p = langPicker('fa');
  assert.equal(p.kb.flat().length, 13);
  assert.ok(p.kb.every((row) => row.length <= 2));
  assert.deepEqual(p.kb.flat().filter((b) => b.text.startsWith('✅ ')).map((b) => b.callback_data), ['~l:fa']);
  assert.equal(p.kb.flat().find((b) => b.callback_data === '~l:zh').text, LANG_NAMES.zh);
});

test('Persian and Arabic lines start right to left; button labels and other languages are left as they are', () => {
  for (const line of t('fa', 'adm_stats', { users: 1, active: 1, blocked: 0, channels: 0, join: 'x', mother: 'x', core: '1' }).split('\n')) {
    assert.ok(line.startsWith(RLM), JSON.stringify(line));
  }
  assert.ok(t('ar', 'join_title').startsWith(RLM));
  assert.ok(!t('fa', 'btn_menu').startsWith(RLM));
  assert.ok(!t('ru', 'join_title').startsWith(RLM));
  assert.equal(dir('en', 'a\nb'), 'a\nb');
  assert.equal(dir('fa', `a\n\n${RLM}b`), `${RLM}a\n\n${RLM}b`);
  assert.equal(t('xx', 'btn_menu'), t(config.FALLBACK_LANG, 'btn_menu'));
  assert.equal(t('fa', 'no_such_key'), 'no_such_key');
});

test('text helpers', () => {
  assert.equal(esc('<a & b>'), '&lt;a &amp; b&gt;');
  assert.equal(num('fa', 120), '۱۲۰');
  assert.equal(num('en', 1234), '1234');
  assert.equal(num('en', 1234567), '1,234,567');
  assert.equal(num('de', 12345), '12.345');
  assert.equal(num('fa', 12345), '۱۲٬۳۴۵');
  assert.equal(num('ru', -12345), '-12\u202F345');
  assert.equal(num('en', '1.5'), '1.5');
  assert.equal(fill('{a} and {b} and {c}', { a: 1, b: '<x>' }), '1 and <x> and {c}');
  assert.equal(short('a  b\nc', 10), 'a b c');
  assert.equal(short('abcdefghij', 5), 'abcd…');
  assert.deepEqual(parseCommand('/Start@my_bot  payload x'), { name: 'start', arg: 'payload x' });
  assert.equal(parseCommand('hello'), null);
  assert.equal(parseCommand(undefined), null);
});

test("the bot's copies come from bot.json", () => {
  assert.ok(Array.isArray(INSTANCES) && INSTANCES.length <= 3);
  for (const u of INSTANCES) assert.match(u, /^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i);
});

test('membership statuses', () => {
  for (const status of ['creator', 'administrator', 'member']) assert.equal(isMember({ status }), true);
  assert.equal(isMember({ status: 'restricted', is_member: true }), true);
  assert.equal(isMember({ status: 'restricted', is_member: false }), false);
  assert.equal(isMember({ status: 'left' }), false);
  assert.equal(isMember(null), false);
});

test('channel input', () => {
  assert.deepEqual(parseChannelInput('@MyChannel'), { username: 'MyChannel' });
  assert.deepEqual(parseChannelInput('https://t.me/s/mychannel/12?x=1'), { username: 'mychannel' });
  assert.deepEqual(parseChannelInput('t.me/+AbCdEf'), { error: 'private' });
  assert.deepEqual(parseChannelInput('t.me/joinchat/AbCdEf'), { error: 'private' });
  assert.deepEqual(parseChannelInput('ab'), { error: 'invalid' });
});

test('callback buttons stay within Telegram limits', () => {
  assert.deepEqual(btn('x', 'a:1'), { text: 'x', callback_data: 'a:1' });
  assert.throws(() => btn('x', ''));
  assert.throws(() => btn('x', 'x'.repeat(65)));
  assert.throws(() => btn('x', 'سلام'));
});
