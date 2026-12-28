// The pictures of the games, drawn here as SVG (no external images). One 160×120 scene per game:
// the whole scene is the cover on the home screen (COVER), its middle square is the icon (ART), which
// scripts/thumbs.mjs also renders to PNG for the inline-mode results.

const lg = (id, a, b, x2 = 1, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const rg = (id, a, b, r = 0.8, cx = 0.35, cy = 0.28) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`;
const range = (n) => Array.from({ length: n }, (_, i) => i);

/* Card suits, about 10 units wide, centred on the origin. */
const SUIT = {
  S: 'M0-5.5C1.8-2.8 5.5-1 5.5 1.9 5.5 4.5 2.3 5 .9 3.2L1.9 6H-1.9L-.9 3.2C-2.3 5-5.5 4.5-5.5 1.9-5.5-1-1.8-2.8 0-5.5Z',
  H: 'M0 5.5C-2.2 3-5.6.8-5.6-2.2-5.6-5.6-1.4-6.2 0-3.2 1.4-6.2 5.6-5.6 5.6-2.2 5.6.8 2.2 3 0 5.5Z',
  D: 'M0-6 4.6 0 0 6-4.6 0Z',
  C: 'M-1.9 6-.8 2.6C-2.4 4.3-5.5 3.5-5.5.8-5.5-1.5-3.6-2.4-2.2-1.9-3.5-4-2.1-6 0-6S3.5-4 2.2-1.9C3.6-2.4 5.5-1.5 5.5.8 5.5 3.5 2.4 4.3.8 2.6L1.9 6Z',
};
const RED = '#e2364c';
const INK = '#1f1d2b';

/* A playing card, 40×56, centred on (x, y). */
const card = (x, y, rot, rank, suit, k = 1) => {
  const c = suit === 'H' || suit === 'D' ? RED : INK;
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${k})"><rect x="-20" y="-26.5" width="40" height="57" rx="5.5" fill="#000" opacity=".22"/><rect x="-20" y="-28" width="40" height="56" rx="5.5" fill="#fffdf8"/><rect x="-19.4" y="-27.4" width="38.8" height="54.8" rx="5" fill="none" stroke="#d9d2c4" stroke-width=".8"/>
<text x="-13" y="-14.5" font-family="Georgia,'Times New Roman',serif" font-size="13" font-weight="700" text-anchor="middle" fill="${c}">${rank}</text><path d="${SUIT[suit]}" transform="translate(-13 -7) scale(.62)" fill="${c}"/><path d="${SUIT[suit]}" transform="translate(3 6) scale(1.9)" fill="${c}"/></g>`;
};

const PIPS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
/* A die face, `s` wide, centred on (x, y). */
const die = (x, y, rot, s, v, face = '#fffdf8', pip = INK) => {
  const h = s / 2;
  return `<g transform="translate(${x} ${y}) rotate(${rot})"><rect x="${-h}" y="${-h + s * 0.1}" width="${s}" height="${s}" rx="${s * 0.24}" fill="#000" opacity=".28"/><rect x="${-h}" y="${-h}" width="${s}" height="${s}" rx="${s * 0.24}" fill="${face}"/><rect x="${-h + s * 0.05}" y="${-h + s * 0.04}" width="${s * 0.9}" height="${s * 0.42}" rx="${s * 0.2}" fill="#fff" opacity=".35"/>${PIPS[v].map(([a, b]) => `<circle cx="${a * s * 0.25}" cy="${b * s * 0.25}" r="${s * 0.085}" fill="${pip}"/>`).join('')}</g>`;
};

/* A round piece lying on a board seen from the front: a disc with an edge. */
const puck = (x, y, r, top, side, extra = '') => `<g transform="translate(${x} ${y})"><ellipse cx="1.5" cy="${r * 0.52}" rx="${r * 1.04}" ry="${r * 0.6}" fill="#000" opacity=".28"/><path d="M${-r} 0V${r * 0.34}A${r} ${r * 0.6} 0 0 0 ${r} ${r * 0.34}V0Z" fill="${side}"/><ellipse rx="${r}" ry="${r * 0.6}" fill="${top}"/><ellipse rx="${r * 0.68}" ry="${r * 0.4}" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="${r * 0.1}"/>${extra}</g>`;

/* A board of n×n squares lying on the table (a square turned 45° and flattened). */
const board = (n, size, a, b, edge, cy = 64) => {
  const q = size / n;
  let cells = '';
  for (const i of range(n * n)) if ((Math.floor(i / n) + (i % n)) % 2) cells += `<rect x="${(i % n) * q - size / 2}" y="${Math.floor(i / n) * q - size / 2}" width="${q}" height="${q}"/>`;
  return `<g transform="translate(80 ${cy + 6}) scale(1 .56) rotate(45)"><rect x="${-size / 2 - 5}" y="${-size / 2 - 5}" width="${size + 10}" height="${size + 10}" rx="4" fill="#000" opacity=".35"/></g><g transform="translate(80 ${cy}) scale(1 .56) rotate(45)"><rect x="${-size / 2 - 5}" y="${-size / 2 - 5}" width="${size + 10}" height="${size + 10}" rx="4" fill="${edge}"/><rect x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" fill="${a}"/><g fill="${b}">${cells}</g></g>`;
};
const bgRect = (fill) => `<rect width="160" height="120" fill="${fill}"/>`;
const light = (id, cx = 0.5, cy = 0.1, o = 0.4) => [`<radialGradient id="${id}" cx="${cx}" cy="${cy}" r=".85"><stop offset="0" stop-color="#fff" stop-opacity="${o}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`, bgRect(`url(#${id})`)];
const CROWN = 'M-14 8-17-7-7.5-.5 0-11 7.5-.5 17-7 14 8Z';

