// Wanger Life: creatures whose body is a Telegram message. life.js: inline offers, births, the buttons under a
// creature. pages.js: what people see in the private chat. owner.js: the planet panel. lab.js: the experiments of
// docs/PHASE0.md. The living tree is the Mini App in webapp/ (endpoints/). Users, /admin, forced join, broadcasts,
// the mother bot, the three copies and the languages come from the Wanger core in lib/core/: never edit it here.
import { createBot } from './core/app.js';
import { getState } from './core/store.js';
import * as lab from './lab.js';
import * as life from './life.js';
import * as owner from './owner.js';
import * as pages from './pages.js';
import { texts } from './texts.js';

const ownerOnly = (fn) => (c, args) => (c.isOwner ? fn(c, args) : c.answer(c.t('not_owner'), true));

export const bot = createBot({
  texts,
  start: (c, arg) => pages.start(c, arg),
  commands: {
    help: (c) => pages.what(c),
    planet: (c) => (c.isOwner ? owner.panel(c) : pages.menu(c)),
    lab: (c) => (c.isOwner ? lab.show(c) : pages.menu(c)),
  },
  callbacks: {
    what: (c) => pages.what(c),
    mine: (c, [page]) => pages.mine(c, page),
    p: (c, [ref]) => pages.pedigree(c, ref),
    mus: (c) => pages.museum(c),
    sl: (c, [page]) => pages.speciesList(c, false, page),
    sx: (c, [page]) => pages.speciesList(c, true, page),
    odd: (c) => pages.strange(c),
    s: (c, [id]) => pages.speciesPage(c, id),
    nm: (c, [id]) => pages.askName(c, id),
    nw: async (c, [credit]) => pages.saveName(c, credit === '1', await getState(c.userId)),
    me: (c) => pages.me(c),
    news: (c, [on]) => pages.setNews(c, on === '1'),
    erase: (c, [sure]) => (sure ? pages.erase(c) : pages.eraseAsk(c)),
    planet: ownerOnly((c) => owner.panel(c)),
    open: ownerOnly((c, [on]) => owner.open(c, on === '1')),
    names: ownerOnly((c) => owner.names(c)),
    nok: ownerOnly((c, [id]) => owner.judge(c, id, true)),
    nno: ownerOnly((c, [id]) => owner.judge(c, id, false)),
    ban: ownerOnly((c, [ref, sure]) => owner.ban(c, ref, sure === '1')),
    bans: ownerOnly((c, [off]) => owner.bans(c, off)),
    export: ownerOnly((c) => owner.startExport(c)),
    lab: ownerOnly((c) => lab.show(c)),
    speed: ownerOnly((c) => lab.startSpeed(c)),
    shapes: ownerOnly((c) => lab.shapes(c)),
    setup: ownerOnly((c, [on]) => lab.setup(c, on === '1')),
  },
  states: {
    name: (c, message, data) => pages.onName(c, message, data),
    namewho: (c) => pages.menu(c),
  },
  text: (c) => pages.menu(c),
  inline: (c, q) => life.inline(c, q),
  otherCallback: (c, q) => life.button(c, q),
});
