// The core's texts in Persian and English. A bot adds its own texts with createBot({ texts }) and may
// override any core text by using the same key. Texts may hold HTML (parse_mode HTML) and {placeholders}
// (see fill() in text.js); the values put into them are escaped by whoever calls t().
import * as config from '../config.js';
import { fill } from './text.js';

export const LANGS = ['fa', 'en'];

/** The language for users who haven't picked one: config.DEFAULT_LANG ('fa', 'en' or 'auto'). */
const DEFAULT = LANGS.includes(config.DEFAULT_LANG) ? config.DEFAULT_LANG : 'fa';
const AUTO = config.DEFAULT_LANG === 'auto';

const TEXTS = {
  fa: {
    error: '⚠️ مشکلی پیش آمد. لطفاً کمی بعد دوباره امتحان کنید.',
    error_details: '🛠 <b>جزئیات فنی (فقط برای مدیر):</b>',
    unknown_command: '🤔 این دستور را نمی‌شناسم. برای شروع /start را بزنید.',
    unknown_input: '🤔 این را متوجه نشدم. از دکمه‌های منو استفاده کنید.',
    expired: '⌛️ این دکمه دیگر کار نمی‌کند. دوباره /start را بزنید.',
    not_owner: '⛔️ این بخش فقط برای مدیر ربات است.',
    cancelled: '❌ لغو شد.',
    btn_menu: '🏠 منوی اصلی',
    btn_back: '🔙 بازگشت',
    btn_cancel: '❌ انصراف',
    btn_lang: '🌐 English',
    lang_set: '✅ زبان ربات فارسی شد.',

    join_title: '🔒 <b>برای استفاده از ربات، اول عضو این کانال‌ها شوید:</b>',
    join_after: 'بعد از عضویت، «✅ عضو شدم» را بزنید.',
    btn_joined: '✅ عضو شدم',
    join_still: '⚠️ هنوز عضو همه‌ی کانال‌ها نشده‌اید.',
    join_ok: '✅ عضویت تأیید شد.',
    join_warn: '⚠️ <b>هشدار عضویت اجباری</b>\n\nبررسی عضویت در این کانال‌ها خطا داد و فعلاً برای کاربران نادیده گرفته می‌شوند:\n{lines}\n\n'
      + 'احتمالاً ربات در کانال ادمین نیست، کانال حذف شده یا یوزرنیمش عوض شده است. از /admin ← «📢 کانال‌ها» بررسی کنید.',
    join_warn_central: '(کانال ربات مادر)',

    adm_title: '🛠 <b>پنل مدیریت</b>',
    adm_stats: '👥 کاربران: {users}\n🟢 فعال در ۲۴ ساعت گذشته: {active}\n⛔️ ربات را بلاک کرده‌اند: {blocked}\n'
      + '📢 کانال‌های عضویت اجباری: {channels} (عضویت اجباری {join})\n🤖 ربات مادر: {mother}\n🧩 هسته‌ی Wanger: نسخه‌ی {core}',
    on: 'روشن',
    off: 'خاموش',
    mother_ok: 'وصل است ({key})',
    mother_wait: 'منتظر تنظیمات ربات مادر ({key})',
    mother_off: 'وصل نیست',
    btn_channels: '📢 کانال‌ها',
    btn_broadcast: '📣 پیام همگانی',
    btn_refresh: '🔄 به‌روزرسانی',
    btn_panel: '🔙 پنل',

    ch_title: '📢 <b>کانال‌های عضویت اجباری</b>',
    ch_state: 'عضویت اجباری در کانال‌های این ربات: <b>{state}</b> · حداکثر {max} کانال؛ ربات باید در هر کانال ادمین باشد.',
    ch_none: 'هنوز کانالی اضافه نکرده‌اید.',
    ch_central: '<b>کانال‌های ربات مادر</b> (همیشه اجباری‌اند و از پنل ربات مادر تغییر می‌کنند):',
    btn_ch_add: '➕ افزودن کانال',
    btn_join_off: '⏸ خاموش کردن عضویت اجباری',
    btn_join_on: '▶️ روشن کردن عضویت اجباری',
    ch_add_prompt: '➕ یوزرنیم یا لینک عمومی کانال را بفرستید، مثل <code>@mychannel</code> یا <code>https://t.me/mychannel</code>\n\n'
      + 'اول ربات را در آن کانال ادمین کنید.',
    ch_add_private: '⚠️ لینک دعوت خصوصی قابل بررسی نیست. یوزرنیم عمومی کانال را بفرستید، مثل <code>@mychannel</code>',
    ch_add_invalid: '⚠️ یوزرنیم یا لینک معتبر نیست. نمونه: <code>@mychannel</code> یا <code>https://t.me/mychannel</code>',
    ch_add_not_found: '⚠️ کانالی با یوزرنیم @{u} پیدا نشد. یوزرنیم را بررسی کنید و دوباره بفرستید:',
    ch_add_not_channel: '⚠️ @{u} کانال یا سوپرگروه نیست. یوزرنیم یک کانال را بفرستید:',
    ch_add_not_admin: '⚠️ ربات در «{title}» ادمین نیست، پس نمی‌تواند عضویت کاربران را بررسی کند.\nاول ربات را ادمین کنید، بعد دوباره یوزرنیم را بفرستید:',
    ch_add_exists: 'ℹ️ کانال @{u} از قبل در لیست هست.',
    ch_add_limit: '⚠️ حداکثر {max} کانال می‌شود اضافه کرد. اول یکی را حذف کنید.',
    ch_added: '✅ کانال «{title}» اضافه شد.',
    ch_remove_ask: 'کانال «{title}» (@{u}) از عضویت اجباری حذف شود؟',
    btn_ch_remove_yes: '🗑 بله، حذف شود',
    ch_removed: '🗑 کانال حذف شد.',
    ch_gone: '⚠️ این کانال در لیست نیست.',
    join_turned_on: '▶️ عضویت اجباری روشن شد.',
    join_turned_off: '⏸ عضویت اجباری خاموش شد.',

    bc_title: '📣 <b>پیام همگانی</b>',
    bc_status: 'وضعیت: {status}\n✅ ارسال‌شده: {sent}\n❌ ناموفق: {failed}\n👥 کل کاربران: {total}\nپیشرفت: {bar} {pct}٪',
    bc_failed_note: '<i>ناموفق یعنی کاربر ربات را بلاک کرده یا حسابش حذف شده است.</i>',
    bc_draft: '📝 پیش‌نویس',
    bc_running: '⏳ در حال ارسال',
    bc_done: '✅ تمام شد',
    bc_stopped: '⛔️ متوقف شد',
    btn_bc_next: '▶️ ارسال دسته‌ی بعدی ({n} نفر)',
    btn_bc_stop: '⛔️ توقف ارسال',
    btn_bc_start: '✅ بله، شروع کن',
    btn_bc_new: '📣 پیام همگانی جدید',
    bc_prompt: 'پیامی را که باید برای همه‌ی کاربران فرستاده شود همین‌جا بفرستید: متن، عکس، ویدیو، فایل، صدا یا یک پیام فورواردی.\n\n'
      + '• آلبوم (چند عکس با هم) پشتیبانی نمی‌شود.\n• متن نباید با / شروع شود.',
    bc_album: '⚠️ آلبوم پشتیبانی نمی‌شود. یک پیام تکی بفرستید:',
    bc_running_now: 'ℹ️ یک پیام همگانی در حال ارسال است. ادامه‌اش بدهید یا متوقفش کنید، بعد پیام جدید بفرستید.',
    bc_no_users: 'ℹ️ هنوز کاربری غیر از مدیران ندارید که پیام برایش فرستاده شود.',
    bc_confirm: '📣 پیام بالا برای {total} کاربر فرستاده شود؟\n\nارسال دسته‌ای است: با هر بار زدن «▶️ ارسال دسته‌ی بعدی»، برای {n} کاربر بعدی فرستاده می‌شود.',
    bc_busy: '⏳ دسته‌ی قبلی هنوز در حال ارسال است؛ چند ثانیه بعد دوباره بزنید.',
    bc_rate: '⏳ تلگرام سرعت ارسال را محدود کرد. {n} ثانیه صبر کنید و دوباره بزنید.',
    bc_partial: '⚠️ این دسته نیمه‌کاره ماند؛ دوباره بزنید تا از همان‌جا ادامه دهد.',
    bc_batch_done: '✅ این دسته: {n} کاربر',
    bc_all_done: '✅ ارسال پیام همگانی تمام شد',
    bc_cancelled: '❌ پیام همگانی لغو شد.',
    bc_stopped_now: '⛔️ ارسال متوقف شد',
    bc_gone: '⚠️ این پیام همگانی پیدا نشد.',
    bc_not_running: 'این پیام همگانی دیگر در حال ارسال نیست.',
  },
  en: {
    error: '⚠️ Something went wrong. Please try again in a moment.',
    error_details: '🛠 <b>Technical details (owner only):</b>',
    unknown_command: "🤔 I don't know that command. Send /start to begin.",
    unknown_input: "🤔 I didn't get that. Please use the menu buttons.",
    expired: '⌛️ This button no longer works. Send /start again.',
    not_owner: '⛔️ This part is for the bot owner only.',
    cancelled: '❌ Cancelled.',
    btn_menu: '🏠 Main menu',
    btn_back: '🔙 Back',
    btn_cancel: '❌ Cancel',
    btn_lang: '🌐 فارسی',
    lang_set: '✅ The bot now speaks English.',

    join_title: '🔒 <b>To use this bot, join these channels first:</b>',
    join_after: 'Then tap “✅ I joined”.',
    btn_joined: '✅ I joined',
    join_still: "⚠️ You haven't joined all the channels yet.",
    join_ok: '✅ Membership confirmed.',
    join_warn: "⚠️ <b>Forced-join warning</b>\n\nThe membership check failed for these channels, so users aren't asked to join them for now:\n{lines}\n\n"
      + "The bot is probably not an admin there, or the channel was deleted or renamed. Check /admin → “📢 Channels”.",
    join_warn_central: "(the mother bot's channel)",

    adm_title: '🛠 <b>Owner panel</b>',
    adm_stats: '👥 Users: {users}\n🟢 Active in the last 24 hours: {active}\n⛔️ Blocked the bot: {blocked}\n'
      + '📢 Forced-join channels: {channels} (forced join {join})\n🤖 Mother bot: {mother}\n🧩 Wanger core: version {core}',
    on: 'on',
    off: 'off',
    mother_ok: 'connected ({key})',
    mother_wait: "waiting for the mother bot's settings ({key})",
    mother_off: 'not connected',
    btn_channels: '📢 Channels',
    btn_broadcast: '📣 Broadcast',
    btn_refresh: '🔄 Refresh',
    btn_panel: '🔙 Panel',

    ch_title: '📢 <b>Forced-join channels</b>',
    ch_state: "Forced join for this bot's channels: <b>{state}</b> · up to {max} channels; the bot must be an admin in each one.",
    ch_none: 'No channels yet.',
    ch_central: "<b>The mother bot's channels</b> (always required; changed in the mother bot's panel):",
    btn_ch_add: '➕ Add a channel',
    btn_join_off: '⏸ Turn forced join off',
    btn_join_on: '▶️ Turn forced join on',
    ch_add_prompt: '➕ Send the channel’s username or public link, like <code>@mychannel</code> or <code>https://t.me/mychannel</code>\n\n'
      + 'Make the bot an admin of that channel first.',
    ch_add_private: "⚠️ A private invite link can't be checked. Send the channel's public username, like <code>@mychannel</code>",
    ch_add_invalid: "⚠️ That isn't a valid username or link. Example: <code>@mychannel</code> or <code>https://t.me/mychannel</code>",
    ch_add_not_found: '⚠️ No channel @{u} was found. Check the username and send it again:',
    ch_add_not_channel: "⚠️ @{u} isn't a channel or supergroup. Send a channel's username:",
    ch_add_not_admin: "⚠️ The bot isn't an admin in “{title}”, so it can't check who joined.\nMake the bot an admin, then send the username again:",
    ch_add_exists: 'ℹ️ @{u} is already in the list.',
    ch_add_limit: '⚠️ You can add up to {max} channels. Remove one first.',
    ch_added: '✅ “{title}” was added.',
    ch_remove_ask: 'Remove “{title}” (@{u}) from forced join?',
    btn_ch_remove_yes: '🗑 Yes, remove it',
    ch_removed: '🗑 The channel was removed.',
    ch_gone: "⚠️ That channel isn't in the list.",
    join_turned_on: '▶️ Forced join is on.',
    join_turned_off: '⏸ Forced join is off.',

    bc_title: '📣 <b>Broadcast</b>',
    bc_status: 'Status: {status}\n✅ Sent: {sent}\n❌ Failed: {failed}\n👥 All users: {total}\nProgress: {bar} {pct}%',
    bc_failed_note: '<i>Failed means the user blocked the bot or deleted their account.</i>',
    bc_draft: '📝 draft',
    bc_running: '⏳ sending',
    bc_done: '✅ finished',
    bc_stopped: '⛔️ stopped',
    btn_bc_next: '▶️ Send the next batch ({n} users)',
    btn_bc_stop: '⛔️ Stop sending',
    btn_bc_start: '✅ Yes, start',
    btn_bc_new: '📣 New broadcast',
    bc_prompt: 'Send here the message every user should get: text, photo, video, file, audio or a forwarded message.\n\n'
      + "• Albums (several photos at once) aren't supported.\n• Text must not start with /.",
    bc_album: "⚠️ Albums aren't supported. Send a single message:",
    bc_running_now: 'ℹ️ A broadcast is being sent. Continue or stop it before sending a new one.',
    bc_no_users: 'ℹ️ There are no users yet apart from the owners.',
    bc_confirm: '📣 Send the message above to {total} users?\n\nIt goes out in batches: every press of “▶️ Send the next batch” sends it to the next {n} users.',
    bc_busy: '⏳ The previous batch is still being sent; press again in a few seconds.',
    bc_rate: '⏳ Telegram slowed sending down. Wait {n} seconds and press again.',
    bc_partial: '⚠️ This batch stopped halfway; press again to continue from there.',
    bc_batch_done: '✅ This batch: {n} users',
    bc_all_done: '✅ The broadcast is finished',
    bc_cancelled: '❌ The broadcast was cancelled.',
    bc_stopped_now: '⛔️ Sending stopped',
    bc_gone: '⚠️ That broadcast was not found.',
    bc_not_running: 'This broadcast is no longer being sent.',
  },
};

/** Adds the bot's texts ({ fa: {...}, en: {...} }); a key the core also has replaces the core's text. */
export function addTexts(dict) {
  for (const lang of LANGS) Object.assign(TEXTS[lang], (dict && dict[lang]) || {});
}

/** The text `key` in `lang` (else in the default language, else the key itself), placeholders filled. */
export function t(lang, key, vars) {
  const table = TEXTS[lang] || TEXTS[DEFAULT];
  const s = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : TEXTS[DEFAULT][key];
  return fill(s === undefined ? key : s, vars);
}

/** The user's language: the one they picked, else by Telegram's language_code when DEFAULT_LANG is 'auto'. */
export function pickLang(saved, languageCode) {
  if (LANGS.includes(saved)) return saved;
  if (AUTO) return /^fa\b|^fa-/i.test(String(languageCode || '')) ? 'fa' : 'en';
  return DEFAULT;
}

/** The other language, for the 🌐 button. */
export function otherLang(lang) {
  return lang === 'fa' ? 'en' : 'fa';
}
