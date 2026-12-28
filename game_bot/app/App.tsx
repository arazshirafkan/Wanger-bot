// The app shell: boots (who am I, signed in, joined?), routes the startapp payload (a room, a solo game,
// or the owner's broadcast page), keeps a navigation stack wired to Telegram's BackButton (on the website:
// the browser's history and a back button of its own), and turns swipe-to-close off while a game is open.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { parsePayload, payloadFor } from '../tgcloud/lib/payload.js';
import { type Account, AppCtx, type Ctx, type Me, type Route, type Tab } from './ctx';
import { setLang, t } from './i18n';
import { Broadcast } from './screens/Broadcast';
import { Home } from './screens/Home';
import { JoinGate } from './screens/JoinGate';
import { Login } from './screens/Login';
import { Profile } from './screens/Profile';
import { Ranks } from './screens/Ranks';
import { Room } from './screens/Room';
import { Settings } from './screens/Settings';
import { Solo } from './screens/Solo';
import { ApiError, call, findSite, launchLang, logEvent, onNotJoined, onSignedOut, onSite, setBack, setSwipes, startParam, webApp } from './tg';
import { Icon, Spinner, Toasts } from './ui';

type Boot = { me: Me; account?: Account; join: { ok: boolean; missing?: { title: string; url: string | null }[] } };

function firstRoute(me: Me): Route[] {
  const base: Route[] = [{ name: 'tabs', tab: 'home' }];
  /* ?page=broadcast (the query string: Telegram puts its launch parameters in the hash) */
  if (me.owner && new URLSearchParams(location.search).get('page') === 'broadcast') return base.concat([{ name: 'broadcast' }]);
  const p = parsePayload(startParam());
  if (!p) return base;
  if (p.room) return base.concat([{ name: 'room', game: p.game, room: p.room }]);
  if (p.game === 'codeword' || p.game === 'fusion') return base.concat([{ name: p.game }]);
  return base;
}

/* The website address of a screen. */
function pathOf(r: Route): string {
  if (r.name === 'room') return `/?sp=${payloadFor(r.game, r.room)}`;
  return r.name === 'codeword' || r.name === 'fusion' ? `/?sp=${payloadFor(r.name, null)}` : '/';
}

/* The language chosen on the sign-in screen, until there is an account to keep it. */
const LANG_KEY = 'lang-before-login';
function pickedLang(value?: string | null): string {
  try {
    if (value === null) sessionStorage.removeItem(LANG_KEY);
    else if (value) sessionStorage.setItem(LANG_KEY, value);
    return sessionStorage.getItem(LANG_KEY) || '';
  } catch {
    return ''; /* storage blocked */
  }
}

