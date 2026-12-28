// The bridge to where the app runs. In Telegram: the WebApp object, theme, haptics, BackButton, swipes,
// links, sharing, and Serverless.call as a promise; everything degrades gracefully on older clients. On
// the website (the own server, opened in a browser): the same functions on the browser's own means.

/* eslint-disable @typescript-eslint/no-explicit-any */
const W: any = (window as any).Telegram?.WebApp;

export const webApp = W;
export const inTelegram = !!(W && W.initData);
/* Outside Telegram this is the website, if the server it came from has sign-in (see findSite). */
export const onSite = !inTelegram;

const supports = (v: string) => !!(W && typeof W.isVersionAtLeast === 'function' && W.isVersionAtLeast(v));

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const root = document.documentElement;
  root.dataset.scheme = (onSite ? systemDark.matches : W?.colorScheme === 'dark') ? 'dark' : 'light';
  if (onSite) return;
  try {
    if (supports('6.1')) {
      W.setHeaderColor('secondary_bg_color');
      W.setBackgroundColor('secondary_bg_color');
    }
    if (supports('7.10')) W.setBottomBarColor('secondary_bg_color');
  } catch {
    /* older client */
  }
}

export function initTelegram() {
  if (onSite) {
    applyTheme();
    systemDark.addEventListener('change', applyTheme);
    return;
  }
  W.ready();
  W.expand();
  applyTheme();
  W.onEvent('themeChanged', applyTheme);
}

/* ---------- haptics (switchable in Settings; remembered on this device) ---------- */

let hapticsOn = true;
try {
  hapticsOn = localStorage.getItem('haptics') !== '0';
} catch {
  /* storage blocked */
}

export function setHaptics(on: boolean) {
  hapticsOn = on;
  try {
    localStorage.setItem('haptics', on ? '1' : '0');
  } catch {
    /* storage blocked */
  }
}
export const hapticsEnabled = () => hapticsOn;

function hf(fn: (h: any) => void) {
  if (!hapticsOn || !W?.HapticFeedback || !supports('6.1')) return;
  try {
    fn(W.HapticFeedback);
  } catch {
    /* not available */
  }
}

export const haptic = {
  tap: () => hf((h) => h.impactOccurred('light')),
  soft: () => hf((h) => h.impactOccurred('soft')),
  medium: () => hf((h) => h.impactOccurred('medium')),
  heavy: () => hf((h) => h.impactOccurred('heavy')),
  select: () => hf((h) => h.selectionChanged()),
  success: () => hf((h) => h.notificationOccurred('success')),
  warning: () => hf((h) => h.notificationOccurred('warning')),
  error: () => hf((h) => h.notificationOccurred('error')),
};

/* ---------- BackButton and swipe-to-close ---------- */

let backHandler: (() => void) | null = null;
function onBack() {
  if (backHandler) backHandler();
}
if (W?.BackButton) W.BackButton.onClick(onBack);

/*
 * The website: the browser's back button. While there is something to go back to, one extra history entry
 * exists, whose address opens the current screen (`path`: a room's address can be reloaded or shared).
 */
let pushed = false;
let ignorePop = false;
if (onSite) {
  window.addEventListener('popstate', () => {
    if (ignorePop) {
      ignorePop = false;
      return;
    }
    if (!pushed) return;
    pushed = false;
    onBack();
  });
}

function siteBack(path: string) {
  if (backHandler) {
    if (pushed) window.history.replaceState(null, '', path);
    else {
      window.history.replaceState(null, '', '/');
      window.history.pushState(null, '', path);
      pushed = true;
    }
  } else if (pushed) {
    pushed = false;
    ignorePop = true;
    window.history.back();
  }
}

export function setBack(handler: (() => void) | null, path = '/') {
  backHandler = handler;
  if (onSite) {
    siteBack(path);
    return;
  }
  if (!W?.BackButton || !supports('6.1')) return;
  if (handler) W.BackButton.show();
  else W.BackButton.hide();
}

export function setSwipes(enabled: boolean) {
  if (!supports('7.7')) return;
  try {
    if (enabled) W.enableVerticalSwipes();
    else W.disableVerticalSwipes();
  } catch {
    /* not available */
  }
}

/* ---------- launch info, links, sharing ---------- */

export function startParam(): string {
  const p = W?.initDataUnsafe?.start_param;
  if (p) return String(p);
  try {
    /* ?sp=: the bot's own "open the game" buttons (web_app buttons carry no start_param) */
    const q = new URLSearchParams(location.search);
    return q.get('tgWebAppStartParam') || q.get('sp') || '';
  } catch {
    return '';
  }
}

export const launchLang = (): string => String(W?.initDataUnsafe?.user?.language_code || navigator.language || 'en');

