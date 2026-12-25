// The automatic scientific name of a species: made from its first genome, so it is always the same. The
// syllables were chosen so that no two in a row make a word anyone would mind.
import { randomFrom } from './genome.js';

const HEAD = ['Bel', 'Cor', 'Dal', 'Fen', 'Gal', 'Hel', 'Lum', 'Mir', 'Nev', 'Ori', 'Pel', 'Quil', 'Ros', 'Sel', 'Tal', 'Vel', 'Xil', 'Zor'];
const MID = ['a', 'e', 'i', 'o', 'ari', 'eli', 'ino', 'ora', 'umi'];
const TAIL = ['dea', 'lia', 'mora', 'nella', 'phora', 'ria', 'tella', 'vora', 'xia'];
const SECOND = ['bel', 'cal', 'dor', 'fil', 'gran', 'lev', 'mir', 'nov', 'pal', 'ser', 'sol', 'tar', 'ver', 'vir'];
const END = ['ata', 'ella', 'ensis', 'ica', 'ida', 'ifera', 'ina', 'osa', 'ula'];

export function latinName(genome, id) {
  const r = randomFrom(`${genome}|${id}`);
  const of = (list) => list[Math.floor(r() * list.length)];
  return `${of(HEAD)}${of(MID)}${of(TAIL)} ${of(SECOND)}${of(END)}`;
}