const scene = (defs, body) => ({ defs, body });
const L = (id, cx, cy, o) => light(`l_${id}`, cx, cy, o);

const SCENES = {
  hokm: (() => {
    const [d, l] = L('hokm', 0.5, 0.15, 0.35);
    return scene(`${lg('hk1', '#0f8a62', '#053a2a')}${lg('hk2', '#ffe08a', '#f2a11f', 0, 1)}${d}`, `${bgRect('url(#hk1)')}${l}
<g fill="#fff" opacity=".05">${range(6).map((i) => `<path d="${SUIT[['S', 'H', 'C', 'D'][i % 4]]}" transform="translate(${14 + i * 27} ${i % 2 ? 100 : 18}) scale(2)"/>`).join('')}</g>
${card(43, 74, -27, 'Q', 'D', 0.98)}${card(66, 65, -9, 'K', 'H', 0.98)}${card(92, 65, 9, 'J', 'C', 0.98)}${card(116, 74, 27, 'A', 'S', 0.98)}
<g transform="translate(80 24)"><path d="${CROWN}" fill="#000" opacity=".25" transform="translate(0 2.5)"/><path d="${CROWN}" fill="url(#hk2)"/><rect x="-14" y="9.5" width="28" height="4" rx="2" fill="#f2a11f"/><circle cx="0" cy="-12" r="2.6" fill="#fff3c9"/><circle cx="-17" cy="-8" r="2.2" fill="#fff3c9"/><circle cx="17" cy="-8" r="2.2" fill="#fff3c9"/><circle cy="3.5" r="2.3" fill="${RED}"/></g>`);
  })(),

  haft: (() => {
    const [d, l] = L('haft', 0.5, 0.2, 0.35);
    return scene(`${lg('hf1', '#7a1fa8', '#2a0b4f')}${d}`, `${bgRect('url(#hf1)')}${l}
<g stroke="#ff5fa8" stroke-opacity=".28" stroke-width="7">${range(9).map((i) => `<path d="M80 66 ${80 + Math.cos((i * 2 * Math.PI) / 9) * 130} ${66 + Math.sin((i * 2 * Math.PI) / 9) * 130}"/>`).join('')}</g>
${card(45, 70, -20, '8', 'C', 0.86)}${card(115, 70, 20, '10', 'S', 0.86)}
<path d="M98 92C116 104 128 100 124 88" fill="none" stroke="#c2183f" stroke-width="4" stroke-linecap="round"/><path d="M124 89 117 90 125 79 131 91Z" fill="#c2183f"/>
<path d="M62 38C54 32 52 22 56 14 59 24 66 28 73 31ZM98 38C106 32 108 22 104 14 101 24 94 28 87 31Z" fill="#c2183f"/>
<g transform="translate(80 66)"><rect x="-25" y="-33" width="50" height="70" rx="7" fill="#000" opacity=".28"/><rect x="-25" y="-35" width="50" height="70" rx="7" fill="#fffdf8"/>
<text y="4" font-family="Georgia,'Times New Roman',serif" font-size="50" font-weight="700" text-anchor="middle" fill="${RED}">7</text>
<g fill="${INK}"><path d="M-17-19-6-14C-7-10-15-10-17-19ZM17-19 6-14C7-10 15-10 17-19Z"/></g><path d="M-12 17Q0 29 12 17Q0 22-12 17Z" fill="${INK}"/><path d="${SUIT.H}" transform="translate(-18 28) scale(.7)" fill="${RED}"/><path d="${SUIT.H}" transform="translate(18 28) scale(.7)" fill="${RED}"/></g>`);
  })(),

  bg: (() => {
    const [d, l] = L('bg', 0.4, 0, 0.25);
    const pt = (x, y, up, c) => `<path d="M${x - 8} ${y}h16l-8 ${up ? -46 : 46}Z" fill="${c}"/>`;
    return scene(`${lg('bg1', '#8c5630', '#4b2814')}${lg('bg2', '#12805c', '#0a5a41')}${rg('bgw', '#ffffff', '#dcd2be')}${rg('bgb', '#5b5966', '#1b1a22')}${d}`, `${bgRect('url(#bg1)')}<rect x="10" y="9" width="140" height="102" rx="8" fill="url(#bg2)"/><rect x="76" y="9" width="8" height="102" fill="url(#bg1)"/>
${range(8).map((i) => { const x = i < 4 ? 19 + i * 15.8 : 93 + (i - 4) * 15.8; return pt(x, 11, false, i % 2 ? '#a5462f' : '#ecd3a9') + pt(x, 109, true, i % 2 ? '#ecd3a9' : '#a5462f'); }).join('')}
${[[34.8, 19], [34.8, 32], [34.8, 45]].map(([x, y]) => `<circle cx="${x}" cy="${y + 1.5}" r="7.5" opacity=".3"/><circle cx="${x}" cy="${y}" r="7.4" fill="url(#bgw)"/><circle cx="${x}" cy="${y}" r="4.6" fill="none" stroke="#b9ab8f" stroke-width="1"/>`).join('')}
${[[124.6, 101], [124.6, 88], [124.6, 75], [93, 101]].map(([x, y]) => `<circle cx="${x}" cy="${y + 1.5}" r="7.5" opacity=".3"/><circle cx="${x}" cy="${y}" r="7.4" fill="url(#bgb)"/><circle cx="${x}" cy="${y}" r="4.6" fill="none" stroke="#77748a" stroke-width="1"/>`).join('')}
${l}${die(66, 66, -16, 26, 6)}${die(97, 54, 14, 26, 5, '#e2364c', '#fff')}`);
  })(),

  ludo: (() => {
    const [d, l] = L('ludo', 0.5, 0.1, 0.3);
    const pawn = (x, y, a, b) => `<g transform="translate(${x} ${y})"><ellipse cx="2" cy="15" rx="13" ry="5" opacity=".25"/><path d="M-11 13C-11 5-5 3-4.5-6H4.5C5 3 11 5 11 13 11 17.5-11 17.5-11 13Z" fill="${a}"/><circle cy="-11" r="8.5" fill="${a}"/><circle cx="-2.6" cy="-13.6" r="2.8" fill="#fff" opacity=".6"/><path d="M4.5-6C5 3 11 5 11 13 11 15 6 16.3 1 16.4 6 10 2 2 1-3Z" fill="${b}" opacity=".55"/></g>`;
    return scene(`${lg('ld1', '#5b4bd8', '#2b1d86')}${d}`, `${bgRect('url(#ld1)')}
<g transform="translate(80 62) rotate(-12)"><rect x="-62" y="-60" width="124" height="124" rx="12" opacity=".25"/><rect x="-62" y="-62" width="124" height="124" rx="12" fill="#fffaf0"/><rect x="-57" y="-57" width="44" height="44" rx="8" fill="#ef4444"/><rect x="13" y="-57" width="44" height="44" rx="8" fill="#22c55e"/><rect x="13" y="13" width="44" height="44" rx="8" fill="#f59e0b"/><rect x="-57" y="13" width="44" height="44" rx="8" fill="#3b82f6"/><g stroke="#cfc6b4" stroke-width="1">${range(5).map((i) => `<path d="M${-13 + i * 6.5}-57V57M-57 ${-13 + i * 6.5}H57"/>`).join('')}</g><rect x="-13" y="-13" width="26" height="26" fill="#fffaf0"/><path d="M-13-13 0 0-13 13Z" fill="#ef4444"/><path d="M-13-13 0 0 13-13Z" fill="#22c55e"/><path d="M13-13 0 0 13 13Z" fill="#f59e0b"/><path d="M-13 13 0 0 13 13Z" fill="#3b82f6"/></g>${l}
${pawn(48, 46, '#ff5a5a', '#a81d1d')}${pawn(112, 44, '#34d873', '#0f7a37')}${pawn(45, 90, '#5a9bff', '#1c4fae')}${pawn(118, 88, '#ffbe3d', '#b06a00')}${die(80, 66, 12, 32, 6)}`);
  })(),

  chess: (() => {
    const [d, l] = L('chess', 0.5, 0.05, 0.3);
    const base = 'M-17 27C-17 21-12 21-11 17H11C12 21 17 21 17 27Z';
    const king = `${base}M-10 16C-7 4-8-4-12-13H12C8-4 7 4 10 16ZM-13-14C-13-19-6-21 0-21S13-19 13-14ZM-1.8-22V-26H-5V-29.5H-1.8V-33H1.8V-29.5H5V-26H1.8V-22Z`;
    const pawnP = 'M-13 20C-13 14-8 14-8 10H8C8 14 13 14 13 20ZM-6 9C-4 2-4-2-4-5H4C4-2 4 2 6 9ZM0-19A8 8 0 0 1 5.5-5H-5.5A8 8 0 0 1 0-19Z';
    return scene(`${lg('ch1', '#33477a', '#131a35')}${lg('chw', '#ffffff', '#cfc3a9', 1, 0)}${lg('chb', '#575a78', '#15162a', 1, 0)}${d}`, `${bgRect('url(#ch1)')}${l}${board(6, 100, '#ecd9b5', '#a9764a', '#5c3a22', 78)}
<g transform="translate(112 62) scale(.95)"><ellipse cx="3" cy="27" rx="19" ry="6" opacity=".35"/><path d="${king}" fill="url(#chb)" stroke="#0c0d1a" stroke-width="1.2" stroke-linejoin="round"/></g>
<g transform="translate(40 76) scale(.95)"><ellipse cx="3" cy="20" rx="15" ry="5" opacity=".3"/><path d="${pawnP}" fill="url(#chb)" stroke="#0c0d1a" stroke-width="1.2" stroke-linejoin="round"/></g>
<g transform="translate(74 67) scale(1.35)"><ellipse cx="3" cy="27" rx="19" ry="6" opacity=".35"/><path d="${king}" fill="url(#chw)" stroke="#6b5636" stroke-width="1.1" stroke-linejoin="round"/></g>`);
  })(),

  checkers: (() => {
    const [d, l] = L('checkers', 0.5, 0.05, 0.4);
    return scene(`${lg('ck1', '#ff8a4c', '#b42318')}${d}`, `${bgRect('url(#ck1)')}${l}${board(6, 104, '#ffe9c9', '#7a2b22', '#4a1812', 70)}
${puck(36, 68, 13, '#fff4df', '#cbb58f')}${puck(80, 38, 13, '#3a3546', '#1a1722')}${puck(125, 66, 13, '#3a3546', '#1a1722')}
${puck(80, 92, 19, '#fff4df', '#cbb58f')}${puck(80, 84, 19, '#fff4df', '#cbb58f')}${puck(80, 76, 19, '#fff4df', '#cbb58f', `<path d="${CROWN}" transform="scale(.62 .42)" fill="#f2a11f" stroke="#a96a08" stroke-width="1.5"/>`)}`);
  })(),

  domino: (() => {
    const [d, l] = L('domino', 0.3, 0.1, 0.35);
    const half = (y, v) => PIPS[v] ? PIPS[v].map(([a, b]) => `<circle cx="${a * 7.5}" cy="${y + b * 7.5}" r="2.9" fill="${INK}"/>`).join('') : '';
    const tile = (x, y, rot, a, b, k = 1) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${k})"><rect x="-14" y="-25" width="28" height="56" rx="6" opacity=".28"/><rect x="-14" y="-25.5" width="28" height="55" rx="6" fill="#c9bda4"/><rect x="-14" y="-28" width="28" height="55" rx="6" fill="#fffaf0"/><path d="M-10-.5H10" stroke="#c9bda4" stroke-width="1.8" stroke-linecap="round"/><circle cy="-.5" r="2.2" fill="#f2a11f"/>${half(-14.5, a)}${half(13.5, b)}</g>`;
    return scene(`${lg('dm1', '#13b5a6', '#0a4b6b')}${d}`, `${bgRect('url(#dm1)')}${l}<g stroke="#fff" stroke-opacity=".07" stroke-width="10">${range(7).map((i) => `<path d="M${-40 + i * 36} 130 ${40 + i * 36}-10"/>`).join('')}</g>
${tile(32, 58, -24, 3, 5)}${tile(128, 66, 22, 1, 4)}${tile(80, 60, 6, 6, 6, 1.28)}`);
  })(),

  sea: (() => {
    const [d, l] = L('sea', 0.75, 0.05, 0.5);
    const wave = (y, c, o, s) => `<path d="M${s - 40} ${y}${range(8).map(() => 'q8-6 16 0t16 0').join('')}V130H-40Z" fill="${c}" opacity="${o}"/>`;
    return scene(`${lg('se1', '#7fd4ff', '#1a62c9', 0, 1)}${lg('se2', '#5d6b86', '#2b3550', 0, 1)}${d}`, `${bgRect('url(#se1)')}${l}<g fill="#fff" opacity=".65"><path d="M14 30c0-7 10-9 13-3 6-3 12 1 11 6H15c-2 0-2-2-1-3zM118 22c0-6 8-7 10-2 5-2 9 1 8 5h-17c-2 0-2-2-1-3z"/></g>
${wave(74, '#2f86e0', 1, 0)}
<g transform="translate(76 62)"><path d="M-54 12H54L42 32H-42Z" fill="url(#se2)"/><path d="M-54 12H54L52.5 15.5H-52Z" fill="#e2364c"/><path d="M-26 12V0H-6V-14H14V0H28V12Z" fill="#8b98b3"/><path d="M-6-14H14V-10H-6ZM-26 0H-6V4H-26Z" fill="#aeb9cf"/><path d="M1-14V-30H5V-14Z" fill="#4a5672"/><path d="M5-30H20L15-25.5 20-21H5Z" fill="#ffc24b"/><path d="M-28 5-46-1-44.5-5-26 0ZM30 5 48-1 46.5-5 28 0Z" fill="#4a5672"/><g fill="#24304a"><circle cx="-1" cy="-5" r="1.8"/><circle cx="4.5" cy="-5" r="1.8"/><circle cx="10" cy="-5" r="1.8"/><circle cx="-28" cy="22" r="2.3"/><circle cx="-14" cy="22" r="2.3"/><circle cy="22" r="2.3"/><circle cx="14" cy="22" r="2.3"/><circle cx="28" cy="22" r="2.3"/></g></g>
${wave(90, '#1c68c4', 1, -10)}${wave(103, '#134b96', 1, 4)}
<g transform="translate(112 78)" fill="none" stroke="#fff"><circle r="17" stroke-width="3"/><circle r="7" stroke-width="2.2" stroke="#ff4d63"/><path d="M0-24V-11M0 24V11M-24 0H-11M24 0H11" stroke-width="3" stroke-linecap="round"/></g>`);
  })(),

  four: (() => {
    const [d, l] = L('four', 0.5, 0, 0.35);
    const G = { '1,0': 'y', '2,0': 'r', '3,0': 'y', '4,0': 'y', '5,0': 'r', '1,1': 'r', '2,1': 'W', '3,1': 'r', '4,1': 'y', '2,2': 'y', '3,2': 'W', '4,2': 'r', '4,3': 'W', '1,2': 'y' };
    let holes = '';
    for (const c of range(7)) for (const r of range(4)) {
      const v = G[`${c},${r}`];
      const x = 26 + c * 18;
      const y = 104 - r * 18.5;
      holes += `<circle cx="${x}" cy="${y}" r="7.6" fill="${v === 'y' ? 'url(#fr3)' : v ? 'url(#fr2)' : '#122a6b'}"/>${v ? '' : `<path d="M${x - 7.6} ${y}a7.6 7.6 0 0 1 15.2 0a8 6.5 0 0 0-15.2 0z" opacity=".35"/>`}${v === 'W' ? `<circle cx="${x}" cy="${y}" r="7.6" fill="none" stroke="#fff" stroke-width="2.2"/>` : ''}`;
    }
    return scene(`${lg('fr1', '#ffd15c', '#ff8a3d')}${rg('fr2', '#ff8b93', '#d4213c')}${rg('fr3', '#fff0a6', '#f0a40c')}${lg('fr4', '#3f7bff', '#1d44c4', 0, 1)}${d}`, `${bgRect('url(#fr1)')}${l}
<rect x="10" y="37" width="140" height="90" rx="10" opacity=".2"/><rect x="12" y="35" width="136" height="90" rx="10" fill="url(#fr4)"/><rect x="12" y="35" width="136" height="5" rx="2.5" fill="#fff" opacity=".3"/>${holes}
<g transform="translate(116 20)"><circle r="11" cy="1.5" opacity=".2"/><circle r="11" fill="url(#fr2)"/><circle r="6.8" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.6"/><path d="M-5-19v6M5-19v6" stroke="#fff" stroke-width="2.2" stroke-linecap="round" opacity=".7"/></g>`);
  })(),

  mancala: (() => {
    const [d, l] = L('mancala', 0.5, 0, 0.35);
    const C = ['#ff5d6c', '#3aa7ff', '#ffc24b', '#27c08a', '#a77bff', '#f4f6ff'];
    const pit = (x, y, n, i) => `<ellipse cx="${x}" cy="${y}" rx="13" ry="11" fill="#5b3015"/><path d="M${x - 13} ${y}a13 11 0 0 1 26 0a14 9 0 0 0-26 0z" opacity=".3"/><path d="M${x - 12} ${y + 4}a13 11 0 0 0 24 0" fill="none" stroke="#e8b27a" stroke-width="1.4" stroke-linecap="round"/>${range(n).map((k) => { const a = k * 2.4 + i; const r = k ? 3 + 1.9 * Math.sqrt(k) : 0; return `<circle cx="${(x + Math.cos(a) * r * 1.15).toFixed(1)}" cy="${(y + 1 + Math.sin(a) * r).toFixed(1)}" r="3.3" fill="${C[(i + k) % 6]}"/><circle cx="${(x + Math.cos(a) * r * 1.15 - 1).toFixed(1)}" cy="${(y + Math.sin(a) * r).toFixed(1)}" r="1" fill="#fff" opacity=".8"/>`; }).join('')}`;
    return scene(`${lg('mc1', '#f7c873', '#c9642a')}${lg('mc2', '#b46e38', '#7a4120', 0, 1)}${d}`, `${bgRect('url(#mc1)')}${l}<g fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="3">${range(5).map((i) => `<circle cx="80" cy="60" r="${50 + i * 14}"/>`).join('')}</g>
<g transform="rotate(-7 80 60)"><rect x="4" y="29" width="152" height="69" rx="26" opacity=".28"/><rect x="4" y="25" width="152" height="69" rx="26" fill="#5b3015"/><rect x="4" y="22" width="152" height="69" rx="26" fill="url(#mc2)"/>
${pit(47, 41, 4, 0)}${pit(80, 41, 0, 1)}${pit(113, 41, 6, 2)}${pit(47, 71, 3, 3)}${pit(80, 71, 7, 4)}${pit(113, 71, 2, 5)}<rect x="11" y="36" width="17" height="41" rx="8.5" fill="#5b3015"/><rect x="132" y="36" width="17" height="41" rx="8.5" fill="#5b3015"/>${[[19.5, 48], [18, 57], [21, 66], [140, 45], [141, 54], [138, 62], [142, 69]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="3.3" fill="${C[i % 6]}"/>`).join('')}</g>`);
  })(),

  yacht: (() => {
    const [d, l] = L('yacht', 0.5, 0.1, 0.4);
    return scene(`${lg('ya1', '#2747b8', '#0c1547')}${lg('ya2', '#ffe08a', '#f2a11f')}${d}`, `${bgRect('url(#ya1)')}${l}
<g fill="#ffd76a">${[[18, 22, 1], [142, 26, 1.2], [128, 100, 0.8], [30, 98, 0.9], [80, 12, 0.8]].map(([x, y, k]) => `<path transform="translate(${x} ${y}) scale(${k})" d="M0-7 1.8-1.8 7 0 1.8 1.8 0 7-1.8 1.8-7 0-1.8-1.8Z"/>`).join('')}</g>
<g fill="none" stroke="#fff" stroke-opacity=".2" stroke-width="2.5" stroke-linecap="round"><path d="M20 62Q34 34 60 34M142 66Q134 38 104 34"/></g>
${die(44, 50, -18, 31, 6)}${die(114, 46, 15, 31, 6)}${die(36, 88, 10, 29, 6)}${die(122, 86, -12, 29, 6)}${die(80, 70, 6, 42, 6, 'url(#ya2)', '#5b3500')}`);
  })(),

  mines: (() => {
    const [d, l] = L('mines', 0.5, 0, 0.3);
    const cell = (c, r, body, open) => { const x = 20 + c * 24; const y = 2 + r * 24; return open ? `<rect x="${x + 1}" y="${y + 1}" width="22" height="22" rx="5" fill="#e9eefb"/>${body}` : `<rect x="${x + 1}" y="${y + 2.5}" width="22" height="22" rx="5" fill="#2b3a86"/><rect x="${x + 1}" y="${y}" width="22" height="22" rx="5" fill="#6d86f2"/><rect x="${x + 3}" y="${y + 1.5}" width="18" height="7" rx="3.5" fill="#fff" opacity=".22"/>${body}`; };
    const num = (c, r, v, col) => cell(c, r, `<text x="${32 + c * 24}" y="${19 + r * 24}" font-family="Inter,Arial,sans-serif" font-size="15" font-weight="800" text-anchor="middle" fill="${col}">${v}</text>`, true);
    const flag = (c, r, col) => cell(c, r, `<path transform="translate(${28 + c * 24} ${4 + r * 24})" d="M0 0V15" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path transform="translate(${28 + c * 24} ${4 + r * 24})" d="M1 0 11 4 1 8Z" fill="${col}"/>`);
    const plain = (c, r) => cell(c, r, '');
    return scene(`${lg('mn1', '#3b4cc0', '#171c55')}${rg('mn2', '#6b6f88', '#14151f')}${d}`, `${bgRect('url(#mn1)')}
<g transform="rotate(-6 80 60)">${[[-1, 0], [0, 0], [4, 0], [5, 0], [-1, 1], [0, 1], [5, 1], [-1, 2], [5, 2], [-1, 3], [0, 3], [4, 3], [5, 3], [-1, 4], [0, 4], [3, 4], [4, 4], [5, 4]].map(([c, r]) => plain(c, r)).join('')}${num(1, 0, 1, '#2f6bff')}${num(2, 0, 2, '#12905e')}${num(3, 0, 1, '#2f6bff')}${num(4, 1, 2, '#12905e')}${num(0, 2, 1, '#2f6bff')}${num(4, 2, 1, '#2f6bff')}${num(1, 3, 2, '#12905e')}${num(2, 3, 3, '#e2364c')}${num(1, 1, 3, '#e2364c')}${flag(3, 3, '#ff4f8b')}${flag(1, 4, '#ffc24b')}${num(2, 4, 1, '#2f6bff')}</g>${l}
<g transform="translate(82 54)"><circle r="25" cy="3" opacity=".3"/><g stroke="#14151f" stroke-width="6" stroke-linecap="round">${range(8).map((i) => `<path d="M0 0 ${(Math.cos((i * Math.PI) / 4) * 26).toFixed(1)} ${(Math.sin((i * Math.PI) / 4) * 26).toFixed(1)}"/>`).join('')}</g><circle r="20" fill="url(#mn2)"/><ellipse cx="-7" cy="-8" rx="5.5" ry="4" fill="#fff" opacity=".75" transform="rotate(-35 -7 -8)"/></g>
<g fill="#ffc24b"><path transform="translate(104 27)" d="M0-9 2.5-2.5 9 0 2.5 2.5 0 9-2.5 2.5-9 0-2.5-2.5Z"/></g>`);
  })(),

  reversi: (() => {
    const [d, l] = L('reversi', 0.5, 0, 0.3);
    return scene(`${lg('rv1', '#22b07d', '#064536')}${d}`, `${bgRect('url(#rv1)')}${l}${board(4, 112, '#0f7a57', '#0c6a4b', '#063c2c', 66)}
${puck(80, 33, 15, '#fdfaf2', '#26242e')}${puck(47, 52, 15, '#33313d', '#e9e2d2')}${puck(114, 52, 15, '#fdfaf2', '#26242e')}${puck(80, 95, 17, '#33313d', '#e9e2d2')}
<g transform="translate(80 62) rotate(-24)"><ellipse cx="3" cy="20" rx="18" ry="6" opacity=".25"/><ellipse rx="9" ry="19" fill="#26242e"/><ellipse cx="4" rx="9" ry="19" fill="#fdfaf2"/></g>`);
  })(),

  dots: scene(`${lg('dt1', '#fff7e3', '#f2dcae')}${lg('dt2', '#ffcf5a', '#f29a1f', 0, 1)}`, `${bgRect('url(#dt1)')}<g stroke="#7db4e8" stroke-opacity=".3" stroke-width="1">${range(8).map((i) => `<path d="M0 ${8 + i * 15}H160"/>`).join('')}</g><path d="M14 0V120" stroke="#ff7a8a" stroke-opacity=".5" stroke-width="1.5"/>
<g transform="rotate(-5 80 60)"><rect x="33" y="17" width="29" height="29" rx="3" fill="#3a8bff" opacity=".8"/><rect x="62" y="46" width="29" height="29" rx="3" fill="#ff4f8b" opacity=".8"/><rect x="33" y="46" width="29" height="29" rx="3" fill="#3a8bff" opacity=".8"/><rect x="91" y="17" width="29" height="29" rx="3" fill="#ff4f8b" opacity=".8"/>
<g fill="none" stroke="#2b2540" stroke-width="4.2" stroke-linecap="round"><path d="M33 17H62V75H33ZM62 46H120V17H91V75H62M33 46H62M33 75V104H62"/></g><g fill="#2b2540">${range(16).map((i) => `<circle cx="${33 + (i % 4) * 29}" cy="${17 + Math.floor(i / 4) * 29}" r="4.6"/>`).join('')}</g></g>
<g transform="translate(64 101) rotate(-38)"><path d="M2 5H70a5 5 0 0 1 0 8H8Z" opacity=".18"/><path d="M0 0 13-6H62V6H13Z" fill="url(#dt2)"/><path d="M13-6H62V-2H13Z" fill="#fff" opacity=".35"/><path d="M0 0 13-6V6Z" fill="#f6d9b0"/><path d="M0 0 5-2.3V2.3Z" fill="#2b2540"/><rect x="62" y="-6" width="6" height="12" fill="#b9c0cf"/><path d="M68-6h5a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-5Z" fill="#ff7a8a"/></g>`),

  ttt: (() => {
    const [d, l] = L('ttt', 0.5, 0.3, 0.22);
    const X = (x, y, k = 1) => `<g transform="translate(${x} ${y}) scale(${k})" stroke-linecap="round"><path d="M-9-9 9 9M9-9-9 9" stroke="#ff2f63" stroke-width="12" opacity=".28"/><path d="M-9-9 9 9M9-9-9 9" stroke="url(#tt2)" stroke-width="6.5"/></g>`;
    const O = (x, y) => `<circle cx="${x}" cy="${y}" r="10" fill="none" stroke="#2f8bff" stroke-width="12" opacity=".25"/><circle cx="${x}" cy="${y}" r="10" fill="none" stroke="url(#tt3)" stroke-width="6"/>`;
    return scene(`${lg('tt1', '#3a1f78', '#130a35')}${lg('tt2', '#ff8fa6', '#ff2f63')}${lg('tt3', '#8fe0ff', '#2f8bff')}${d}`, `${bgRect('url(#tt1)')}${l}<g stroke="#b79bff" stroke-opacity=".55" stroke-width="4" stroke-linecap="round"><path d="M62 10V110M98 10V110M30 42H130M30 78H130"/></g>
${X(44, 25)}${O(80, 25)}${O(44, 60)}${X(80, 60, 1.1)}${X(116, 95)}${O(116, 25)}<path d="M32 13 128 107" stroke="#ffd76a" stroke-width="4.5" stroke-linecap="round" opacity=".95"/>`);
  })(),

  rps: (() => {
    const [d, l] = L('rps', 0.5, 0.1, 0.35);
    return scene(`${lg('rp1', '#ff9a56', '#d6336c')}${rg('rp2', '#f4f6fb', '#8b93a8')}${lg('rp3', '#7be0ff', '#2f7bff')}${d}`, `${bgRect('url(#rp1)')}${l}<g fill="#fff" opacity=".12"><path d="M80 60 34-20H70ZM80 60 190 20V60ZM80 60 60 150H110ZM80 60-20 70V110Z"/></g>
<g transform="translate(44 44)"><ellipse cx="2" cy="22" rx="24" ry="7" opacity=".22"/><path d="M-24 6C-26-8-14-21-1-21 13-22 26-11 25 4 24 17 13 22 0 22S-22 18-24 6Z" fill="url(#rp2)"/><path d="M-12-8Q-5-14 3-11M8 3Q14 0 17 6M-12 9Q-7 13-1 10" fill="none" stroke="#6d758b" stroke-width="2.4" stroke-linecap="round"/></g>
<g transform="translate(117 42) rotate(10)"><rect x="-17" y="-20" width="36" height="46" rx="3" opacity=".22"/><path d="M-18-23H10L18-15V23H-18Z" fill="#fff"/><path d="M10-23V-15H18Z" fill="#cdd5e6"/><path d="M-11-9H9M-11-1H11M-11 7H11M-11 15H2" stroke="#b5c0d8" stroke-width="2.8" stroke-linecap="round"/></g>
<g transform="translate(80 84) rotate(-90)"><g stroke="#e9eef8" stroke-width="6" stroke-linecap="round"><path d="M-6-3 32 10M-6 3 32-10"/></g><circle cx="7" r="2.6" fill="#6d758b"/><g fill="none" stroke="url(#rp3)" stroke-width="5"><ellipse cx="-16" cy="-9" rx="10" ry="7.5" transform="rotate(20 -16 -9)"/><ellipse cx="-16" cy="9" rx="10" ry="7.5" transform="rotate(-20 -16 9)"/></g></g>`);
  })(),

  codeword: (() => {
    const [d, l] = L('codeword', 0.5, 0, 0.35);
    const tile = (x, y, r, ch, bg, fg) => `<g transform="translate(${x} ${y}) rotate(${r})"><rect x="-13" y="-13" width="26" height="31" rx="6" opacity=".25"/><rect x="-13" y="-16" width="26" height="31" rx="6" fill="${bg}"/><text y="7" font-family="Inter,Arial,sans-serif" font-size="20" font-weight="800" text-anchor="middle" fill="${fg}">${ch}</text></g>`;
    return scene(`${lg('cw1', '#16b8a6', '#1b4f9c')}${lg('cw2', '#ffe08a', '#f2a11f', 0, 1)}${d}`, `${bgRect('url(#cw1)')}${l}
${tile(37, 38, -8, 'P', '#fff', '#125d77')}${tile(66, 33, 4, 'L', '#fff', '#125d77')}${tile(95, 36, -4, 'A', '#ffc24b', '#5b3a00')}${tile(124, 40, 9, 'Y', '#fff', '#125d77')}
<g transform="translate(80 82)"><rect x="-21" y="-9" width="42" height="35" rx="8" opacity=".25"/><path d="M-12-8V-15A12 12 0 0 1 12-15V-8" fill="none" stroke="#e8eefc" stroke-width="6"/><rect x="-21" y="-11" width="42" height="35" rx="8" fill="url(#cw2)"/><circle cy="3" r="5" fill="#5b3a00"/><path d="M-2.2 4H2.2L3.5 14H-3.5Z" fill="#5b3a00"/></g>
<g font-family="Inter,Arial,sans-serif" font-size="13" font-weight="800" text-anchor="middle" fill="#fff"><circle cx="32" cy="86" r="13" fill="#fff" fill-opacity=".2"/><text x="32" y="90.5">3</text><circle cx="128" cy="86" r="13" fill="#fff" fill-opacity=".2"/><text x="128" y="90.5">1</text></g>`);
  })(),

  fusion: (() => {
    const [d, l] = L('fusion', 0.5, 0.45, 0.35);
    const block = (x, y, s, v, id, r = 0) => `<g transform="translate(${x} ${y}) rotate(${r})"><rect x="${-s / 2}" y="${-s / 2 + 3}" width="${s}" height="${s}" rx="${s * 0.25}" opacity=".3"/><rect x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="${s * 0.25}" fill="url(#${id})"/><rect x="${-s / 2 + s * 0.08}" y="${-s / 2 + s * 0.06}" width="${s * 0.84}" height="${s * 0.36}" rx="${s * 0.18}" fill="#fff" opacity=".28"/><text y="${s * 0.18}" font-family="Inter,Arial,sans-serif" font-size="${s * 0.52}" font-weight="800" text-anchor="middle" fill="#fff">${v}</text></g>`;
    return scene(`${lg('fu1', '#43208a', '#12093a')}${lg('fu2', '#5ee0ff', '#3a8bff')}${lg('fu3', '#c39bff', '#6c4bff')}${lg('fu4', '#ff9ccf', '#ff3f82')}${lg('fu5', '#ffe07a', '#ff8f2e')}${d}`, `${bgRect('url(#fu1)')}${l}<g fill="none" stroke="#ff9ccf" stroke-opacity=".5" stroke-width="2"><ellipse cx="80" cy="60" rx="62" ry="24" transform="rotate(24 80 60)"/><ellipse cx="80" cy="60" rx="62" ry="24" transform="rotate(-24 80 60)"/></g>
${block(35, 34, 27, 1, 'fu2', -10)}${block(126, 33, 27, 2, 'fu3', 10)}${block(33, 88, 27, 3, 'fu4', 8)}${block(127, 88, 27, 1, 'fu2', -8)}${block(80, 60, 46, 7, 'fu5')}
<g fill="#fff">${[[58, 26], [104, 95], [100, 24], [56, 96]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2"/>`).join('')}</g>`);
  })(),
};

const make = (viewBox, pre, post, extra = '') => Object.fromEntries(Object.entries(SCENES).map(([g, s]) => [
  g, `<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg"${extra}><defs>${s.defs}</defs>${pre}${s.body}${post}</svg>`,
]));

/* The whole scene; it fills whatever box it is put in. */
export const COVER = make('0 0 160 120', '', '', ' preserveAspectRatio="xMidYMid slice"');
/* Its middle square with round corners. */
export const ART = make('20 0 120 120', '<clipPath id="art-round"><rect x="20" width="120" height="120" rx="28"/></clipPath><g clip-path="url(#art-round)">', '</g>');
