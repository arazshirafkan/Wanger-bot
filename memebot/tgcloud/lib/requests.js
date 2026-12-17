/*
 * Phase 7: meme requests. Anyone can ask for a meme the bot doesn't have yet ("🙋 Requests" in the
 * menu, /requests, or the button inline mode shows when a search finds nothing: /start req offers
 * the user's last search as the request). Open requests are listed for REQ_DAYS days, at most
 * REQ_OPEN_MAX per user, REQ_MAX_CHARS characters, no links.
 * Someone who has the meme presses "📤 I have it" (kv reqfor:<uid> remembers the request for
 * REQ_CLAIM seconds) and uploads it as usual; when the meme is saved (lib/upload.js calls
 * fulfilClaimed), the request is closed and the requester is told. The requester and staff can
 * delete a request.
 *
 * callback_data: rq:l:<page> list | rq:o:<id> card | rq:n new | rq:q request the last search |
 *   rq:u:<id> I have it | rq:d:<id> delete | rq:x stop writing a request
 * Text input: users.state 'req' (state_data { q } = the search offered as the request).
 */
import { APPROVED, REQ_CLAIM, REQ_DAYS, REQ_MAX_CHARS, REQ_OPEN_MAX, REQ_PAGE, XP } from './config.js';
import { giveXp } from './levels.js';
import { botUsername } from './bot.js';
import { ago, langOf, t } from './i18n.js';
import { cleanKeywords, firstWord, indexWords } from './normalize.js';
import * as social from './socialstore.js';
import { pendingQuery } from './statsstore.js';
import * as store from './store.js';
import { answer, edit, send } from './tg.js';
import { LINK_RE, charCount, cut, esc, iso, parseJson } from './util.js';

export const STATE_REQUEST = 'req';

const since = (nowSec) => nowSec - REQ_DAYS * 86400;
const backRow = (lang) => [{ text: t(lang, 'req.list_btn'), callback_data: 'rq:l:0' }];

/* /requests, m:req, rq:l:<page> */
export async function showRequests(ctx, page, nowSec, messageId = null) {
  const rows = await social.openRequests(since(nowSec), REQ_PAGE + 1, page * REQ_PAGE);
  const list = rows.slice(0, REQ_PAGE);
  const lines = list.map((r, i) => `${page * REQ_PAGE + i + 1}. ${iso(r.text)} · ${ago(ctx.lang, r.created_at, nowSec)}`);
  const text = t(ctx.lang, 'req.title', { list: lines.length ? lines.join('\n') : t(ctx.lang, 'req.none') });
  const kb = list.map((r) => [{ text: `📤 ${cut(r.text, 40)}`, callback_data: `rq:o:${r.id}` }]);
  const nav = [];
  if (page > 0) nav.push({ text: '«', callback_data: `rq:l:${page - 1}` });
  if (rows.length > REQ_PAGE) nav.push({ text: '»', callback_data: `rq:l:${page + 1}` });
  if (nav.length) kb.push(nav);
  kb.push([{ text: t(ctx.lang, 'req.new_btn'), callback_data: 'rq:n' }]);
  if (messageId && (await edit(ctx, 'req.list', messageId, text, kb))) return;
  await send(ctx, 'req.list', text, kb);
}

/* rq:o:<id> — one request: I have it / search / delete (the requester and staff). */
export async function showRequest(ctx, user, role, id, nowSec, messageId) {
  const r = await social.getRequest(id);
  if (!r || r.status !== 'open') return answer(ctx, t(ctx.lang, 'req.gone'), true);
  const text = t(ctx.lang, 'req.card', { text: iso(r.text), ago: ago(ctx.lang, r.created_at, nowSec) });
  const kb = [
    [{ text: t(ctx.lang, 'req.have_btn'), callback_data: `rq:u:${id}` }, { text: t(ctx.lang, 'req.search_btn'), switch_inline_query_current_chat: r.text }],
  ];
  if (role || r.user_id === user.id) kb.push([{ text: t(ctx.lang, 'req.delete_btn'), callback_data: `rq:d:${id}` }]);
  kb.push(backRow(ctx.lang));
  await answer(ctx);
  if (messageId && (await edit(ctx, 'req.card', messageId, text, kb))) return;
  await send(ctx, 'req.card', text, kb);
}

async function roomFor(ctx, user, nowSec) {
  if ((await social.countOpenOf(user.id, since(nowSec))) < REQ_OPEN_MAX) return true;
  await send(ctx, 'req.max', t(ctx.lang, 'req.max', { n: REQ_OPEN_MAX }));
  return false;
}

/* rq:n — ask for the request's text. */
export async function askNew(ctx, user, nowSec) {
  await answer(ctx);
  if (!(await roomFor(ctx, user, nowSec))) return;
  await store.setState(user.id, STATE_REQUEST, {}, nowSec);
  await send(ctx, 'req.ask', t(ctx.lang, 'req.ask', { max: REQ_MAX_CHARS }), [[{ text: t(ctx.lang, 'upload.cancel_btn'), callback_data: 'rq:x' }]]);
}

