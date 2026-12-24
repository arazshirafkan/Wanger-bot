// Unit tests of the pure parts: signatures, offers, genes, the body and the words.
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { isSender, makeOffer, offspring, readOffer } from '../tgcloud/lib/birth.js';
import { draw, face, leftSteps, render, stageOf } from '../tgcloud/lib/body.js';
import { LANGS } from '../tgcloud/lib/core/i18n.js';
import { normalize } from '../tgcloud/lib/core/text.js';
import { changed, distance, FIRST, GENES, isGenome, litter, look, lookKey, mutate, mutationRate, randomFrom, sleep, traits } from '../tgcloud/lib/genome.js';
import { latinName } from '../tgcloud/lib/latin.js';
import { utf8 } from '../tgcloud/lib/owner.js';
import { cleanName } from '../tgcloud/lib/pages.js';
import { readRef, refOf } from '../tgcloud/lib/planet.js';
import { BIG_CHANCE, DAY, HOUR, RATE_MAX, RATE_MIN } from '../tgcloud/lib/rules.js';
import { mac, sha256Hex } from '../tgcloud/lib/sign.js';
import { texts } from '../tgcloud/lib/texts.js';
import '../tgcloud/lib/bot.js';

const rnd = randomFrom('unit');
const anyGenome = () => Array.from({ length: GENES.length }, () => Math.floor(rnd() * 36).toString(36)).join('');

test('SHA-256 and HMAC equal the real ones', () => {
  for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(300)]) {
    assert.equal(sha256Hex(s), createHash('sha256').update(s).digest('hex'));
    assert.equal(mac('key', s, 64), createHmac('sha256', 'key').update(s).digest('hex'));
    assert.equal(mac('k'.repeat(90), s, 64), createHmac('sha256', 'k'.repeat(90)).update(s).digest('hex'));
  }
});

test('offers: round trip, within 64 bytes, no sender id inside, nothing forged gets through', () => {
  const key = 'secret';
  const offer = makeOffer(key, 5557901897, { parent: 1e9, slot: 2, seq: 3 });
  assert.ok(offer.length <= 64, offer);
  assert.ok(!offer.includes('5557901897') && !offer.includes((5557901897).toString(36)));
  const o = readOffer(key, offer);
  assert.deepEqual([o.parent, o.slot, o.seq, o.lab], [1e9, 2, 3, 0]);
  assert.ok(isSender(key, o, 5557901897));
  assert.ok(!isSender(key, o, 5557901898));
  const parts = offer.split(':');
  for (const i of [1, 2, 3, 4, 5]) {
    const bad = [...parts];
    bad[i] = bad[i][0] === '1' ? `2${bad[i].slice(1)}` : `1${bad[i].slice(1)}`;
    assert.equal(readOffer(key, bad.join(':')), null, bad.join(':'));
  }
  for (const junk of ['', null, 't', 'b:1:0', `${offer}x`, 'b:1;DROP TABLE x']) assert.equal(readOffer(key, junk), null);
  assert.equal(readOffer('other', offer), null);
  assert.equal(readOffer(null, offer), null);
});

test('creature refs are signed, so ids cannot be guessed', () => {
  const q = refOf('secret', 42);
  assert.equal(readRef('secret', q), 42);
  for (const bad of [q.replace('k16', 'k17'), 'k16', 'k16-00000000', `${q} `, 'سلام', '']) assert.equal(readRef('secret', bad), null, bad);
});

// ---------- genes ----------

test('heredity: the same seed gives the same children, all three different, forbidden looks never appear', () => {
  assert.ok(isGenome(FIRST));
  for (let i = 0; i < 300; i += 1) {
    const g = i ? anyGenome() : FIRST;
    const a = litter(g, `s${i}`);
    assert.deepEqual(a, litter(g, `s${i}`));
    assert.equal(new Set(a.map((x) => x.genome)).size, 3);
    assert.ok(a.every((x) => isGenome(x.genome)));
    const banned = [lookKey(a[0].genome)];
    assert.ok(litter(g, `s${i}`, { banned }).every((x) => !banned.includes(lookKey(x.genome))));
  }
  const p = { secret: 's', banned: [] };
  assert.deepEqual(offspring(p, { id: 5, genome: FIRST }, 'aa', 1), offspring(p, { id: 5, genome: FIRST }, 'aa', 1));
  assert.notDeepEqual(offspring(p, { id: 5, genome: FIRST }, 'aa', 1), offspring(p, { id: 5, genome: FIRST }, 'aa', 2));
});

