// Wanger Life, phase 0: the smallest thing that can be born, touched, multiply and die, to find out what
// Telegram allows. A creature is a message sent through inline mode (life.js, birth.js, creatures.js, body.js);
// clock.js wakes the bot up; lab.js is the owner's test panel. Users, /admin, forced join, broadcasts, the mother
// bot, the three copies and the languages come from the Wanger core in lib/core/: never edit it here.
import { createBot } from './core/app.js';
import { ensureSecret } from './birth.js';
import * as lab from './lab.js';
import * as life from './life.js';
import { texts } from './texts.js';

async function menu(c) {
  const kb = [[c.backupBtn(), c.langBtn()]];
  if (c.isOwner) {
    await ensureSecret(c.chatId);
    kb.unshift([c.btn(c.t('btn_lab'), 'lab')]);
  }
  return c.show('menu', c.t('menu', { name: c.esc(c.firstName) }), kb);
}

const ownerOnly = (fn) => (c, args) => (c.isOwner ? fn(c, args) : c.answer(c.t('not_owner'), true));

export const bot = createBot({
  texts,
  start: (c) => menu(c),
  commands: {
    help: (c) => c.send('help', c.t('menu', { name: c.esc(c.firstName) }), [[c.menuBtn()]]),
    lab: (c) => (c.isOwner ? lab.show(c) : menu(c)),
  },
  callbacks: {
    lab: ownerOnly((c) => lab.show(c)),
    speed: ownerOnly((c) => lab.startSpeed(c)),
    shapes: ownerOnly((c) => lab.shapes(c)),
    setup: ownerOnly((c, [on]) => lab.setup(c, on === '1')),
  },
  text: (c) => menu(c),
  inline: (c, q) => life.inline(c, q),
  otherCallback: (c, q) => life.button(c, q),
});
