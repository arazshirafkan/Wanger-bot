// Wanger Search: which feature answers which command, button and message. The features live in their own modules
// (docs/DESIGN.md has the map); everything shared comes from the Wanger core in lib/core/, a generated copy of the
// repository's core/ folder: never edit it here.
import * as alerts from './alerts.js';
import { isBeta } from './entries.js';
import * as discover from './discover.js';
import * as find from './find.js';
import * as health from './health.js';
import * as privacy from './privacy.js';
import * as review from './review.js';
import * as submit from './submit.js';
import * as sync from './sync.js';
import { createBot } from './core/app.js';
import { texts } from './texts.js';

async function menu(c) {
  const beta = (await isBeta()) ? `\n\n${c.t('beta')}` : '';
  return c.show('menu', c.t('menu', { name: c.esc(c.firstName || '') }) + beta, [
    [c.btn(c.t('btn_cats'), 'cs')],
    [c.btn(c.t('btn_good'), 'g'), c.btn(c.t('btn_gems'), 'gm')],
    [c.btn(c.t('btn_saved'), 'l'), c.btn(c.t('btn_my_channels'), 'my')],
    [c.btn(c.t('btn_add'), 'add')],
    [c.btn(c.t('btn_help'), 'help'), c.btn(c.t('btn_family'), 'fam')],
    [c.backupBtn(), c.langBtn()],
  ]);
}
const help = (c) => c.show('help', c.t('help'), [[c.btn(c.t('btn_privacy'), 'privacy')], [c.menuBtn()]]);

/** /start payloads: e_<id> an entry, l_<code> a shared list, add, my, harm. Anything else is the menu. */
function start(c, arg) {
  if (/^e_\d+$/.test(arg)) return find.open(c, [arg.slice(2)]);
  if (/^l_[0-9a-f]+$/.test(arg)) return discover.shared(c, [arg.slice(2)]);
  if (arg === 'add') return submit.askChat(c);
  if (arg === 'my') return submit.myChannels(c);
  if (arg === 'harm') return c.send('harm', c.t('harm'), [[c.menuBtn()]]);
  return menu(c);
}

export const bot = createBot({
  texts,
  start,
  open: ['privacy', 'delete_me'],
  panel: review.panel,

  commands: {
    help,
    add: (c) => submit.askChat(c),
    my: (c) => submit.myChannels(c),
    list: (c) => discover.mySaved(c, []),
    privacy: (c) => privacy.privacy(c),
    delete_me: (c) => privacy.deleteMe(c, []),
    sync: (c, arg) => review.syncSet(c, arg),
    role: (c, arg) => review.roleSet(c, arg),
  },

  callbacks: {
    help,
    privacy: (c) => privacy.privacy(c),
    delete_me: privacy.deleteMe,
    // searching (find.js)
    s: find.page, f: find.filters, fc: find.filterCat, al: find.alertOn, cs: find.categories, c: find.category,
    e: find.open, eo: find.reopen, w: find.why, v: find.vote, r: find.reportAsk, rr: find.report,
    // suggestions and lists (discover.js)
    g: discover.good, gm: discover.gems, fam: discover.family, sv: discover.save, l: discover.mySaved, ls: discover.lists, ln: discover.newAsk,
    lv: discover.listView, la: discover.addAsk, li: discover.addTo, le: discover.editList, ld: discover.deleteList, lp: discover.shared,
    // registering and running an entry (submit.js)
    add: (c) => submit.askChat(c), ac: submit.pickCat, ah: submit.useHint, as: submit.skipKeywords, ao: submit.mine, ag: submit.suggest,
    cl: (c, args) => submit.claim(c, args), rm: submit.claimRemove, cv: submit.checkCode,
    my: (c) => submit.myChannels(c), me: submit.myEntry, ea: (c, a) => submit.editAsk(c, a, 'about'), ek: (c, a) => submit.editAsk(c, a, 'kw'),
    ec: (c, a) => submit.editAsk(c, a, 'cat'), eg: submit.editCat, es: submit.stats, ed: submit.removeAsk, ey: submit.removeYes,
    // the owner (review.js)
    q: review.queue, qa: review.approve, qr: review.rejectAsk, qx: review.reject, qo: review.reasonAsk, qc: review.catAsk, qd: review.setCat, ql: review.nextLang,
    qb: review.block, qg: review.group, qy: review.groupYes, h: review.reported, hr: review.restore, bu: review.bulk, bc: review.bulkCat, by: review.bulkYes,
    rd: review.ready, sy: review.syncInfo, bf: review.backup, ad: review.adsPanel, at: review.adsToggle, an: review.adsAsk, ax: review.adsDelete,
  },

  states: {
    add: submit.onChat, add_about: submit.onAbout, add_kw: submit.onKeywords, add_invite: submit.onInvite, edit: submit.onEdit, list: discover.onTitle,
    // Screens that wait for a button: words typed meanwhile are a search.
    add_cat: (c, m) => typed(c, m), add_ok: (c, m) => typed(c, m), group: (c, m) => typed(c, m), bulk_ok: (c, m) => typed(c, m),
    reason: review.onReason, bulk: review.onBulk, ad: review.onAd,
  },

  text: (c, text) => find.onText(c, text),
  message: async (c, message) => {
    if (message.chat_shared || message.users_shared) return submit.onChat(c, message);
    if (await review.onFile(c, message)) return null;
    return c.send('text_only', c.t('text_only'), [[c.menuBtn()]]);
  },
  inline: find.inlineQuery,
  channelPost: async (post, c) => {
    const ids = await sync.onPost(c, post);
    if (ids === null) return { ignored: true };
    if (ids.length) await alerts.notify(c, ids);
    return { sync: ids.length };
  },
  after: async (c) => {
    await sync.keepUp(c);
    await health.wake();
  },
});

function typed(c, message) {
  if (typeof message.text === 'string') return find.onText(c, message.text);
  return c.send('text_only', c.t('text_only'), [[c.menuBtn()]]);
}
