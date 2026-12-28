// The parts the game pictures are drawn with (art.js and art-more.js).

export const lg = (id, a, b, x2 = 1, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
export const rg = (id, a, b, r = 0.8, cx = 0.35, cy = 0.28) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`;
export const range = (n) => Array.from({ length: n }, (_, i) => i);

/* Card suits, about 10 units wide, centred on the origin. */
export const SUIT = {
  S: 'M0-5.5C1.8-2.8 5.5-1 5.5 1.9 5.5 4.5 2.3 5 .9 3.2L1.9 6H-1.9L-.9 3.2C-2.3 5-5.5 4.5-5.5 1.9-5.5-1-1.8-2.8 0-5.5Z',
  H: 'M0 5.5C-2.2 3-5.6.8-5.6-2.2-5.6-5.6-1.4-6.2 0-3.2 1.4-6.2 5.6-5.6 5.6-2.2 5.6.8 2.2 3 0 5.5Z',
  D: 'M0-6 4.6 0 0 6-4.6 0Z',
  C: 'M-1.9 6-.8 2.6C-2.4 4.3-5.5 3.5-5.5.8-5.5-1.5-3.6-2.4-2.2-1.9-3.5-4-2.1-6 0-6S3.5-4 2.2-1.9C3.6-2.4 5.5-1.5 5.5.8 5.5 3.5 2.4 4.3.8 2.6L1.9 6Z',
};
export const RED = '#e2364c';
export const INK = '#1f1d2b';

/* A playing card, 40×56, centred on (x, y). */
export const card = (x, y, rot, rank, suit, k = 1) => {
  const c = suit === 'H' || suit === 'D' ? RED : INK;
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${k})"><rect x="-20" y="-26.5" width="40" height="57" rx="5.5" fill="#000" opacity=".22"/><rect x="-20" y="-28" width="40" height="56" rx="5.5" fill="#fffdf8"/><rect x="-19.4" y="-27.4" width="38.8" height="54.8" rx="5" fill="none" stroke="#d9d2c4" stroke-width=".8"/>
<text x="-13" y="-14.5" font-family="Georgia,'Times New Roman',serif" font-size="13" font-weight="700" text-anchor="middle" fill="${c}">${rank}</text><path d="${SUIT[suit]}" transform="translate(-13 -7) scale(.62)" fill="${c}"/><path d="${SUIT[suit]}" transform="translate(3 6) scale(1.9)" fill="${c}"/></g>`;
};

export const PIPS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
/* A die face, `s` wide, centred on (x, y). */
export const die = (x, y, rot, s, v, face = '#fffdf8', pip = INK) => {
  const h = s / 2;
  return `<g transform="translate(${x} ${y}) rotate(${rot})"><rect x="${-h}" y="${-h + s * 0.1}" width="${s}" height="${s}" rx="${s * 0.24}" fill="#000" opacity=".28"/><rect x="${-h}" y="${-h}" width="${s}" height="${s}" rx="${s * 0.24}" fill="${face}"/><rect x="${-h + s * 0.05}" y="${-h + s * 0.04}" width="${s * 0.9}" height="${s * 0.42}" rx="${s * 0.2}" fill="#fff" opacity=".35"/>${PIPS[v].map(([a, b]) => `<circle cx="${a * s * 0.25}" cy="${b * s * 0.25}" r="${s * 0.085}" fill="${pip}"/>`).join('')}</g>`;
};

/* A round piece lying on a board seen from the front: a disc with an edge. */
export const puck = (x, y, r, top, side, extra = '') => `<g transform="translate(${x} ${y})"><ellipse cx="1.5" cy="${r * 0.52}" rx="${r * 1.04}" ry="${r * 0.6}" fill="#000" opacity=".28"/><path d="M${-r} 0V${r * 0.34}A${r} ${r * 0.6} 0 0 0 ${r} ${r * 0.34}V0Z" fill="${side}"/><ellipse rx="${r}" ry="${r * 0.6}" fill="${top}"/><ellipse rx="${r * 0.68}" ry="${r * 0.4}" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="${r * 0.1}"/>${extra}</g>`;

/* A board of n×n squares lying on the table (a square turned 45° and flattened). */
export const board = (n, size, a, b, edge, cy = 64) => {
  const q = size / n;
  let cells = '';
  for (const i of range(n * n)) if ((Math.floor(i / n) + (i % n)) % 2) cells += `<rect x="${(i % n) * q - size / 2}" y="${Math.floor(i / n) * q - size / 2}" width="${q}" height="${q}"/>`;
  return `<g transform="translate(80 ${cy + 6}) scale(1 .56) rotate(45)"><rect x="${-size / 2 - 5}" y="${-size / 2 - 5}" width="${size + 10}" height="${size + 10}" rx="4" fill="#000" opacity=".35"/></g><g transform="translate(80 ${cy}) scale(1 .56) rotate(45)"><rect x="${-size / 2 - 5}" y="${-size / 2 - 5}" width="${size + 10}" height="${size + 10}" rx="4" fill="${edge}"/><rect x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" fill="${a}"/><g fill="${b}">${cells}</g></g>`;
};
export const bgRect = (fill) => `<rect width="160" height="120" fill="${fill}"/>`;
const light = (id, cx = 0.5, cy = 0.1, o = 0.4) => [`<radialGradient id="${id}" cx="${cx}" cy="${cy}" r=".85"><stop offset="0" stop-color="#fff" stop-opacity="${o}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`, bgRect(`url(#${id})`)];
export const CROWN = 'M-14 8-17-7-7.5-.5 0-11 7.5-.5 17-7 14 8Z';

export const scene = (defs, body) => ({ defs, body });
export const L = (id, cx, cy, o) => light(`l_${id}`, cx, cy, o);