export function openLink(url: string) {
  if (onSite) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  if (/^https:\/\/t\.me\//.test(url)) W.openTelegramLink(url);
  else W.openLink(url);
}

/*
 * Telegram's share dialog for a message the bot prepared with savePreparedInlineMessage (Bot API
 * 8.0+). Resolves with { sent, error }: error is the client's reason when it wasn't sent
 * (USER_DECLINED when the user closed the dialog; UNSUPPORTED, MESSAGE_EXPIRED, … otherwise).
 * Rejects where the method isn't available at all.
 */
export function shareMessage(id: string): Promise<{ sent: boolean; error: string }> {
  return new Promise((resolve, reject) => {
    if (!W || !supports('8.0')) {
      reject(new Error('unsupported'));
      return;
    }
    let error = '';
    const onFail = (e: any) => {
      error = String(e?.error || 'UNKNOWN_ERROR');
    };
    W.onEvent('shareMessageFailed', onFail);
    try {
      /* the callback runs just before the shareMessageFailed event: read the error a moment later */
      W.shareMessage(id, (sent: boolean) => window.setTimeout(() => {
        W.offEvent('shareMessageFailed', onFail);
        resolve({ sent: !!sent, error });
      }, 0));
    } catch (e) {
      W.offEvent('shareMessageFailed', onFail);
      reject(e);
    }
  });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* not allowed in this webview: the old way below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/*
 * The chat picker with "@bot <query>" typed in (the inline results are the invitations). Throws
 * where it isn't available: old clients, or a launch without inline mode. Chat types may only be
 * users, bots, groups and channels — anything else makes telegram-web-app.js throw.
 */
export function switchInline(query: string) {
  if (!W || !supports('6.7')) throw new Error('unsupported');
  W.switchInlineQuery(query, ['users', 'groups']);
}

export function onActiveChange(cb: (active: boolean) => void) {
  const vis = () => cb(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', vis);
  const act = () => cb(true);
  const deact = () => cb(false);
  if (W?.onEvent) {
    W.onEvent('activated', act);
    W.onEvent('deactivated', deact);
  }
  return () => {
    document.removeEventListener('visibilitychange', vis);
    if (W?.offEvent) {
      W.offEvent('activated', act);
      W.offEvent('deactivated', deact);
    }
  };
}

/* The website's address of a game or room (a start payload), for sharing. */
export const siteLink = (payload: string) => `${location.origin}/?sp=${payload}`;

/* The browser's own share dialog, where it has one (phones do). False: not shared. */
export const canShare = () => typeof navigator.share === 'function';
export async function shareLink(url: string, text: string): Promise<boolean> {
  try {
    await navigator.share({ url, text });
    return true;
  } catch {
    return false;
  }
}

/* ---------- endpoints ---------- */

/* On the website: is this server the own server (with sign-in), and is this browser signed in? */
export async function findSite(): Promise<{ google: boolean; signedIn: boolean } | null> {
  try {
    const r = await fetch('/auth/me', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    const data = await r.json();
    return data && data.google ? data : null;
  } catch {
    return null; /* Telegram Serverless only serves the app inside Telegram */
  }
}

/* The website's way to the endpoints: the same address and answers as Telegram's script, with the session cookie. */
async function siteCall(name: string, input: Record<string, unknown>) {
  let res: Response;
  try {
    res = await fetch(`/api/${name}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  } catch (e) {
    throw { type: '', status: 0, message: String((e as Error)?.message || e) };
  }
  const data = await res.json().catch(() => null);
  if (data?.ok) return data.result;
  throw { type: String(data?.error_type || ''), status: res.status, message: data?.description || `HTTP ${res.status}`, parameters: data?.parameters };
}

/* Any endpoint of the server, wherever the app runs: cb(error, result). */
function request(name: string, input: Record<string, unknown>, cb: (err: any, result?: any) => void) {
  if (onSite) siteCall(name, input).then((r) => cb(null, r), (e) => cb(e));
  else if (W.Serverless?.call) W.Serverless.call(name, input, cb);
  else cb({ type: 'OLD_TELEGRAM', message: 'telegram-web-app.js has no Serverless.call' });
}

export class ApiError extends Error {
  code: string;
  params: any;
  status: number;
  constructor(err: any) {
    super(err?.message || 'error');
    this.params = err?.parameters || {};
    this.code = err?.type === 'ENDPOINT_ERROR' ? String(this.params.code || err.message) : String(err?.type || 'NETWORK');
    this.status = Number(err?.status || 0);
  }
}

/*
 * Reports a launch or a client-side failure to the server (the client_log table, shown in the owner
 * panel): the only way to see what really happens inside Telegram's webviews. At most 25 a session.
 */
let logged = 0;
export function logEvent(kind: string, data: Record<string, unknown> = {}) {
  if (logged >= 25) return;
  logged += 1;
  try {
    request('clientLog', { kind, data: { ...data, p: onSite ? 'site' : W.platform, v: W?.version } }, () => {});
  } catch {
    /* nothing to do */
  }
}

/* Called when any endpoint says the user must join the channels first (the App shows the gate). */
let notJoined: (channels: any[]) => void = () => {};
export const onNotJoined = (cb: (channels: any[]) => void) => {
  notJoined = cb;
};

/* Called when the server wants a Google sign-in first (the own server: at the start, or a session that ended). */
let signedOut: () => void = () => {};
export const onSignedOut = (cb: () => void) => {
  signedOut = cb;
};

export function call<T = any>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    request(name, input, (err: any, result: T) => {
      if (!err) {
        resolve(result);
        return;
      }
      const e = new ApiError(err);
      if (e.code === 'NOT_JOINED') notJoined(e.params.channels || []);
      if (e.code === 'LOGIN') signedOut();
      /* the platform's own failures (not a game's refusals): unreachable, unauthorized, crashed */
      if (err.type !== 'ENDPOINT_ERROR') logEvent('api-error', { name, type: String(err.type || ''), status: e.status, msg: String(err.message || '').slice(0, 120) });
      reject(e);
    });
  });
}
