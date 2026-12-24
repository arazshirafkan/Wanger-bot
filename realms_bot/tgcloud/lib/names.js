// Country names: what is allowed, and invented ones to start from. Names are always shown through esc().
import { NAME_MAX } from './rules.js';

const A = ['Ar', 'Bel', 'Cal', 'Dor', 'El', 'Fen', 'Gal', 'Hel', 'Il', 'Jor', 'Kal', 'Lor', 'Mir', 'Nor', 'Or', 'Pel', 'Quel', 'Ros', 'Sil', 'Tor', 'Ul', 'Val', 'Wyn', 'Zan'];
const B = ['a', 'e', 'i', 'o', 'u', 'ae', 'ia'];
const C = ['dor', 'land', 'mar', 'nia', 'ria', 'thas', 'veld', 'wen', 'gard', 'lis', 'mor', 'ren'];

export const inventName = (random = Math.random) => {
  const pick = (l) => l[Math.floor(random() * l.length)];
  return pick(A) + pick(B) + pick(C);
};

// Only the plainest insults; the rest is what reports and the owner's panel are for.
const BAD = ['fuck', 'shit', 'cunt', 'nigg', 'faggot', 'whore', 'porn', 'nazi', 'hitler', 'کیر', 'کسکش', 'جنده', 'کونی', 'کصکش', 'گایید', 'хуй', 'хуе', 'пизд', 'ебан', 'сука', 'бляд',
  'puta', 'mierda', 'putain', 'salope', 'hurensohn', 'fotze', 'orospu', 'siktir', 'caralho', 'شرموط', 'قحبة', '傻逼', '操你', 'kontol', 'ngentot', 'memek'];

/** The cleaned name, or null when it isn't allowed: 2-24 characters, letters and digits, no link, no insult. */
export function cleanName(input) {
  const s = String(input || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
  const n = [...s].length;
  if (n < 2 || n > NAME_MAX) return null;
  if (!/^[\p{L}\p{M}\p{N}\u200c '’\-]+$/u.test(s) || !/\p{L}{2}/u.test(s)) return null; // no @, dots, slashes, emoji or invisible characters
  const flat = s.toLowerCase().replace(/[\s\u200c'’\-]/g, '').replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's');
  if (BAD.some((w) => flat.includes(w)) || /(https?|www|tme|telegramme)/.test(flat)) return null;
  return s;
}
