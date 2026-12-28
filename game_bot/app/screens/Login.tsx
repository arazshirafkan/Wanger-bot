// "Continue with Google", which the own server asks for before anything else. On the website the button
// leads through Google and back. In Telegram it opens the browser (Google signs nobody in inside an
// app's webview) with a one-time link to this Telegram account; meanwhile this screen keeps asking the
// server whether it is done.
import { useEffect, useRef, useState } from 'preact/hooks';
import { LANGS, t as tr } from '../../tgcloud/lib/i18n/index.js';
import { lang, t } from '../i18n';
import { call, haptic, onActiveChange, onSite, openLink, startParam } from '../tg';
import { Button, GameCover, Spinner, toast } from '../ui';

const LINK_MS = 10 * 60 * 1000; /* the server's links last 15 minutes: ask for a new one well before */
const COVERS = ['chess', 'hokm', 'ludo', 'domino', 'sea'];

/* Google's "G" mark in its own colours, as its branding rules ask. */
const G = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

/* `retry`: asks the server again; true once the player is signed in. */
export function Login({ retry, setLanguage }: { retry: () => Promise<boolean>; setLanguage: (l: string) => void }) {
  const [url, setUrl] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [checking, setChecking] = useState(false);
  const asking = useRef(false);

  async function newLink() {
    try {
      const r = await call<{ linked: boolean; url?: string }>('authLink', { lang: lang() });
      if (r.linked) await retry();
      else setUrl(r.url || '');
    } catch {
      toast(t('error_generic'), 'bad');
    }
  }

  async function check(byHand = false) {
    if (asking.current) return;
    asking.current = true;
    if (byHand) setChecking(true);
    const ok = await retry();
    asking.current = false;
    if (byHand) setChecking(false);
    if (ok) haptic.success();
    else if (byHand) toast(t('login_not_yet'), 'bad');
  }

  useEffect(() => {
    if (onSite) {
      const q = new URLSearchParams(location.search);
      if (q.get('login') === 'failed') {
        toast(t('login_failed'), 'bad');
        q.delete('login');
        window.history.replaceState(null, '', q.toString() ? `/?${q}` : '/');
      }
      return undefined;
    }
    newLink();
    const id = window.setInterval(newLink, LINK_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!waiting) return undefined;
    const id = window.setInterval(() => check(), 3000);
    const off = onActiveChange((active) => active && check());
    return () => {
      window.clearInterval(id);
      off();
    };
  }, [waiting]);

  const label = <><G />{t('login_google')}</>;
  const sp = startParam();
  return (
    <div class="login screen-in">
      <div class="login-art" aria-hidden="true">
        {COVERS.map((g, i) => <span key={g} style={{ '--i': i - 2 } as Record<string, number>}><GameCover game={g} /></span>)}
      </div>
      <h1>{t('login_title')}</h1>
      <p class="hint">{t('login_text')}</p>
      {onSite
        ? <a class="btn google block" href={`/auth/google?lang=${lang()}${sp ? `&sp=${encodeURIComponent(sp)}` : ''}`}>{label}</a>
        : <button class="btn google block" disabled={!url} onClick={() => { haptic.medium(); openLink(url); setWaiting(true); }}>{label}</button>}
      {waiting && (
        <div class="card pad login-wait">
          <Spinner />
          <span>{t('login_waiting')}</span>
          <Button kind="secondary" disabled={checking} onClick={() => check(true)}>{t('login_check')}</Button>
        </div>
      )}
      <p class="hint small">{t('login_privacy')} {onSite && <a href={`/privacy?lang=${lang()}`}>{t('login_privacy_page')}</a>}</p>
      <div class="login-langs">
        {LANGS.map((l: string) => <button key={l} class={`cat${l === lang() ? ' on' : ''}`} onClick={() => { haptic.select(); setLanguage(l); }}>{tr(l, 'lang_name')}</button>)}
      </div>
    </div>
  );
}
