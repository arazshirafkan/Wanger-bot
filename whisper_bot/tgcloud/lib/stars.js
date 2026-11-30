// ⭐ The store: a few extras paid in Telegram Stars — never anything about who wrote a message, and
// never a made-up message to sell something. Products: the Mini App's extra card themes, a 💎
// supporter badge on the profile card, and 30 days without the sponsored line. Off until the owner
// turns it on (/admin → ⭐). Invoices are in Stars (currency XTR, no provider token). Telegram asks the
// bot to confirm each payment (pre_checkout_query: the product, the buyer and today's price must match)
// and then sends successful_payment, recorded once per telegram_payment_charge_id (table payments).
// The owner can refund a payment from the panel, which takes the extra back; the panel shows payments
// by number, product and amount, never who paid. /paysupport reaches the owner, /terms shows the terms.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { OWNER_ID } from './config.js';
import { whoLine } from './intro.js';
import {
  ago, langOf, num, t,
} from './i18n.js';
import {
  bump, clearState, getUser, setKv, setState,
} from './store.js';
import {
  answer, btn, call, describeError, send, show,
} from './tg.js';
import { esc, nowSec, toAsciiDigits } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
export const PRODUCTS = { themes: 50, badge: 100, noads: 30 }; // default prices in Stars
const NOADS_DAYS = 30;
const PAYLOAD_RE = /^st:(themes|badge|noads):(\d+):(\d+)$/;

export const storeOpen = (kv) => !!kv && kv.store_on === '1';
export const priceOf = (kv, p) => Math.max(1, Number(kv && kv[`store_p_${p}`]) || PRODUCTS[p]);
const owns = (user, p) => (p === 'themes' ? user.themesPaid : p === 'badge' ? user.badge : user.noadsUntil > nowSec());
const once = (p) => p !== 'noads'; // themes and the badge are bought once; 30 days without ads, again and again

/** "sx": what there is, with prices. */
export async function showStore(ctx, user, kv) {
  if (!storeOpen(kv)) return answer(ctx, T(ctx, 'sx.closed'), { alert: true });
  await answer(ctx);
  const lines = [T(ctx, 'sx.title'), ''];
  const kb = [];
  for (const p of Object.keys(PRODUCTS)) {
    const n = num(ctx.lang, priceOf(kv, p));
    let mark = '';
    if (owns(user, p)) {
      mark = once(p) ? ` ${T(ctx, 'sx.owned')}` : ` ${T(ctx, 'sx.active_until', { d: num(ctx.lang, Math.ceil((user.noadsUntil - nowSec()) / 86400)) })}`;
    }
    lines.push(`<b>${T(ctx, `sx.p_${p}`)}</b> — ${T(ctx, 'sx.price', { n })}${mark}`, T(ctx, `sx.d_${p}`), '');
    if (!(owns(user, p) && once(p))) kb.push([btn(T(ctx, 'sx.btn_buy', { name: T(ctx, `sx.p_${p}`), n }), `sx:b:${p}`)]);
  }
  lines.push(T(ctx, 'sx.note'));
  kb.push([btn(T(ctx, 'btn.home'), 'm')]);
  return show(ctx, 'store', lines.join('\n'), kb);
}

function invoiceParams(lang, kv, user, p) {
  const price = priceOf(kv, p);
  return {
    title: t(lang, `sx.p_${p}`).slice(0, 32),
    description: t(lang, `sx.d_${p}`).slice(0, 255),
    payload: `st:${p}:${user.id}:${price}`,
    currency: 'XTR',
    prices: [{ label: t(lang, `sx.p_${p}`).slice(0, 32), amount: price }],
  };
}

/** "sx:b:<product>": the invoice in the chat; Telegram shows the ⭐ pay button. */
export async function buy(ctx, user, kv, p) {
  if (!storeOpen(kv) || !PRODUCTS[p]) return answer(ctx, T(ctx, 'sx.closed'), { alert: true });
  if (owns(user, p) && once(p)) return answer(ctx, T(ctx, 'sx.already'), { alert: true });
  await answer(ctx);
  try {
    await call(ctx, 'sendInvoice', { chat_id: user.id, ...invoiceParams(ctx.lang, kv, user, p) }, 'store_invoice');
  } catch (err) {
    console.warn(`invoice for ${p} failed: ${describeError(err)}`);
    return send(ctx, 'store_failed', T(ctx, 'sx.failed'));
  }
  return null;
}

/** An invoice link for the Mini App (Telegram.WebApp.openInvoice), or null. */
export async function invoiceLink(ctx, user, kv, p) {
  if (!storeOpen(kv) || !PRODUCTS[p] || (owns(user, p) && once(p))) return null;
  try {
    return await call(ctx, 'createInvoiceLink', invoiceParams(langOf(user), kv, user, p), 'store_link');
  } catch (err) {
    console.warn(`invoice link for ${p} failed: ${describeError(err)}`);
    return null;
  }
}

