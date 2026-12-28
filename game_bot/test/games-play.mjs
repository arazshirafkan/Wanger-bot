// The taps of test/games-ui.mjs: PLAY[game] makes at least one move by hand on that game's board.
let count = 0;
/* A room id the app accepts (12 letters and digits); opening its link creates the room. */
export const createRoomFor = (game) => `${game.replace(/[^a-z0-9]/gi, '')}UiGameRoom${count++}`.padEnd(12, 'x').slice(-12);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* Waits until it is this player's move and the board has finished showing the others' moves. */
async function myMove(c, ready, ms = 15000) {
  await wait(450); /* the page has shown the answer to the last move */
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await c.room();
    if (r.status !== 'playing') return null;
    if (c.due(r) && (!ready || (await c.p.locator(ready).count()))) return r;
    await wait(150);
  }
  throw new Error(`no turn within ${ms} ms (waiting for ${ready})`);
}
/* Runs `act`, then checks that the room moved on: the tap was a move. */
async function made(c, name, act) {
  const before = (await c.room()).ver;
  await act();
  for (let i = 0; i < 40; i += 1) {
    if ((await c.room()).ver > before) { c.tapped.push(name); return; }
    await wait(100);
  }
  throw new Error(`tapping "${name}" made no move`);
}
const primary = '.acts .btn.primary:not([disabled])';
const card = (c, i) => c.p.locator('.hand .pcard').nth(i);
/* Taps the card `code` in the hand: found by its corner text. */
const RANK = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J' };
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const find = (c, code, spanish) => c.p.locator('.hand .pcard').filter({ hasText: spanish ? code.slice(1) : `${RANK[code.slice(1)] || code.slice(1)}${SUIT[code[0]]}` }).first();
const tap = async (c, code) => find(c, code).click({ position: { x: 8, y: 12 } });
const trick = async (c, n = 2) => {
  for (let k = 0; k < n; k += 1) {
    const r = await myMove(c, '.your-turn');
    if (!r) return;
    const { card: x } = c.mod.auto(r.state, c.seat, Math.random);
    await tap(c, x);
    await made(c, `play ${x}`, () => tap(c, x));
  }
};
const choose = async (c, cards, name) => {
  for (const x of cards) await tap(c, x);
  await made(c, name, () => c.p.click(primary));
};

export const PLAY = {
  async hearts(c) {
    let r = await myMove(c, '.acts .btn');
    await choose(c, r.state.hands[c.seat].slice(0, 3), 'pass');
    await trick(c);
  },
  async spades(c) {
    await myMove(c, '.bid-grid');
    await c.shot('1b-bid');
    await made(c, 'bid', () => c.p.locator('.bid-grid button').nth(3).click());
    await trick(c);
  },
  async shelem(c) {
    let r = await myMove(c, '.acts .btn');
    await c.shot('1b-bid');
    if (r.state.phase === 'bid') await made(c, 'bid', () => c.p.click(r.state.bid < 160 ? primary : '.acts .btn.secondary'));
    r = await myMove(c);
    if (r.state.phase === 'bid') await made(c, 'pass', () => c.p.click('.acts .btn.secondary'));
    for (r = await myMove(c); r.state.phase === 'bid'; r = await myMove(c)) await made(c, 'pass', () => c.p.click('.acts .btn.secondary'));
    if (r.state.phase === 'floor') {
      await c.p.waitForSelector('.acts .btn');
      await choose(c, c.mod.auto(r.state, c.seat).cards, 'bury');
    }
    await trick(c, 2);
  },
  async big2(c) {
    for (let k = 0; k < 2; k += 1) {
      const r = await myMove(c, '.acts .btn');
      if (!r) return;
      const a = c.mod.auto(r.state, c.seat, Math.random);
      if (a.type === 'pass') await made(c, 'pass', () => c.p.click('.acts .btn.secondary'));
      else await choose(c, a.cards, 'play');
    }
  },
  async bluff(c) {
    for (let k = 0; k < 2; k += 1) {
      const r = await myMove(c, '.acts .btn');
      if (!r) return;
      await tap(c, r.state.hands[c.seat][0]);
      await made(c, 'lay', () => c.p.click(primary));
    }
  },
  async maid(c) {
    await myMove(c, '.maid-fan.can');
    await made(c, 'draw', () => c.p.locator('.maid-fan .pcard').last().click());
  },
  async fish(c) {
    const r = await myMove(c, '.acts .btn');
    await tap(c, r.state.hands[c.seat][0]);
    if (r.state.active.length > 2) await c.p.locator('.ludo-player').nth(1).click();
    await made(c, 'ask', () => c.p.click(primary));
  },
  async gin(c) {
    await myMove(c, '.hf-stock.can');
    await made(c, 'draw', () => c.p.click('.hf-stock', { force: true }));
    await c.p.waitForSelector('.acts .btn');
    await card(c, 10).click();
    await made(c, 'discard', () => c.p.locator('.acts .btn').first().click());
  },
  async pasur(c) {
    for (let k = 0; k < 2; k += 1) {
      const r = await myMove(c, '.your-turn');
      await tap(c, r.state.hands[c.seat][0]);
      await wait(200);
      if (!k) await c.shot('1b-chosen');
      await made(c, 'play', () => c.p.click(primary));
    }
  },
  async crib(c) {
    let r = await myMove(c, '.acts .btn');
    await choose(c, r.state.hands[c.seat].slice(0, 2), 'crib');
    r = await myMove(c, '.hand.live');
    const { card: x } = c.mod.auto(r.state, c.seat);
    await tap(c, x);
    await made(c, 'count', () => tap(c, x));
  },
  async truco(c) {
    let r = await myMove(c, '.acts .btn');
    if (r.state.ask) {
      await made(c, 'yes', () => c.p.click(primary));
      r = await myMove(c, '.hand.live');
    }
    await card(c, 0).click();
    await made(c, 'play', () => card(c, 0).click());
  },
  async poker(c) {
    await myMove(c, primary);
    await made(c, 'raise', () => c.p.click(primary));
    if (await myMove(c, '.acts .btn')) await made(c, 'call', () => c.p.locator('.acts .btn:not(.primary)').last().click());
  },
};
