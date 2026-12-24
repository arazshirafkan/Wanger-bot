// Genes and heredity, pure: the same seed always gives the same child. A genome is 13 characters, one gene each,
// 0-9a-z = 0..35. Nobody designs, favours or repairs a genome; the only outside force is the list of looks the
// owner has forbidden from now on (offensive shapes), which removes a child from the draw and nothing else.
import { BIG_CHANCE, BIG_GENES, behaviour, LITTER, RATE_MAX, RATE_MIN, SLEEP_HOURS, STEP_MAX } from './rules.js';

export const GENES = ['eyes', 'eye', 'mouth', 'shape', 'legs', 'horns', 'pattern', 'symmetry', 'life', 'energy', 'brood', 'change', 'wake'];
const SIZE = GENES.length;
const RANGE = 36;
/** Genes with ends (more or less of something); the others are circles, where no value is an end. */
const LINEAR = new Set(['eyes', 'life', 'energy', 'brood', 'change']);
/** The first ancestor of every planet: one eye, no limbs, no pattern, and the middle of every behaviour. */
export const FIRST = '00000000hhhi0';

const at = (g, i) => parseInt(g[i], RANGE);
export const isGenome = (g) => typeof g === 'string' && /^[0-9a-z]{13}$/.test(g);

/** Numbers 0..1 from a hex seed (sfc32). */
export function randomFrom(seed) {
  let h = 2166136261;
  const next = [];
  for (let k = 0; k < 4; k += 1) {
    for (const ch of `${k}|${seed}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    next.push(h >>> 0);
  }
  let [a, b, c, d] = next;
  const rnd = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i += 1) rnd();
  return rnd;
}

export const mutationRate = (g) => RATE_MIN + (RATE_MAX - RATE_MIN) * (at(g, 11) / 35);

function move(i, value, by) {
  const v = value + by;
  if (!LINEAR.has(GENES[i])) return (v + RANGE) % RANGE;
  return v < 0 ? -v : v > 35 ? 70 - v : v; // the ends push back, so nothing gets stuck there
}

/** One child: { genome, big }. */
export function mutate(parent, rnd) {
  const rate = mutationRate(parent);
  const genes = [];
  for (let i = 0; i < SIZE; i += 1) {
    let v = at(parent, i);
    if (rnd() < rate) v = move(i, v, (1 + Math.floor(rnd() * STEP_MAX)) * (rnd() < 0.5 ? -1 : 1));
    genes.push(v);
  }
  const big = rnd() < BIG_CHANCE;
  if (big) for (let k = 0; k < BIG_GENES; k += 1) genes[Math.floor(rnd() * SIZE)] = Math.floor(rnd() * RANGE);
  return { genome: genes.map((v) => v.toString(RANGE)).join(''), big };
}

/** The children offered together: all different from each other, none with a forbidden look. */
export function litter(parent, seed, { size = LITTER, banned = [] } = {}) {
  const rnd = randomFrom(seed);
  const out = [];
  for (let tries = 0; out.length < size && tries < 60 * size; tries += 1) {
    const child = mutate(parent, rnd);
    if (out.some((o) => o.genome === child.genome) || banned.includes(lookKey(child.genome))) continue;
    out.push(child);
  }
  return out;
}

/** What the eye sees: every visible gene as a small category. */
export function look(g) {
  const kind = (i) => Math.floor(at(g, i) / 4);
  const sym = at(g, 7);
  return {
    eyes: 1 + Math.floor(at(g, 0) / 9), // 1-4
    eye: kind(1), mouth: kind(2), shape: kind(3), legs: kind(4), horns: kind(5), pattern: kind(6), // 0-8
    odd: sym < 18 ? 0 : 1 + Math.floor((sym - 18) / 6), // 0 = symmetrical, else which part isn't (1-3)
  };
}
export const lookKey = (g) => Object.values(look(g)).join('');

/** Length of life, energy, children, and sleep, from the genes. */
export function traits(g) {
  return {
    ...behaviour({ life: at(g, 8) / 35, energy: at(g, 9) / 35, brood: at(g, 10) / 35 }),
    rate: mutationRate(g),
    sleepsAt: Math.floor((at(g, 12) * 24) / RANGE), // UTC hour
  };
}

/** { asleep, until }: whether it sleeps at this moment, and when that changes. */
export function sleep(g, now) {
  const start = traits(g).sleepsAt * 3600;
  const since = (((now - start) % 86400) + 86400) % 86400;
  const len = SLEEP_HOURS * 3600;
  return since < len ? { asleep: true, until: now + len - since } : { asleep: false, until: now + 86400 - since };
}

const gap = (i, a, b) => {
  const d = Math.abs(a - b);
  return LINEAR.has(GENES[i]) ? d / 35 : Math.min(d, RANGE - d) / 18;
};

/** How far apart two genomes are: 0 = the same, 13 = as different as possible. */
export function distance(a, b) {
  let sum = 0;
  for (let i = 0; i < SIZE; i += 1) sum += gap(i, at(a, i), at(b, i));
  return sum;
}

/** Names of the genes that differ. */
export const changed = (a, b) => GENES.filter((_, i) => a[i] !== b[i]);