test('mutation: at the rate the gene says (2-15%), small steps, and one big one in about 200', () => {
  for (const [gene, rate] of [['0', RATE_MIN], ['z', RATE_MAX]]) {
    const g = `iiiiiiiiiii${gene}i`;
    assert.equal(mutationRate(g), rate);
    let hits = 0;
    let big = 0;
    const N = 20000;
    for (let i = 0; i < N; i += 1) {
      const c = mutate(g, rnd);
      if (c.big) big += 1;
      else hits += changed(g, c.genome).length;
    }
    assert.ok(Math.abs(hits / (N - big) / 13 - rate) < 0.004, `${hits / N / 13}`);
    assert.ok(Math.abs(big / N - BIG_CHANCE) < 0.002, `${big / N}`);
  }
});

test('trade-offs: cap 2-14 days, 2-8 children, 6-24 h per touch, and nobody has everything', () => {
  for (let i = 0; i < 3000; i += 1) {
    const x = traits(anyGenome());
    assert.ok(x.cap >= 2 * DAY && x.cap <= 14 * DAY);
    assert.ok(x.brood >= 2 && x.brood <= 8);
    assert.ok(x.touch >= 6 * HOUR && x.touch <= 24 * HOUR);
    assert.ok(!(x.cap > 9 * DAY && x.brood > 6), 'long-lived and prolific');
    assert.ok(!(x.touch > 20 * HOUR && x.base > 24 * HOUR), 'strong touches and a long life without them');
  }
  const g = (life, brood) => traits(`iiiiiiii${life}i${brood}ii`);
  assert.ok(g('z', '0').cap > g('z', 'z').cap && g('0', 'z').brood > g('z', 'z').brood);
});

test('sleep: eight hours a day, and "until" is the moment it changes', () => {
  const g = anyGenome();
  let asleep = 0;
  for (let h = 0; h < 24; h += 1) if (sleep(g, 1e9 + h * HOUR).asleep) asleep += 1;
  assert.equal(asleep, 8);
  const s = sleep(g, 1e9);
  assert.equal(sleep(g, s.until - 1).asleep, s.asleep);
  assert.equal(sleep(g, s.until).asleep, !s.asleep);
});

test('distance: zero to itself, symmetrical, and circles have no ends', () => {
  const a = anyGenome();
  const b = anyGenome();
  assert.equal(distance(a, a), 0);
  assert.equal(distance(a, b), distance(b, a));
  assert.ok(distance('i0iiiiiiiiiii', 'iziiiiiiiiiii') < 0.1);
  assert.equal(distance('0iiiiiiiiiiii', 'ziiiiiiiiiiii'), 1);
});

// ---------- the body ----------

test('every look at every age: ASCII, narrow, no leading space, no digits or letters that could spell something', () => {
  const spoken = /[A-NP-Za-npqrsty0-9]/; // left over: o O u v w x z
  let n = 0;
  for (let i = 0; i < 6000; i += 1) {
    const g = anyGenome();
    for (const stage of ['egg', 'baby', 'adult', 'old', 'fossil']) {
      const lines = draw(g, stage, i % 2 === 1);
      n += 1;
      assert.deepEqual(lines, draw(g, stage, i % 2 === 1));
      const all = lines.join('\n');
      assert.match(all, /^[\x20-\x7e\n]+$/);
      assert.ok(!spoken.test(all), all);
      assert.notEqual(lines[0][0], ' ');
      assert.ok(lines.every((l) => l.length <= 13 && l.trim()), all);
      assert.ok(lines.length <= 10);
      if (stage !== 'fossil') assert.ok(!all.includes('x'), 'only the dead have crosses for eyes');
    }
  }
  assert.equal(n, 30000);
});

test('looks: 9^6 x 16 of them, each part visible in the drawing', () => {
  const base = 'i0iiii0iiiiii'; // three eyes, no pattern
  const adult = draw(base, 'adult').join('\n');
  GENES.slice(0, 8).forEach((name, i) => {
    const other = `${base.slice(0, i)}${name === 'symmetry' ? 'z' : name === 'eyes' ? '0' : 'c'}${base.slice(i + 1)}`;
    assert.notEqual(draw(other, 'adult').join('\n'), adult, name);
  });
  assert.equal(Object.keys(look(FIRST)).length, 8);
  assert.ok(face(FIRST).length <= 13);
});