/* rq:x — stop writing a request. */
export async function cancelNew(ctx, user, messageId) {
  if (user.state === STATE_REQUEST) await store.clearState(user.id);
  await answer(ctx);
  await edit(ctx, 'req.cancel', messageId, t(ctx.lang, 'req.cancelled'), null);
}

/* /start req — from inline mode, after a search found nothing: offer that search as a request. */
export async function offerFromSearch(ctx, user, nowSec) {
  const last = await pendingQuery(user.id);
  const q = last && !last.hits ? cut(last.q, REQ_MAX_CHARS) : '';
  if (!q) return showRequests(ctx, 0, nowSec);
  return offerRequest(ctx, user, q, nowSec);
}

/* Offers `q` as a request (also used by the smart finder when nothing fits). */
export async function offerRequest(ctx, user, q, nowSec) {
  await store.setState(user.id, STATE_REQUEST, { q: cut(q, REQ_MAX_CHARS) }, nowSec);
  await send(ctx, 'req.offer', t(ctx.lang, 'req.offer', { q: iso(q) }), [
    [{ text: t(ctx.lang, 'req.offer_btn'), callback_data: 'rq:q' }],
    [{ text: t(ctx.lang, 'req.upload_btn'), callback_data: 'm:up' }],
    [{ text: t(ctx.lang, 'req.list_btn'), callback_data: 'rq:l:0' }],
  ]);
}

async function create(ctx, user, text, nowSec) {
  const clean = cleanKeywords(text);
  let error = null;
  if (LINK_RE.test(clean)) error = ['kw.links'];
  else if (charCount(clean) > REQ_MAX_CHARS) error = ['req.long', { max: REQ_MAX_CHARS }];
  else if (!indexWords(clean).length) error = ['kw.empty'];
  if (error) return void (await send(ctx, error[0], t(ctx.lang, error[0], error[1])));
  await store.clearState(user.id);
  if (!(await roomFor(ctx, user, nowSec))) return;
  await social.addRequest(user.id, clean, nowSec);
  await send(ctx, 'req.saved', t(ctx.lang, 'req.saved', { text: iso(clean) }), [backRow(ctx.lang)]);
}

/* rq:q — request the search offered by /start req. */
export async function requestOffered(ctx, user, nowSec) {
  const p = user.state === STATE_REQUEST ? parseJson(user.state_data) : null;
  if (!p || !p.q) return answer(ctx, t(ctx.lang, 'upload.expired'), true);
  await answer(ctx);
  return create(ctx, user, p.q, nowSec);
}

/* Text while users.state = 'req'. */
export async function onText(ctx, user, msg, nowSec) {
  return create(ctx, user, msg.text, nowSec);
}

/* rq:u:<id> — "I have it": the user's next upload fulfils this request. */
export async function claim(ctx, user, id, nowSec) {
  const r = await social.getRequest(id);
  if (!r || r.status !== 'open') return answer(ctx, t(ctx.lang, 'req.gone'), true);
  await store.kvSet(`reqfor:${user.id}`, String(id), nowSec);
  await answer(ctx);
  await send(ctx, 'req.claimed', t(ctx.lang, 'req.claimed', { text: iso(r.text) }));
}

/* rq:d:<id> */
export async function remove(ctx, user, role, id, messageId) {
  const r = await social.getRequest(id);
  if (!r || (!role && r.user_id !== user.id)) return answer(ctx, t(ctx.lang, 'adm.denied'), true);
  const ok = await social.deleteRequest(id);
  await answer(ctx, t(ctx.lang, ok ? 'req.deleted' : 'req.gone'));
  if (ok && messageId) await edit(ctx, 'req.deleted', messageId, t(ctx.lang, 'req.deleted'), [backRow(ctx.lang)]);
}

/* After an upload is saved (lib/upload.js): if the user pressed "I have it" recently, the request
   is done and the requester is told (with a "try it" button once the meme is public). */
export async function fulfilClaimed(ctx, user, meme, nowSec) {
  const key = `reqfor:${user.id}`;
  const claimRow = await store.kvGet(key);
  if (!claimRow || !(claimRow.n > nowSec - REQ_CLAIM)) return false;
  await store.kvSet(key, '', 0);
  const id = Number(claimRow.value);
  const r = await social.getRequest(id);
  if (!r || !(await social.closeRequest(id, meme.id, user.id, nowSec))) return false;
  if (r.user_id !== user.id && (await social.addAward(user.id, 'request', id, nowSec))) await giveXp(ctx, user.id, XP.request);
  await send(ctx, 'req.fulfilled', t(ctx.lang, 'req.fulfilled', { text: iso(r.text) }));
  const asker = await store.getUser(r.user_id);
  if (asker && !asker.blocked && asker.id !== user.id) {
    const lang = langOf(asker, null);
    const bot = await botUsername(ctx, nowSec);
    const q = firstWord(meme.keywords);
    const pub = meme.status === APPROVED;
    const kb = pub ? [[{ text: t(lang, 'upload.try_btn'), switch_inline_query_current_chat: q }]] : null;
    await send(ctx, 'req.done', t(lang, pub ? 'req.done' : 'req.done_pending', { text: iso(r.text), bot: esc(bot), q: esc(q) }), kb, { chatId: asker.id });
  }
  return true;
}
