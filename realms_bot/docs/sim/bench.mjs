// node bench.mjs : what a night costs with 40 countries. CPU of the pure function, and the size of what is stored.
import { GAME } from './config.mjs';
import { night } from '../../tgcloud/lib/night.js';
import { makeMap } from '../../tgcloud/lib/hexmap.js';
import { playSeason } from './season.mjs';

const nights = [];
let map;
playSeason(GAME, 1, { spy(before, input, res, day, m) { map = m; nights.push({ before, input, res }); } });
const time = (fn, n) => { const t = performance.now(); for (let i = 0; i < n; i += 1) fn(i); return (performance.now() - t) / n; };
const cold = time(() => night(GAME, map, nights[20].before, nights[20].input), 1);
const warm = time((i) => night(GAME, map, nights[i % 28].before, nights[i % 28].input), 560);
const parse = time((i) => JSON.parse(JSON.stringify(nights[i % 28].res)), 280);
const mapMs = time((i) => makeMap(GAME, i + 100), 20);
const size = (v) => Buffer.byteLength(JSON.stringify(v));
/** The stored form: two characters per cell instead of a JSON list. */
const packed = (s) => ({ ...s, owner: s.owner.map((o) => String.fromCharCode(48 + o + 1)).join(''), fort: s.fort.join('') });
const max = (f) => Math.max(...nights.map(f));
console.log(`a night, 40 countries: ${cold.toFixed(1)} ms cold, ${warm.toFixed(2)} ms warm; JSON there and back ${parse.toFixed(2)} ms; a new map ${mapMs.toFixed(0)} ms`);
console.log(`largest night: state ${size(packed(nights[27].res.state))} B, input ${max((n) => size(n.input))} B, events ${max((n) => size(n.res.events))} B`);
console.log(`loop of 3e8 steps (the platform: about 1 s): ${time(() => { let x = 0; for (let i = 0; i < 3e8; i += 1) x = (x + i) | 0; return x; }, 1).toFixed(0)} ms`);
