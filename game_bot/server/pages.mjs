// The few pages the server draws itself (the rest of the site is the Mini App's build): connecting a
// Telegram account to Google, how that ended, and the privacy page Google asks an app to have.
import { isRtl, LANGS, t as tr } from '../tgcloud/lib/i18n/index.js';

const T = {
  en: {
    link_title: 'Connect your Google account', link_as: 'Telegram account', link_warn: 'Not your Telegram account? Then someone else sent you this link: close the page.',
    done_title: 'All set!', done_text: 'Your Google account is connected. Go back to Telegram, the games are open.',
    expired_title: 'This link has expired', expired_text: 'Go back to the game in Telegram and tap the sign-in button again.',
    taken_title: 'Already in use', taken_text: 'This Google account belongs to another Telegram account. Choose another Google account.',
    other_title: 'Already connected', other_text: 'This Telegram account already has another Google account. You can change it in the settings of the game.',
    failed_title: 'Signing in didn\'t work', failed_text: 'Nothing was changed. Please try again.',
    again: 'Try again', telegram: 'Back to Telegram', site: 'Open the games',
    privacy: 'Privacy', privacy_lines: [
      'When you sign in with Google we store your Google account number, e-mail address and first name, so that your games, points and rank stay yours.',
      'We never see your Google password and get no access to your mail, contacts or files.',
      'If you use the bot in Telegram, we also store your Telegram id, first name and username.',
      'Other players see your first name and your scores, never your e-mail address.',
      'One cookie keeps you signed in for 30 days. There are no ads and no trackers, and your data is not sold.',
      'To have your data deleted, write to: ',
    ],
  },
  fr: {
    link_title: 'Associez votre compte Google', link_as: 'Compte Telegram', link_warn: 'Ce n\'est pas votre compte Telegram ? Alors quelqu\'un d\'autre vous a envoyé ce lien : fermez la page.',
    done_title: 'C\'est fait !', done_text: 'Votre compte Google est associé. Retournez dans Telegram, les jeux sont ouverts.',
    expired_title: 'Ce lien a expiré', expired_text: 'Retournez au jeu dans Telegram et touchez de nouveau le bouton de connexion.',
    taken_title: 'Déjà utilisé', taken_text: 'Ce compte Google appartient à un autre compte Telegram. Choisissez un autre compte Google.',
    other_title: 'Déjà associé', other_text: 'Ce compte Telegram a déjà un autre compte Google. Vous pouvez le changer dans les réglages du jeu.',
    failed_title: 'La connexion a échoué', failed_text: 'Rien n\'a été modifié. Veuillez réessayer.',
    again: 'Réessayer', telegram: 'Retour à Telegram', site: 'Ouvrir les jeux',
    privacy: 'Confidentialité', privacy_lines: [
      'Quand vous vous connectez avec Google, nous gardons votre numéro de compte Google, votre adresse e-mail et votre prénom, pour que vos parties, vos points et votre rang restent les vôtres.',
      'Nous ne voyons jamais votre mot de passe Google et n\'avons aucun accès à vos e-mails, contacts ou fichiers.',
      'Si vous utilisez le bot dans Telegram, nous gardons aussi votre identifiant Telegram, votre prénom et votre nom d\'utilisateur.',
      'Les autres joueurs voient votre prénom et vos scores, jamais votre adresse e-mail.',
      'Un seul cookie vous garde connecté pendant 30 jours. Pas de publicité, pas de traceurs, et vos données ne sont pas vendues.',
      'Pour faire supprimer vos données, écrivez à : ',
    ],
  },
  ru: {
    link_title: 'Подключите аккаунт Google', link_as: 'Аккаунт Telegram', link_warn: 'Это не ваш аккаунт Telegram? Значит, ссылку вам прислал кто-то другой: закройте страницу.',
    done_title: 'Готово!', done_text: 'Аккаунт Google подключён. Вернитесь в Telegram, игры открыты.',
    expired_title: 'Ссылка устарела', expired_text: 'Вернитесь к игре в Telegram и нажмите кнопку входа ещё раз.',
    taken_title: 'Уже используется', taken_text: 'Этот аккаунт Google подключён к другому аккаунту Telegram. Выберите другой аккаунт Google.',
    other_title: 'Уже подключено', other_text: 'К этому аккаунту Telegram уже подключён другой аккаунт Google. Сменить его можно в настройках игры.',
    failed_title: 'Не удалось войти', failed_text: 'Ничего не изменилось. Попробуйте ещё раз.',
    again: 'Ещё раз', telegram: 'Вернуться в Telegram', site: 'Открыть игры',
    privacy: 'Конфиденциальность', privacy_lines: [
      'Когда вы входите через Google, мы храним номер вашего аккаунта Google, адрес почты и имя, чтобы ваши игры, очки и место оставались вашими.',
      'Мы никогда не видим ваш пароль Google и не получаем доступа к почте, контактам и файлам.',
      'Если вы пользуетесь ботом в Telegram, мы храним также ваш Telegram id, имя и имя пользователя.',
      'Другие игроки видят ваше имя и очки, но не адрес почты.',
      'Один файл cookie сохраняет вход на 30 дней. Рекламы и трекеров нет, данные не продаются.',
      'Чтобы удалить свои данные, напишите: ',
    ],
  },
  fa: {
    link_title: 'حساب گوگل خود را وصل کنید', link_as: 'حساب تلگرام', link_warn: 'این حساب تلگرام شما نیست؟ پس کس دیگری این لینک را فرستاده است؛ صفحه را ببندید.',
    done_title: 'انجام شد!', done_text: 'حساب گوگل شما وصل شد. به تلگرام برگردید، بازی‌ها باز است.',
    expired_title: 'این لینک منقضی شده است', expired_text: 'به بازی در تلگرام برگردید و دوباره دکمهٔ ورود را بزنید.',
    taken_title: 'قبلاً استفاده شده', taken_text: 'این حساب گوگل به یک حساب تلگرام دیگر وصل است. حساب گوگل دیگری انتخاب کنید.',
    other_title: 'از قبل وصل است', other_text: 'این حساب تلگرام از قبل حساب گوگل دیگری دارد. می‌توانید آن را از تنظیمات بازی عوض کنید.',
    failed_title: 'ورود انجام نشد', failed_text: 'چیزی تغییر نکرد. لطفاً دوباره امتحان کنید.',
    again: 'تلاش دوباره', telegram: 'بازگشت به تلگرام', site: 'باز کردن بازی‌ها',
    privacy: 'حریم خصوصی', privacy_lines: [
      'وقتی با گوگل وارد می‌شوید، شمارهٔ حساب گوگل، نشانی ایمیل و نام کوچک شما را نگه می‌داریم تا بازی‌ها، امتیازها و رتبه‌تان برای خودتان بماند.',
      'رمز گوگل شما را هرگز نمی‌بینیم و به ایمیل‌ها، مخاطبان و فایل‌هایتان دسترسی نداریم.',
      'اگر از ربات در تلگرام استفاده کنید، شناسهٔ تلگرام، نام کوچک و نام کاربری شما را هم نگه می‌داریم.',
      'بازیکنان دیگر فقط نام کوچک و امتیازهای شما را می‌بینند، نه ایمیل شما را.',
      'یک کوکی ورود شما را ۳۰ روز نگه می‌دارد. تبلیغ و ردیاب نداریم و داده‌های شما فروخته نمی‌شود.',
      'برای حذف داده‌هایتان پیام بدهید به: ',
    ],
  },
};