/** pre_checkout_query: confirmed only for a known product, this buyer and today's price, in Stars. */
export async function onPreCheckout(ctx, kv, q) {
  const user = await getUser(q.from.id);
  const lang = langOf(user, q.from);
  const m = PAYLOAD_RE.exec(String(q.invoice_payload || ''));
  let error = null;
  if (!m || Number(m[2]) !== Number(q.from.id) || q.currency !== 'XTR') error = 'sx.bad_invoice';
  else if (!storeOpen(kv)) error = 'sx.closed';
  else if (Number(m[3]) !== priceOf(kv, m[1]) || Number(q.total_amount) !== priceOf(kv, m[1])) error = 'sx.price_changed';
  else if (user && owns(user, m[1]) && once(m[1])) error = 'sx.already';
  await call(ctx, 'answerPreCheckoutQuery', error
    ? { pre_checkout_query_id: q.id, ok: false, error_message: t(lang, error) }
    : { pre_checkout_query_id: q.id, ok: true }, 'store_precheckout');
}

async function grant(user, p, on) {
  const now = nowSec();
  if (p === 'themes') await db.run(sql`UPDATE users SET themes_paid = ${on ? 1 : 0} WHERE user_id = ${user.id}`);
  else if (p === 'badge') await db.run(sql`UPDATE users SET badge = ${on ? 1 : 0} WHERE user_id = ${user.id}`);
  else if (p === 'noads') {
    const until = on ? Math.max(now, user.noadsUntil || 0) + NOADS_DAYS * 86400 : now;
    await db.run(sql`UPDATE users SET noads_until = ${until} WHERE user_id = ${user.id}`);
  }
}

/** successful_payment, a message in the buyer's chat: recorded once, the extra granted. */
export async function onPayment(ctx, user, kv, message) {
  const sp = message.successful_payment;
  const m = PAYLOAD_RE.exec(String(sp.invoice_payload || ''));
  const p = m && Number(m[2]) === user.id ? m[1] : 'unknown';
  const stars = Number(sp.total_amount) || 0;
  const r = await db.run(sql`
    INSERT INTO payments (user_id, product, stars, charge_id, status, created_at)
    VALUES (${user.id}, ${p}, ${stars}, ${String(sp.telegram_payment_charge_id || '')}, 'paid', ${nowSec()})
    ON CONFLICT(charge_id) DO NOTHING`);
  if (!r.rowsAffected) return null; // the same payment again
  await bump('n_stars', stars);
  if (p === 'unknown') {
    console.warn('a payment with an unexpected payload was recorded');
    return send(ctx, 'store_paid', T(ctx, 'sx.thanks_unknown'));
  }
  await grant(user, p, true);
  return send(ctx, 'store_paid', T(ctx, `sx.thanks_${p}`), [[btn(T(ctx, 'sx.btn_store'), 'sx'), btn(T(ctx, 'btn.home'), 'm')]]);
}

// ---------- the owner (/admin → ⭐) ----------

export async function showOwner(ctx, kv, note = '') {
  await answer(ctx);
  const s = await db.get(sql`SELECT count(*) AS n, coalesce(sum(stars), 0) AS total FROM payments WHERE status = 'paid'`);
  const prices = Object.keys(PRODUCTS).map((p) => `${T(ctx, `sx.p_${p}`)}: ${T(ctx, 'sx.price', { n: num(ctx.lang, priceOf(kv, p)) })}`).join('\n');
  const kb = [[btn(T(ctx, storeOpen(kv) ? 'sx.btn_close' : 'sx.btn_open'), 'a:stot')]];
  for (const p of Object.keys(PRODUCTS)) kb.push([btn(T(ctx, 'sx.btn_price', { name: T(ctx, `sx.p_${p}`) }), `a:stop:${p}`)]);
  kb.push([btn(T(ctx, 'sx.btn_payments'), 'a:stoy'), btn(T(ctx, 'btn.back'), 'a')]);
  return show(ctx, 'admin_store', `${note ? `${note}\n\n` : ''}${T(ctx, 'sx.owner', {
    status: T(ctx, storeOpen(kv) ? 'common.on' : 'common.off'), prices, n: num(ctx.lang, Number(s.n)), total: num(ctx.lang, Number(s.total)),
  })}`, kb);
}

export async function toggleOpen(ctx, kv) {
  const on = !storeOpen(kv);
  await setKv('store_on', on ? '1' : '0');
  kv.store_on = on ? '1' : '0';
  return showOwner(ctx, kv);
}

export async function askPrice(ctx, user, p) {
  if (!PRODUCTS[p]) return answer(ctx);
  await setState(user.id, 'store_price', { p });
  await answer(ctx);
  return show(ctx, 'admin_store_price', T(ctx, 'sx.ask_price', { name: T(ctx, `sx.p_${p}`) }), [[btn(T(ctx, 'btn.cancel'), 'a:sto')]]);
}

