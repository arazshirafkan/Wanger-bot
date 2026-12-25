// Short messages to someone who isn't in this update: the owner (something waits) and whoever sent an entry.
import { OWNERS } from './config.js';
import { getPeople } from './entries.js';
import { inline } from './ui.js';
import { pickLang, t } from './core/i18n.js';
import * as store from './core/store.js';
import { esc } from './core/text.js';
import { btn, send } from './core/tg.js';

async function langFor(userId) {
  const saved = await store.userLang(userId);
  return pickLang(saved.lang, saved.tgLang);
}

/** Tells the first owner that something waits, at most every 10 minutes. */
export async function tellOwner(c) {
  if (c.isOwner || !(await store.kvClaim('told_owner', 600))) return;
  const lang = await langFor(OWNERS[0]);
  await send(c, 'owner_queue', t(lang, 'owner_queue'), [[btn(t(lang, 'btn_queue'), 'q:0'), btn(t(lang, 'btn_reported'), 'h:0')]], OWNERS[0]);
}

export async function tellSender(c, e, key, vars = {}) {
  const { submitter } = await getPeople(e.id);
  if (!submitter || submitter === c.userId) return;
  const lang = await langFor(submitter);
  const reason = vars.code ? inline(t(lang, `rj_${vars.code}`)) : vars.reason;
  await send(c, key, t(lang, key, { title: esc(e.title), reason: reason || '' }), null, submitter);
}