const creature = (extra = {}) => ({ id: 1, gen: 2, genome: FIRST, lang: 'fa', lab: 0, bornAt: 0, hatchedAt: 1000, diesAt: 1000 + DAY, brood: 4, kids: 1, probed: 0, ...extra });
const world = { query: 'k1-00000000', me: 'some_bot', thrifty: false };

test('ageing: egg, baby, adult, old, fossil, exactly on time; a fossil soon never changes again', () => {
  const c = creature();
  assert.equal(stageOf(creature({ hatchedAt: null }), 1000), 'egg');
  assert.equal(stageOf(creature({ hatchedAt: null }), 1000 + DAY), 'dud');
  assert.equal(stageOf(c, 1000), 'baby');
  assert.equal(stageOf(c, 1000 + DAY / 2), 'adult');
  assert.equal(stageOf(c, 1000 + DAY - 1), 'old');
  assert.equal(stageOf(c, 1000 + DAY), 'fossil');
  assert.equal(render(c, 1000 + 4 * DAY, world).nextAt, null);
  assert.equal(render(c, 1000 + DAY, world).text, render(c, 1000 + 90 * DAY, world).text);
});

test('nextAt: always ahead, never past death; few edits in a quiet life, very few on a crowded planet', () => {
  const edits = (days, thrifty) => {
    const c = creature({ diesAt: 1000 + days * DAY });
    let at = 1000;
    let n = 0;
    while (at < c.diesAt) {
      const next = render(c, at, { ...world, thrifty }).nextAt;
      assert.ok(next > at && next <= c.diesAt);
      at = next;
      n += 1;
    }
    return n;
  };
  for (const days of [1, 3, 7, 14]) assert.ok(edits(days, false) <= 16 + 4 * days, `${days}: ${edits(days, false)}`);
  assert.equal(edits(14, true), 3);
  assert.deepEqual(leftSteps(6 * HOUR + 1), { shown: 9 * HOUR, lasts: 1 });
});

test('every message has a button, at most two, in every language; the second only while it may have children', () => {
  for (const lang of LANGS) {
    const at = (extra, now) => render(creature({ lang, ...extra }), now, world);
    assert.equal(at({}, 1500).kb.flat().length, 2);
    assert.equal(at({ kids: 4 }, 1500).kb.flat().length, 1);
    for (const r of [at({ hatchedAt: null }, 1500), at({ hatchedAt: null }, 1000 + DAY), at({}, 1000 + DAY)]) {
      assert.equal(r.kb.flat().length, 1);
      assert.ok(r.kb.flat()[0].callback_data);
    }
    for (const now of [1500, 1000 + DAY]) assert.ok(!/\{\w+\}/.test(at({}, now).text), lang);
    assert.equal(at({}, 1500).text.split('</pre>\n')[1].split('\n').length, 1, 'one line under a living body');
  }
});

// ---------- words ----------

test('texts: toasts fit in 200 characters, and the word nobody should read is nowhere', () => {
  for (const lang of LANGS) {
    for (const key of ['own_egg', 'unborn', 'dead', 'copy', 'closed', 'hatched', 'touched', 'touched_asleep', 'touched_again', 'touched_full']) assert.ok(texts[lang][key].length <= 190, `${lang}.${key}`);
    for (const key of ['inline_closed', 'inline_had', 'inline_limit', 'inline_none', 'inline_open']) assert.ok(texts[lang][key].length <= 64, `${lang}.${key}`);
    assert.ok(!/virus|вирус|вірус|ویروس|فيروس|病毒/i.test(JSON.stringify(texts[lang])), lang);
  }
});

test('species names: automatic ones are stable; people\'s names pass a sieve', () => {
  assert.equal(latinName(FIRST, 7), latinName(FIRST, 7));
  assert.match(latinName(anyGenome(), 9), /^[A-Z][a-z]+ [a-z]+$/);
  const c = { normalize };
  assert.equal(cleanName(c, '  چشم   قشنگ '), 'چشم قشنگ');
  assert.equal(cleanName(c, "O'Blob"), "O'Blob");
  for (const bad of ['', 'a', 'x'.repeat(25), 'abc1', 't.me/x', '<b>', '@me', 'f u c k', 'Fucker', 'a\u202Eb', undefined]) assert.equal(cleanName(c, bad), null, String(bad));
});

test('utf8() equals the real encoder', () => {
  for (const s of ['abc', 'سلام', 'é', '👾x', '中']) assert.deepEqual([...utf8(s)], [...Buffer.from(s)]);
});