export async function onPrice(ctx, user, kv, text, st) {
  const n = Number(toAsciiDigits(String(text || '').trim()));
  if (!Number.isInteger(n) || n < 1 || n > 10000) return send(ctx, 'admin_store_bad', T(ctx, 'sx.bad_price'), [[btn(T(ctx, 'btn.cancel'), 'a:sto')]]);
  await setKv(`store_p_${st.data.p}`, String(n));
  kv[`store_p_${st.data.p}`] = String(n);
  await clearState(user.id);
  ctx.messageId = null;
  return showOwner(ctx, kv, T(ctx, 'sx.saved'));
}

/** The last payments: number, product, amount, when — never who. */
export async function showPayments(ctx) {
  await answer(ctx);
  const rows = await db.all(sql`SELECT id, product, stars, status, created_at FROM payments ORDER BY id DESC LIMIT 10`);
  const lines = [T(ctx, 'sx.payments_title'), ''];
  const kb = [];
  for (const r of rows) {
    lines.push(T(ctx, 'sx.payment_line', {
      id: num(ctx.lang, r.id), name: T(ctx, `sx.p_${r.product}`), n: num(ctx.lang, r.stars), ago: ago(ctx.lang, Number(r.created_at), nowSec()),
      status: T(ctx, r.status === 'refunded' ? 'sx.st_refunded' : 'sx.st_paid'),
    }));
    if (r.status === 'paid') kb.push([btn(T(ctx, 'sx.btn_refund', { id: num(ctx.lang, r.id) }), `a:stor:${r.id}`)]);
  }
  if (!rows.length) lines.push(T(ctx, 'sx.payments_none'));
  kb.push([btn(T(ctx, 'btn.back'), 'a:sto')]);
  return show(ctx, 'admin_payments', lines.join('\n'), kb);
}

export async function askRefund(ctx, id) {
  await answer(ctx);
  return show(ctx, 'admin_refund_ask', T(ctx, 'sx.refund_ask', { id: num(ctx.lang, id) }),
    [[btn(T(ctx, 'sx.btn_refund_yes'), `a:storx:${Number(id)}`), btn(T(ctx, 'btn.no'), 'a:stoy')]]);
}

/** Refunds the Stars and takes the extra back; the buyer is told. */
export async function doRefund(ctx, id) {
  const r = await db.get(sql`SELECT id, user_id, product, stars, charge_id, status FROM payments WHERE id = ${Number(id) || 0}`);
  if (!r || r.status !== 'paid') return answer(ctx, T(ctx, 'sx.refund_done_already'), { alert: true });
  try {
    await call(ctx, 'refundStarPayment', { user_id: Number(r.user_id), telegram_payment_charge_id: r.charge_id }, 'store_refund');
  } catch (err) {
    return answer(ctx, T(ctx, 'sx.refund_failed', { err: describeError(err).slice(0, 100) }), { alert: true });
  }
  await db.run(sql`UPDATE payments SET status = 'refunded', refunded_at = ${nowSec()} WHERE id = ${r.id} AND status = 'paid'`);
  await bump('n_stars', -Number(r.stars));
  const buyer = await getUser(Number(r.user_id));
  if (buyer) {
    if (r.product !== 'unknown') await grant(buyer, r.product, false);
    if (buyer.active) await send(ctx, 'store_refunded', t(langOf(buyer), 'sx.refunded', { n: num(langOf(buyer), r.stars) }), null, buyer.id);
  }
  await answer(ctx, T(ctx, 'sx.refund_done'));
  return showPayments(ctx);
}

// ---------- /paysupport and /terms ----------

export async function askSupport(ctx, user) {
  await setState(user.id, 'pay_support');
  return send(ctx, 'pay_support', T(ctx, 'sx.support_ask'), [[btn(T(ctx, 'btn.cancel'), 'm')]]);
}

/** Their message reaches the owner, with who they are: they asked for help with their own payment. */
export async function onSupport(ctx, user, message) {
  const text = typeof message.text === 'string' ? message.text.trim().slice(0, 1500) : '';
  if (!text) return send(ctx, 'pay_support_text', T(ctx, 'cf.text_only'));
  await clearState(user.id);
  const owner = await getUser(OWNER_ID);
  const ids = (await db.all(sql`SELECT id FROM payments WHERE user_id = ${user.id} ORDER BY id DESC LIMIT 5`)).map((r) => `#${r.id}`).join(' ');
  if (owner && owner.active) {
    const lang = langOf(owner);
    await send(ctx, 'pay_support_owner', t(lang, 'sx.support_card', { who: whoLine(user), ids: ids || '—', text: esc(text) }), null, OWNER_ID);
  }
  return send(ctx, 'pay_support_sent', T(ctx, 'sx.support_sent'), [[btn(T(ctx, 'btn.home'), 'm')]]);
}

export async function showTerms(ctx) {
  return send(ctx, 'terms', T(ctx, 'sx.terms'), [[btn(T(ctx, 'btn.home'), 'm')]]);
}
