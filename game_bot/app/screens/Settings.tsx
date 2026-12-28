// Settings: language (saved on the server, used by the bot too), vibration (this device, in Telegram) and
// the Google account (on the own server).
import { useState } from 'preact/hooks';
import { LANGS, t as tr } from '../../tgcloud/lib/i18n/index.js';
import { useApp } from '../ctx';
import { lang, t } from '../i18n';
import { haptic, hapticsEnabled, onSite, setHaptics } from '../tg';
import { Icon, toast } from '../ui';
import { errorText } from '../useRoom';

const FLAGS: Record<string, string> = { en: '🇬🇧', fr: '🇫🇷', ru: '🇷🇺', fa: '🇮🇷' };

export function Settings() {
  const { setLanguage, account, signOut } = useApp();
  const [vib, setVib] = useState(hapticsEnabled());
  const [busy, setBusy] = useState(false);

  async function pick(l: string) {
    if (l === lang() || busy) return;
    haptic.select();
    setBusy(true);
    try {
      await setLanguage(l);
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    if (busy) return;
    haptic.medium();
    setBusy(true);
    try {
      await signOut();
    } catch (e) {
      toast(errorText(e), 'bad');
      setBusy(false);
    }
  }

  return (
    <div class="screen-in">
      <h1 class="page-title">{t('tab_settings')}</h1>
      <div class="section-title">{t('st_language')}</div>
      <div class="card list">
        {LANGS.map((l: string) => (
          <button key={l} class="list-item option" onClick={() => pick(l)}>
            <span class="flag">{FLAGS[l]}</span>
            <span class="spacer">{tr(l, 'lang_name')}</span>
            {l === lang() && <span class="check"><Icon name="check" size={18} /></span>}
          </button>
        ))}
      </div>
      {account && (
        <>
          <div class="section-title">{t('st_account')}</div>
          <div class="card list">
            <div class="list-item">
              <span class="flag">👤</span>
              <span class="spacer ellipsis" dir="ltr">{account.email}</span>
              {account.telegram && <span class="chip brand">Telegram</span>}
            </div>
            <button class="list-item option" disabled={busy} onClick={leave}>
              <span class="flag">{onSite ? '🚪' : '🔁'}</span>
              <span class="spacer">{t(onSite ? 'st_sign_out' : 'st_other_google')}</span>
            </button>
          </div>
          {onSite && !account.telegram && <p class="hint" style={{ margin: '10px 4px 0' }}>{t('st_link_hint')}</p>}
        </>
      )}
      {!onSite && <div class="section-title">{t('st_haptics')}</div>}
      {!onSite && <div class="card list">
        <button
          class="list-item option"
          onClick={() => {
            setHaptics(!vib);
            setVib(!vib);
            haptic.medium();
          }}
        >
          <span class="flag">📳</span>
          <span class="spacer">{t('st_haptics')}</span>
          <span class={`switch${vib ? ' on' : ''}`}><i /></span>
        </button>
      </div>}
      <p class="hint center" style={{ marginTop: '22px' }}>{t('app_name')} · {t(account ? 'st_about_site' : 'st_about')}{onSite && <> · <a href={`/privacy?lang=${lang()}`}>{t('login_privacy_page')}</a></>}</p>
    </div>
  );
}
