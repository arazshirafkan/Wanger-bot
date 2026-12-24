// Unit tests of the pure parts: signatures, offers and the body.
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { childQuery, isSender, makeOffer, readChildQuery, readOffer } from '../tgcloud/lib/birth.js';
import { BODIES, leftSteps, render, stageOf } from '../tgcloud/lib/body.js';
import { LANGS } from '../tgcloud/lib/core/i18n.js';
import { DAY, HOUR, MIN } from '../tgcloud/lib/rules.js';
import { mac, sha256Hex } from '../tgcloud/lib/sign.js';
import '../tgcloud/lib/bot.js';

test('SHA-256 and HMAC equal the real ones', () => {
  for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(300)]) {
    assert.equal(sha256Hex(s), createHash('sha256').update(s).digest('hex'));
    assert.equal(mac('key', s, 64), createHmac('sha256', 'key').update(s).digest('hex'));
    assert.equal(mac('k'.repeat(90), s, 64), createHmac('sha256', 'k'.repeat(90)).update(s).digest('hex'));
  }
});

test('offers: round trip, within 64 bytes, no sender id inside, nothing forged gets through', () => {
  const key = 'secret';
  const offer = makeOffer(key, 5557901897, { parent: 1e9, kind: 0, seq: 3 });
  assert.ok(offer.length <= 64, offer);
  assert.ok(!offer.includes('5557901897') && !offer.includes((5557901897).toString(36)));
  const o = readOffer(key, offer);
  assert.deepEqual([o.parent, o.kind, o.seq], [1e9, 0, 3]);
  assert.ok(isSender(key, o, 5557901897));
  assert.ok(!isSender(key, o, 5557901898));
  const parts = offer.split(':');
  for (const i of [1, 2, 3, 4, 5]) {
    const bad = [...parts];
    bad[i] = bad[i][0] === '1' ? `2${bad[i].slice(1)}` : `1${bad[i].slice(1)}`;
    assert.equal(readOffer(key, bad.join(':')), null, bad.join(':'));
  }
  for (const junk of ['', null, 't', 'b:1:0', `${offer}x`, "b:1;DROP TABLE x"]) assert.equal(readOffer(key, junk), null);
  assert.equal(readOffer('other', offer), null);
  assert.equal(readOffer(null, offer), null);
});

test('child queries: signed, so ids cannot be guessed', () => {
  const q = childQuery('secret', 42);
  assert.equal(readChildQuery('secret', q), 42);
  for (const bad of [q.replace('k16', 'k17'), 'k16', 'k16-00000000', `${q} `, 'سلام', '']) assert.equal(readChildQuery('secret', bad), null, bad);
});

const creature = (extra = {}) => ({ id: 1, gen: 2, lang: 'fa', bornAt: 1000, diesAt: 1000 + DAY, probed: 0, kids: 1, ...extra });

test('the same row and time always give the same body; bodies are safe for every device', () => {
  assert.deepEqual(render(creature(), 5000, 'q'), render(creature(), 5000, 'q'));
  for (const lines of Object.values(BODIES)) {
    assert.match(lines.join(''), /^[\x20-\x7e]+$/, 'ASCII only');
    assert.notEqual(lines[0][0], ' ', 'Telegram trims leading spaces');
    assert.ok(Math.max(...lines.map((l) => l.length)) <= 20);
  }
});

test('ageing: baby, adult, old, fossil, exactly on time; a fossil never changes again', () => {
  const c = creature();
  assert.equal(stageOf(c, 1000), 'baby');
  assert.equal(stageOf(c, 1000 + DAY / 2), 'adult');
  assert.equal(stageOf(c, 1000 + DAY - 1), 'old');
  assert.equal(stageOf(c, 1000 + DAY), 'fossil');
  assert.equal(render(c, 1000 + DAY, 'q').nextAt, null);
  assert.equal(render(c, 1000 + DAY, 'q').text, render(c, 1000 + 90 * DAY, 'q').text);
});

test('nextAt: always ahead, never past death, and few edits in a quiet life', () => {
  for (const diesAt of [1000 + 5 * MIN, 1000 + DAY, 1000 + 7 * DAY]) {
    const c = creature({ diesAt });
    let at = 1000;
    let edits = 0;
    while (at < diesAt) {
      const next = render(c, at, 'q').nextAt;
      assert.ok(next > at && next <= diesAt);
      at = next;
      edits += 1;
    }
    assert.ok(edits <= 30, `${edits} edits`);
  }
  assert.deepEqual(leftSteps(5 * HOUR + 1), { shown: 6 * HOUR, lasts: 1 });
});

test('living creatures and fossils always have at least one button, in every language', () => {
  for (const lang of LANGS) {
    const live = render(creature({ lang }), 1500, 'q');
    assert.equal(live.kb.flat().length, 2);
    const dead = render(creature({ lang }), 1000 + DAY, 'q');
    assert.equal(dead.kb.flat().length, 1);
    assert.ok(dead.kb.flat()[0].callback_data);
    assert.ok(!/\{\w+\}/.test(live.text + dead.text), lang);
  }
});
