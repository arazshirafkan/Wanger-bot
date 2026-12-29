// Settings: language (saved on the server, used by the bot too) and vibration (this device).
import { useState } from 'preact/hooks';
import { LANGS, t as tr } from '../../tgcloud/lib/i18n/index.js';
import { OWNER_ID } from '../../tgcloud/lib/config.js';
import { useApp } from '../ctx';
import { lang, t } from '../i18n';
import { call, haptic, hapticsEnabled, inTelegram, setHaptics, webApp, copyText } from '../tg';
import { Icon, toast } from '../ui';
import { errorText } from '../useRoom';

const FLAGS: Record<string, string> = { en: '🇬🇧', fr: '🇫🇷', ru: '🇷🇺', fa: '🇮🇷' };

export function Settings() {
  const { setLanguage } = useApp();
  const [vib, setVib] = useState(hapticsEnabled());
  const [busy, setBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);

  async function linkTelegram() {
    if (linkBusy || !webApp?.initData) return;
    setLinkBusy(true);
    try {
      const response=await fetch('/api/auth/link-telegram',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({initData:webApp.initData})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok) throw new Error(data?.error?.message||data?.error?.code||t('error_generic'));
      toast(t('st_link_telegram_done'),'good');
    } catch(e) { toast((e as Error).message||t('error_generic'),'bad'); }
    finally { setLinkBusy(false); }
  }

  async function importTelegramHistory() {
    if (importBusy || !webApp?.Serverless?.call) return;
    setImportBusy(true);
    try {
      const exported = await new Promise<{payload:unknown;signature:string}>((resolve,reject) => {
        webApp.Serverless.call('exportMyData', {}, (error:unknown, result:{payload:unknown;signature:string}) => error ? reject(error) : resolve(result));
      });
      const response=await fetch('/api/auth/import-telegram',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(exported)});
      const data=await response.json().catch(()=>({}));
      if(!response.ok) throw new Error(data?.error?.message||data?.error?.code||t('error_generic'));
      toast(data.alreadyImported?t('st_import_already'):t('st_import_done'),'good');
    } catch(e) { toast((e as Error).message||t('error_generic'),'bad'); }
    finally { setImportBusy(false); }
  }

  async function copyMigrationKey() {
    if (keyBusy || !webApp?.Serverless?.call) return;
    setKeyBusy(true);
    try {
      const result=await new Promise<{secret:string}>((resolve,reject) => {
        webApp.Serverless.call('migrationKey', {}, (error:unknown, value:{secret:string}) => error ? reject(error) : resolve(value));
      });
      if (!await copyText(result.secret)) throw new Error(t('error_generic'));
      toast(t('st_migration_key_copied'),'good');
    } catch(e) { toast((e as Error).message||t('error_generic'),'bad'); }
    finally { setKeyBusy(false); }
  }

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
      <div class="section-title">{t('st_haptics')}</div>
      <div class="card list">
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
      </div>
      {!inTelegram && webApp?.initData && (
        <>
          <div class="section-title">{t('st_link_account')}</div>
          <div class="card list">
            <button class="list-item option" disabled={linkBusy} onClick={linkTelegram}>
              <span class="flag">🔗</span>
              <span class="spacer">{linkBusy?t('loading'):t('st_link_telegram')}</span>
              <Icon name="arrow-up-right" size={18} />
            </button>
          </div>
          <p class="hint">{t('st_link_telegram_hint')}</p>
          <div class="card list">
            <button class="list-item option" disabled={importBusy} onClick={importTelegramHistory}>
              <span class="flag">📦</span>
              <span class="spacer">{importBusy?t('loading'):t('st_import_telegram')}</span>
              <Icon name="download" size={18} />
            </button>
          </div>
          <p class="hint">{t('st_import_telegram_hint')}</p>
          {webApp?.initDataUnsafe?.user?.id === OWNER_ID && (
            <button class="btn secondary block" disabled={keyBusy} onClick={copyMigrationKey}>
              {keyBusy?t('loading'):t('st_migration_key')}
            </button>
          )}
        </>
      )}
      {!inTelegram && <div class="section-title">{t('tab_settings')}</div>}
      {!inTelegram && <button class="btn danger block" onClick={async () => { try { await call('auth/logout'); location.reload(); } catch { toast(t('error_generic'), 'bad'); } }}>↪ Sign out</button>}
      <p class="hint center" style={{ marginTop: '22px' }}>{t('app_name')} · {t('st_about')}</p>
    </div>
  );
}
