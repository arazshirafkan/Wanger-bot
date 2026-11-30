// The sponsored line: one short text the owner sets in /admin → 📢 (with an optional link button),
// shown labeled «تبلیغ» under "your anonymous message was sent" and the main menu — to each person at
// most once every ad_gap hours (users.ad_at, compare-and-set so two updates can't both show it).
// Owner only; the text is shown escaped, never as HTML; the link must be https.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { AD_GAP_DEFAULT_H, AD_MAX_LEN } from './config.js';
import { num, t } from './i18n.js';
import {
  bump, clearState, setKv, setState,
} from './store.js';
import {
  answer, btn, send, show, urlBtn,
} from './tg.js';
import { esc, nowSec, toAsciiDigits } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const gapOf = (kv) => Math.min(168, Math.max(1, Number(kv.ad_gap) || AD_GAP_DEFAULT_H));

/**
 * The line (and link row) to add for `user` now, or null. Taking it counts as seen: the next one comes
 * after the gap. `user.noadsUntil` (a ⭐ purchase) skips it.
 */
export async function adFor(ctx, kv, user) {
  try {
    if (!kv || kv.ad_on !== '1' || !kv.ad_text || !user) return null;
    const now = nowSec();
    if ((user.noadsUntil || 0) > now) return null;
    if (now - (user.adAt || 0) < gapOf(kv) * 3600) return null;
    const r = await db.run(sql`UPDATE users SET ad_at = ${now} WHERE user_id = ${user.id} AND ad_at = ${user.adAt || 0}`);
    if (!r.rowsAffected) return null;
    user.adAt = now;
    await bump('n_ad_views', 1);
    return {
      line: T(ctx, 'sp.line', { text: esc(kv.ad_text) }),
      row: kv.ad_url ? [urlBtn(T(ctx, 'sp.btn'), kv.ad_url)] : null,
    };
  } catch (err) {
    return null; // never in the way of the screen it decorates
  }
}

/** /admin → 📢 */
export async function showPanel(ctx, kv, note = '') {
  await answer(ctx);
  const on = kv.ad_on === '1' && !!kv.ad_text;
  const kb = [
    [btn(T(ctx, 'sp.btn_text'), 'a:spt'), btn(T(ctx, 'sp.btn_url'), 'a:spu')],
    [btn(T(ctx, 'sp.btn_gap'), 'a:spg'), btn(T(ctx, on ? 'sp.btn_off' : 'sp.btn_on'), 'a:spo')],
    [btn(T(ctx, 'sp.btn_clear'), 'a:spx'), btn(T(ctx, 'btn.back'), 'a')],
  ];
  return show(ctx, 'admin_ads', `${note ? `${note}\n\n` : ''}${T(ctx, 'sp.panel', {
    status: T(ctx, on ? 'common.on' : 'common.off'),
    text: kv.ad_text ? esc(kv.ad_text) : T(ctx, 'sp.none'),
    url: kv.ad_url ? esc(kv.ad_url) : T(ctx, 'sp.none'),
    gap: num(ctx.lang, gapOf(kv)),
    views: num(ctx.lang, Number(kv.n_ad_views) || 0),
  })}`, kb);
}

const ASKS = { t: ['ad_text', 'sp.ask_text'], u: ['ad_url', 'sp.ask_url'], g: ['ad_gap', 'sp.ask_gap'] };

export async function ask(ctx, user, which) {
  const [state, key] = ASKS[which];
  await setState(user.id, state);
  await answer(ctx);
  return show(ctx, 'admin_ads_ask', T(ctx, key, { max: num(ctx.lang, AD_MAX_LEN) }), [[btn(T(ctx, 'btn.cancel'), 'a:sp')]]);
}

/** The owner's answer to one of the questions above (states ad_text / ad_url / ad_gap). */
export async function onInput(ctx, user, kv, state, text) {
  const v = String(text || '').trim();
  const retry = [[btn(T(ctx, 'btn.cancel'), 'a:sp')]];
  if (state === 'ad_text') {
    if (!v || v.length > AD_MAX_LEN) return send(ctx, 'admin_ads_bad', T(ctx, 'sp.too_long', { max: num(ctx.lang, AD_MAX_LEN) }), retry);
    await setKv('ad_text', v);
    kv.ad_text = v;
  } else if (state === 'ad_url') {
    let url = null;
    if (v !== '-') {
      // https, a host name, then anything without spaces or quotes (no URL class in the isolate)
      if (v.length > 200 || !/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d{2,5})?(?:[/?#][^\s<>"']*)?$/.test(v)) {
        return send(ctx, 'admin_ads_bad', T(ctx, 'sp.bad_url'), retry);
      }
      url = v;
    }
    await setKv('ad_url', url);
    kv.ad_url = url;
  } else {
    const n = Number(toAsciiDigits(v));
    if (!Number.isInteger(n) || n < 1 || n > 168) return send(ctx, 'admin_ads_bad', T(ctx, 'sp.bad_gap'), retry);
    await setKv('ad_gap', String(n));
    kv.ad_gap = String(n);
  }
  await clearState(user.id);
  ctx.messageId = null;
  return showPanel(ctx, kv, T(ctx, 'sp.saved'));
}

export async function toggle(ctx, kv) {
  if (kv.ad_on !== '1' && !kv.ad_text) return answer(ctx, T(ctx, 'sp.no_text'), { alert: true });
  const on = kv.ad_on !== '1';
  await setKv('ad_on', on ? '1' : '0');
  kv.ad_on = on ? '1' : '0';
  return showPanel(ctx, kv);
}

export async function clear(ctx, kv) {
  for (const k of ['ad_on', 'ad_text', 'ad_url']) {
    await setKv(k, null);
    kv[k] = null;
  }
  return showPanel(ctx, kv, T(ctx, 'sp.cleared'));
}