export const pickPageLang = (lang) => (LANGS.includes(lang) ? lang : 'en');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CSS = `:root{color-scheme:light dark;--bg:#f1f2f7;--card:#fff;--text:#11132a;--hint:#6d7189;--line:#e2e3ee}
@media (prefers-color-scheme:dark){:root{--bg:#0f1020;--card:#181a2e;--text:#f2f3ff;--hint:#9a9ec0;--line:#2b2e49}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--text);font:16px/1.6 Inter,Vazirmatn,system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}
main{width:100%;max-width:440px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:28px 24px;text-align:center}main.text{max-width:640px;text-align:start}
.logo{font-size:44px;line-height:1.2}h1{font-size:22px;margin:8px 0 10px}p{margin:0 0 14px}.hint{color:var(--hint);font-size:14px}
.who{border:1px solid var(--line);border-radius:14px;padding:10px 14px;margin:0 0 16px;font-weight:600;overflow-wrap:anywhere}.who small{display:block;color:var(--hint);font-weight:400}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:50px;margin-top:10px;border:1px solid var(--line);border-radius:14px;background:var(--card);color:var(--text);font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
.btn.main{border:0;background:#7458ff;color:#fff}li{margin-bottom:8px}`;

/* Google's own "G" mark, as its sign-in branding asks for on a custom button. */
const G = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

function page(lang, title, body, { text = false } = {}) {
  return `<!doctype html><html lang="${lang}" dir="${isRtl(lang) ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body><main${text ? ' class="text"' : ''}>${body}</main></body></html>`;
}

/** The page a ticket link opens: whose Telegram account this is about, then Google. */
export function linkPage(lang, { name, ticket }) {
  const s = T[lang];
  return page(lang, s.link_title, `<div class="logo">🎮</div><h1>${s.link_title}</h1><div class="who"><small>${s.link_as}</small>${esc(name)}</div>
<form method="post" action="/auth/telegram"><input type="hidden" name="t" value="${esc(ticket)}"><button class="btn">${G}${tr(lang, 'login_google')}</button></form>
<p class="hint" style="margin-top:16px">${s.link_warn}</p><p class="hint">${tr(lang, 'login_privacy')}</p>`);
}

/** How it ended. kind: done, expired, taken, other, failed; `botUrl` and `again` (a path) make the buttons. */
export function resultPage(lang, kind, { botUrl = '', again = '' } = {}) {
  const s = T[lang];
  const buttons = [
    again && `<a class="btn main" href="${esc(again)}">${s.again}</a>`,
    botUrl && `<a class="btn${again ? '' : ' main'}" href="${esc(botUrl)}">${s.telegram}</a>`,
    kind === 'done' && `<a class="btn" href="/">${s.site}</a>`,
  ].filter(Boolean).join('');
  return page(lang, s[`${kind}_title`], `<div class="logo">${kind === 'done' ? '✅' : '⚠️'}</div><h1>${s[`${kind}_title`]}</h1><p>${s[`${kind}_text`]}</p>${buttons}`);
}

/** `contact`: an e-mail address or a link (CONTACT in .env) where people ask for their data to be deleted. */
export function privacyPage(lang, { contact = '' }) {
  const s = T[lang];
  const href = /^https:\/\//.test(contact) ? contact : `mailto:${contact}`;
  const lines = s.privacy_lines.slice(0, contact ? undefined : -1).map((x, i, all) => `<li>${x}${contact && i === all.length - 1 ? `<a href="${esc(href)}">${esc(contact)}</a>` : ''}</li>`).join('');
  const langs = LANGS.map((l) => (l === lang ? `<b>${tr(l, 'lang_name')}</b>` : `<a href="/privacy?lang=${l}">${tr(l, 'lang_name')}</a>`)).join(' · ');
  return page(lang, s.privacy, `<h1>${tr(lang, 'app_name')}: ${s.privacy}</h1><ul>${lines}</ul><p class="hint">${langs} · <a href="/">${s.site}</a></p>`, { text: true });
}