const TABS: { tab: Tab; icon: string; label: string }[] = [
  { tab: 'home', icon: 'home', label: 'tab_home' },
  { tab: 'ranks', icon: 'trophy', label: 'tab_ranks' },
  { tab: 'profile', icon: 'user', label: 'tab_profile' },
  { tab: 'settings', icon: 'settings', label: 'tab_settings' },
];

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [login, setLogin] = useState(false);
  const [failed, setFailed] = useState('');
  const [missing, setMissing] = useState<{ title: string; url: string | null }[] | null>(null);
  const [stack, setStack] = useState<Route[]>([{ name: 'tabs', tab: 'home' }]);
  const [langKey, setLangKey] = useState('en');

  function show(l: string) {
    setLang(l);
    setLangKey(l);
  }

  /* The first call. False: the server wants a sign-in first (the Login screen is showing). */
  const quiet = useRef(false);
  async function boot(): Promise<boolean> {
    try {
      const b = await call<Boot>('boot');
      const picked = pickedLang();
      if (picked && picked !== b.me.lang) {
        b.me.lang = picked;
        await call('setLanguage', { lang: picked }).catch(() => {});
      }
      pickedLang(null);
      show(b.me.lang);
      setMe(b.me);
      setAccount(b.account || null);
      setMissing(b.join.ok ? null : b.join.missing || []);
      setStack(firstRoute(b.me));
      setLogin(false);
      quiet.current = true;
      const d = webApp?.initDataUnsafe || {};
      logEvent('boot', { start: startParam(), via: onSite ? 'site' : d.chat_type ? `link:${d.chat_type}` : d.query_id ? 'button' : 'other', joined: b.join.ok });
      return true;
    } catch (e) {
      /* while the Login screen asks again and again, a lost connection is no reason to give up */
      if (!(e instanceof ApiError && e.code === 'LOGIN') && !quiet.current) setFailed('error');
      return false;
    }
  }

  useEffect(() => {
    show(pickedLang() || launchLang());
    onNotJoined((channels) => setMissing(channels));
    onSignedOut(() => {
      quiet.current = true;
      setMe(null);
      setLogin(true);
    });
    if (!onSite) {
      boot();
      return;
    }
    findSite().then((site) => {
      if (!site) setFailed('outside');
      else if (site.signedIn) boot();
      else {
        quiet.current = true;
        setLogin(true);
      }
    });
  }, []);

  const top = stack[stack.length - 1];

  const ctx = useMemo<Ctx | null>(() => {
    if (!me) return null;
    return {
      me,
      account,
      signOut: async () => {
        await call('authSignOut');
        setStack([{ name: 'tabs', tab: 'home' }]);
        setBack(null);
        setMe(null);
        setLogin(true);
      },
      go: (r) => setStack((s) => s.concat([r])),
      back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
      setTab: (tab) => setStack([{ name: 'tabs', tab }]),
      setLanguage: async (lang) => {
        await call('setLanguage', { lang });
        show(lang);
        setMe((m) => (m ? { ...m, lang } : m));
      },
    };
  }, [me, account]);

  useEffect(() => {
    if (!ctx) return;
    setBack(stack.length > 1 && !missing ? ctx.back : null, pathOf(top));
    setSwipes(top.name === 'tabs' || !!missing);
  }, [stack, ctx, missing]);

  if (failed) {
    return (
      <div class="app no-tabs">
        <div class="center-screen">
          <div class="stack" style={{ alignItems: 'center' }}>
            <div style={{ fontSize: '44px' }}>🎮</div>
            <h2>{t('app_name')}</h2>
            <p class="hint">{failed === 'outside' ? 'Open this app from Telegram.' : t('error_generic')}</p>
          </div>
        </div>
      </div>
    );
  }
  if (login) {
    return (
      <div key={langKey} class="app no-tabs">
        <div class="glow" />
        <Toasts />
        <Login retry={boot} setLanguage={(l) => { pickedLang(l); show(l); }} />
      </div>
    );
  }
  if (!ctx) {
    return (
      <div class="app no-tabs">
        <div class="center-screen"><Spinner /></div>
      </div>
    );
  }

  let body;
  if (missing) {
    body = <JoinGate channels={missing} onDone={() => setMissing(null)} />;
  } else if (top.name === 'tabs') {
    body = top.tab === 'home' ? <Home /> : top.tab === 'ranks' ? <Ranks /> : top.tab === 'profile' ? <Profile /> : <Settings />;
  } else if (top.name === 'room') {
    body = <Room key={top.room} game={top.game} roomId={top.room} />;
  } else if (top.name === 'broadcast') {
    body = <Broadcast />;
  } else {
    body = <Solo key={top.name} game={top.name} />;
  }
  const tabs = top.name === 'tabs' && !missing;

  return (
    <AppCtx.Provider value={ctx}>
      <div key={langKey} class={`app${tabs ? '' : ' no-tabs'}`}>
        <div class="glow" />
        <Toasts />
        {onSite && stack.length > 1 && !missing && (
          <button class="site-back" aria-label={t('back')} onClick={ctx.back}><Icon name="back" size={20} />{t('back')}</button>
        )}
        {body}
        {tabs && (
          <nav class="tabbar">
            {TABS.map((x) => (
              <button key={x.tab} class={top.tab === x.tab ? 'on' : ''} onClick={() => ctx.setTab(x.tab)}>
                <Icon name={x.icon} />
                {t(x.label)}
              </button>
            ))}
          </nav>
        )}
      </div>
    </AppCtx.Provider>
  );
}
