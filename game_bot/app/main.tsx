import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/800.css';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/800.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/screens.css';
import './styles/games.css';
import './styles/premium.css';
import './styles/premium-detail.css';
import { render } from 'preact';

/*
 * Telegram is an optional host, not a prerequisite for loading the web application.
 * Load its bridge only for a genuine Telegram WebApp launch. Import App/tg afterwards because
 * tg.ts intentionally captures Telegram.WebApp once during module evaluation.
 */
function isTelegramLaunch(): boolean {
  if ((window as any).Telegram?.WebApp) return true;
  const launch = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return launch.has('tgWebAppData') || launch.has('tgWebAppVersion');
}

async function loadTelegramBridge(): Promise<void> {
  if (!isTelegramLaunch() || (window as any).Telegram?.WebApp) return;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Telegram bridge could not be loaded'));
    document.head.appendChild(script);
  });
}

async function start() {
  try {
    await loadTelegramBridge().catch(() => {
      /* A failed optional host integration must not prevent the standalone shell from loading. */
    });
    const [{ App }, telegram] = await Promise.all([import('./App'), import('./tg')]);
    telegram.initTelegram();
    window.addEventListener('error', (e) => telegram.logEvent('js-error', {
      msg: String(e.message).slice(0, 160),
      at: `${String(e.filename || '').split('/').pop()}:${e.lineno}`,
    }));
    window.addEventListener('unhandledrejection', (e) => telegram.logEvent('js-reject', {
      msg: String((e.reason && e.reason.message) || e.reason).slice(0, 160),
    }));
    render(<App />, document.getElementById('app')!);
  } catch (error) {
    const root = document.getElementById('app');
    if (root) {
      root.textContent = 'Wanger Game could not start. Please reload the page.';
      root.setAttribute('role', 'alert');
    }
    console.error('Application startup failed', error);
  }
}

void start();
