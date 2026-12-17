// Unit tests of the pure parts this bot relies on (run with the SDK emulator: npm test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { esc, fill, num, parseCommand, short } from '../tgcloud/lib/core/text.js';
import { pickLang, t } from '../tgcloud/lib/core/i18n.js';
import { isMember } from '../tgcloud/lib/core/join.js';
import { parseChannelInput } from '../tgcloud/lib/core/admin.js';
import { btn } from '../tgcloud/lib/core/tg.js';
import * as config from '../tgcloud/lib/config.js';
import '../tgcloud/lib/bot.js'; // adds the bot's texts

test('config has every name the core reads', () => {
  assert.ok(Array.isArray(config.OWNERS) && config.OWNERS.length > 0 && config.OWNERS.every(Number.isSafeInteger));
  assert.ok(['fa', 'en', 'auto'].includes(config.DEFAULT_LANG));
  for (const name of ['MAX_CHANNELS', 'STATE_TTL_SEC', 'BROADCAST_BATCH']) assert.ok(Number(config[name]) > 0, name);
});

test('every text of the bot exists in Persian and English', () => {
  for (const key of ['menu', 'help', 'about', 'btn_about', 'btn_feedback', 'echo']) {
    assert.notEqual(t('fa', key), key, `fa ${key}`);
    assert.notEqual(t('en', key), key, `en ${key}`);
    assert.notEqual(t('fa', key), t('en', key), key);
  }
});

test('text helpers', () => {
  assert.equal(esc('<a & b>'), '&lt;a &amp; b&gt;');
  assert.equal(num('fa', 120), '۱۲۰');
  assert.equal(num('en', 120), '120');
  assert.equal(fill('{a} and {b} and {c}', { a: 1, b: '<x>' }), '1 and <x> and {c}');
  assert.equal(short('a  b\nc', 10), 'a b c');
  assert.equal(short('abcdefghij', 5), 'abcd…');
  assert.deepEqual(parseCommand('/Start@my_bot  payload x'), { name: 'start', arg: 'payload x' });
  assert.equal(parseCommand('hello'), null);
  assert.equal(parseCommand(undefined), null);
});

test('languages', () => {
  assert.equal(pickLang('en', 'fa'), 'en');
  assert.equal(pickLang(null, 'en'), config.DEFAULT_LANG === 'auto' ? 'en' : config.DEFAULT_LANG);
  assert.equal(t('xx', 'btn_menu'), t(pickLang(null, null), 'btn_menu'));
  assert.equal(t('fa', 'no_such_key'), 'no_such_key');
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
