// The sponsored line: one short text the owner sets in /admin → 📢 (with an optional link button),
// shown labeled «تبلیغ» under "your anonymous message was sent" and the main menu — to each person at
// most once every ad_gap hours (users.ad_at, compare-and-set so two updates can't both show it).
// Owner only; the text is shown escaped, never as HTML; the link must be https.
// Per language (kv ad_langs, JSON { <lang>: { off: 1 } | { text, url } }): a language without an entry
// gets the main text, "off" gets none, and its own text (with its own link, if any) replaces the main one.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { AD_GAP_DEFAULT_H, AD_MAX_LEN, LANGS } from './config.js';
import { LANG_NAMES, num, t } from './i18n.js';
import {
  bump, clearState, setKv, setState,
} from './store.js';
import {
  answer, btn, send, show, urlBtn,
} from './tg.js';
import { esc, nowSec, toAsciiDigits } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const gapOf = (kv) => Math.min(168, Math.max(1, Number(kv.ad_gap) || AD_GAP_DEFAULT_H));

/** The per-language settings ({} when there are none, or they can't be read). */
export function adLangs(kv) {
  try {
    const o = JSON.parse((kv && kv.ad_langs) || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch (err) {
    return {};
  }
}

async function saveAdLangs(kv, map) {
  const v = Object.keys(map).length ? JSON.stringify(map) : null;
  await setKv('ad_langs', v);
  kv.ad_langs = v;
}

/** 'default' (the main text) · 'own' (its own text) · 'off' (none) */
export function modeOf(kv, lang) {
  const o = adLangs(kv)[lang];
  if (o && o.off) return 'off';
  return o && o.text ? 'own' : 'default';
}

/** The line users of `lang` get: { text, url } or null. */
export function adOf(kv, lang) {
  const o = adLangs(kv)[lang];
  if (o && o.off) return null;
  if (o && o.text) return { text: o.text, url: o.url || null };
  return kv && kv.ad_text ? { text: kv.ad_text, url: kv.ad_url || null } : null;
}

const anyText = (kv) => !!kv.ad_text || Object.values(adLangs(kv)).some((o) => o && o.text);
const MARK = { default: '↪️', own: '✏️', off: '🚫' };

/**
 * The line (and link row) to add for `user` now, or null. Taking it counts as seen: the next one comes
 * after the gap. `user.noadsUntil` (a ⭐ purchase) skips it.
 */
export async function adFor(ctx, kv, user) {
  try {
    const ad = kv && kv.ad_on === '1' && user ? adOf(kv, ctx.lang) : null;
    if (!ad) return null;
    const now = nowSec();
    if ((user.noadsUntil || 0) > now) return null;
    if (now - (user.adAt || 0) < gapOf(kv) * 3600) return null;
    const r = await db.run(sql`UPDATE users SET ad_at = ${now} WHERE user_id = ${user.id} AND ad_at = ${user.adAt || 0}`);
    if (!r.rowsAffected) return null;
    user.adAt = now;
    await bump('n_ad_views', 1);
    return {
      line: T(ctx, 'sp.line', { text: esc(ad.text) }),
      row: ad.url ? [urlBtn(T(ctx, 'sp.btn'), ad.url)] : null,
    };
  } catch (err) {
    return null; // never in the way of the screen it decorates
  }
}

/** /admin → 📢 */
export async function showPanel(ctx, kv, note = '') {
  await answer(ctx);
  const on = kv.ad_on === '1' && anyText(kv);
  const kb = [
    [btn(T(ctx, 'sp.btn_text'), 'a:spt'), btn(T(ctx, 'sp.btn_url'), 'a:spu')],
    [btn(T(ctx, 'sp.btn_langs'), 'a:spl')],
    [btn(T(ctx, 'sp.btn_gap'), 'a:spg'), btn(T(ctx, on ? 'sp.btn_off' : 'sp.btn_on'), 'a:spo')],
    [btn(T(ctx, 'sp.btn_clear'), 'a:spx'), btn(T(ctx, 'btn.back'), 'a')],
  ];
  const changed = LANGS.filter((l) => modeOf(kv, l) !== 'default');
  const langsLine = changed.length
    ? `\n${T(ctx, 'sp.langs_line', { list: changed.map((l) => `${LANG_NAMES[l].split(' ')[0]} ${MARK[modeOf(kv, l)]}`).join(' · ') })}`
    : '';
  return show(ctx, 'admin_ads', `${note ? `${note}\n\n` : ''}${T(ctx, 'sp.panel', {
    status: T(ctx, on ? 'common.on' : 'common.off'),
    text: kv.ad_text ? esc(kv.ad_text) : T(ctx, 'sp.none'),
    url: kv.ad_url ? esc(kv.ad_url) : T(ctx, 'sp.none'),
    gap: num(ctx.lang, gapOf(kv)),
    views: num(ctx.lang, Number(kv.n_ad_views) || 0),
  })}${langsLine}`, kb);
}

/** "a:spl": every language with what it gets (↪️ the main text · ✏️ its own · 🚫 none). */
export async function showLangs(ctx, kv) {
  await answer(ctx);
  const kb = [];
  for (let i = 0; i < LANGS.length; i += 2) {
    kb.push(LANGS.slice(i, i + 2).map((l) => btn(`${MARK[modeOf(kv, l)]} ${LANG_NAMES[l]}`, `a:spv:${l}`)));
  }
  kb.push([btn(T(ctx, 'btn.back'), 'a:sp')]);
  return show(ctx, 'admin_ads_langs', T(ctx, 'sp.langs_title'), kb);
}

/** "a:spv:<lang>": one language's sponsored line, and how to change it. */
export async function showLang(ctx, kv, lang, note = '') {
  if (!LANGS.includes(lang)) return answer(ctx);
  await answer(ctx);
  const mode = modeOf(kv, lang);
  const ad = adOf(kv, lang);
  const kb = [
    [btn(T(ctx, 'sp.btn_l_text'), `a:splt:${lang}`), btn(T(ctx, 'sp.btn_l_url'), `a:splu:${lang}`)],
    [btn(T(ctx, 'sp.btn_l_off'), `a:splo:${lang}`), btn(T(ctx, 'sp.btn_l_default'), `a:spld:${lang}`)],
    [btn(T(ctx, 'btn.back'), 'a:spl')],
  ];
  return show(ctx, 'admin_ads_lang', `${note ? `${note}\n\n` : ''}${T(ctx, 'sp.lang_panel', {
    lang: LANG_NAMES[lang],
    mode: `${MARK[mode]} ${T(ctx, `sp.l_${mode}`)}`,
    text: ad ? esc(ad.text) : T(ctx, 'sp.none'),
    url: ad && ad.url ? esc(ad.url) : T(ctx, 'sp.none'),
  })}`, kb);
}

/** "a:splt:<lang>" its own text · "a:splu:<lang>" its own link (after its own text). */
export async function askLang(ctx, user, kv, which, lang) {
  if (!LANGS.includes(lang)) return answer(ctx);
  if (which === 'u' && modeOf(kv, lang) !== 'own') return answer(ctx, T(ctx, 'sp.no_text'), { alert: true });
  await setState(user.id, which === 't' ? 'ad_ltext' : 'ad_lurl', { lang });
  await answer(ctx);
  return show(ctx, 'admin_ads_ask', T(ctx, which === 't' ? 'sp.ask_text' : 'sp.ask_url', { max: num(ctx.lang, AD_MAX_LEN) }),
    [[btn(T(ctx, 'btn.cancel'), `a:spv:${lang}`)]]);
}

/** "a:splo:<lang>" no sponsored line in that language · "a:spld:<lang>" back to the main text. */
export async function setLangMode(ctx, kv, lang, mode) {
  if (!LANGS.includes(lang)) return answer(ctx);
  const map = adLangs(kv);
  if (mode === 'off') map[lang] = { off: 1 };
  else delete map[lang];
  await saveAdLangs(kv, map);
  return showLang(ctx, kv, lang, T(ctx, 'sp.saved'));
}

/** https, a host name, then anything without spaces or quotes (no URL class in the isolate); '-' = none. */
function parseUrl(v) {
  if (v === '-') return { url: null };
  if (v.length > 200 || !/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d{2,5})?(?:[/?#][^\s<>"']*)?$/.test(v)) return null;
  return { url: v };
}

const ASKS = { t: ['ad_text', 'sp.ask_text'], u: ['ad_url', 'sp.ask_url'], g: ['ad_gap', 'sp.ask_gap'] };

export async function ask(ctx, user, which) {
  const [state, key] = ASKS[which];
  await setState(user.id, state);
  await answer(ctx);
  return show(ctx, 'admin_ads_ask', T(ctx, key, { max: num(ctx.lang, AD_MAX_LEN) }), [[btn(T(ctx, 'btn.cancel'), 'a:sp')]]);
}

/** The owner's answer to one of the questions above (states ad_text / ad_url / ad_gap / ad_ltext / ad_lurl). */
export async function onInput(ctx, user, kv, state, text, data = null) {
  const v = String(text || '').trim();
  if (state === 'ad_ltext' || state === 'ad_lurl') return onLangInput(ctx, user, kv, state, v, data);
  const retry = [[btn(T(ctx, 'btn.cancel'), 'a:sp')]];
  if (state === 'ad_text') {
    if (!v || v.length > AD_MAX_LEN) return send(ctx, 'admin_ads_bad', T(ctx, 'sp.too_long', { max: num(ctx.lang, AD_MAX_LEN) }), retry);
    await setKv('ad_text', v);
    kv.ad_text = v;
  } else if (state === 'ad_url') {
    const parsed = parseUrl(v);
    if (!parsed) return send(ctx, 'admin_ads_bad', T(ctx, 'sp.bad_url'), retry);
    await setKv('ad_url', parsed.url);
    kv.ad_url = parsed.url;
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

/** A language's own text or link (states ad_ltext / ad_lurl, data { lang }). */
async function onLangInput(ctx, user, kv, state, v, data) {
  const lang = data && LANGS.includes(data.lang) ? data.lang : null;
  if (!lang) {
    await clearState(user.id);
    return showPanel(ctx, kv);
  }
  const retry = [[btn(T(ctx, 'btn.cancel'), `a:spv:${lang}`)]];
  const map = adLangs(kv);
  const own = map[lang] && map[lang].text ? map[lang] : null;
  if (state === 'ad_ltext') {
    if (!v || v.length > AD_MAX_LEN) return send(ctx, 'admin_ads_bad', T(ctx, 'sp.too_long', { max: num(ctx.lang, AD_MAX_LEN) }), retry);
    map[lang] = { text: v, url: own ? own.url || null : null };
  } else {
    const parsed = parseUrl(v);
    if (!parsed) return send(ctx, 'admin_ads_bad', T(ctx, 'sp.bad_url'), retry);
    if (!own) { // its own text was replaced meanwhile: nothing to put a link under
      await clearState(user.id);
      ctx.messageId = null;
      return showLang(ctx, kv, lang, T(ctx, 'sp.no_text'));
    }
    map[lang] = { text: own.text, url: parsed.url };
  }
  await saveAdLangs(kv, map);
  await clearState(user.id);
  ctx.messageId = null;
  return showLang(ctx, kv, lang, T(ctx, 'sp.saved'));
}

export async function toggle(ctx, kv) {
  if (kv.ad_on !== '1' && !anyText(kv)) return answer(ctx, T(ctx, 'sp.no_text'), { alert: true });
  const on = kv.ad_on !== '1';
  await setKv('ad_on', on ? '1' : '0');
  kv.ad_on = on ? '1' : '0';
  return showPanel(ctx, kv);
}

export async function clear(ctx, kv) {
  for (const k of ['ad_on', 'ad_text', 'ad_url', 'ad_langs']) {
    await setKv(k, null);
    kv[k] = null;
  }
  return showPanel(ctx, kv, T(ctx, 'sp.cleared'));
}
