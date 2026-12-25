# ربات‌های Wanger

این مخزن چند ربات تلگرام مستقل را نگه می‌دارد: **هر ربات در پوشه‌ی خودش**. هر پوشه README، تنظیمات،
وابستگی‌ها، تست‌ها و روش استقرار خودش را دارد و از ریشه‌ی مخزن چیزی مستقر نمی‌شود.

| پوشه | ربات | اجرا روی |
|---|---|---|
| [`todo_bot/`](todo_bot/) | تودو لیست فارسی با عضویت اجباری | Telegram Serverless |
| [`aegis/`](aegis/) | Aegis، مدیریت و امنیت گروه و کانال | Telegram Serverless + ضربان در GitHub Actions |
| [`game_bot/`](game_bot/) | شب بازی، بازی‌های گروهی با مینی‌اپ | Telegram Serverless |
| [`memebot/`](memebot/) | میم با جستجوی اینلاین | Telegram Serverless |
| [`mother_bot/`](mother_bot/) | ربات مادر و Wanger Hub، همه‌ی ربات‌ها در یک‌جا | Telegram Serverless (`bot/`) + سرویس پایتون (`hub/`) |
| [`relay_bot/`](relay_bot/) | پیام‌رسان «تماس با مدیر» | Telegram Serverless |
| [`wanger-media/`](wanger-media/) | Wanger Media، دریافت رسانه از لینک | Telegram Serverless (+ سرویس جانبی اختیاری) |
| [`wanger-music/`](wanger-music/) | Wanger Music، جستجو و انتشار موزیک | Telegram Serverless + تیک در GitHub Actions |
| [`wanger-stickers/`](wanger-stickers/) | Wanger Stickers، استودیوی استیکر و گیف با مینی‌اپ و اپ اندروید (@Wanger_Motionbot) | Telegram Serverless |
| [`whisper_bot/`](whisper_bot/) | نجوا و پیام ناشناس | Telegram Serverless |
| [`x_downloader_bot/`](x_downloader_bot/) | دانلود رسانه از X (توییتر) | Telegram Serverless |
| [`traveler_bot/`](traveler_bot/) | Wanger Traveler | Telegram Serverless (هسته‌ی Wanger) |
| [`life_bot/`](life_bot/) | Wanger Life، موجودهایی که بدنشان یک پیام تلگرام است، با مینی‌اپ درخت زنده | Telegram Serverless (هسته‌ی Wanger) |
| [`realms_bot/`](realms_bot/) | Wanger Realms | Telegram Serverless (هسته‌ی Wanger) |

## کار با هر ربات

- اول وارد پوشه‌ی همان ربات شوید و README و AGENTS.md یا CLAUDE.md خودش را بخوانید.
- دستورهای `npm` و `npx tgcloud` را فقط داخل پوشه‌ی ربات اجرا کنید، نه در ریشه. CLI تلگرام نزدیک‌ترین پوشه‌ی
  دارای `.tgcloud/` را پروژه حساب می‌کند؛ پس هر ربات Serverless پوشه‌ی `.tgcloud/` خودش را دارد و در ریشه نباید
  `.tgcloud/` باشد.

## برنچ‌ها و استقرار (همه‌ی ربات‌ها)

چیزی که روی ربات زنده اجرا می‌شود باید همیشه در `main` باشد و هیچ‌وقت کدی deploy نمی‌شود که از `main` عقب‌تر است:

- هر کار تازه از آخرین `main` شروع می‌شود؛ برنچ یا جلسه‌ی قدیمی اول `main` را در خودش Merge می‌کند.
- `scripts/deploy-guard.mjs` جلوی deploy کدی را می‌گیرد که آخرین `main` را ندارد، commit نشده یا روی GitHub نیست؛
  `npm run deploy` و `push` هر ربات اول آن را اجرا می‌کنند. بهترین راه: workflow همان ربات از `main`.
- اگر از یک برنچ deploy شد، PR آن بلافاصله به `main` می‌رود. جزئیات: بخش «Branches and deploys» در `AGENTS.md`.
- هر روز workflow فقط‌خواندنیِ **Live bots vs main** (`live-drift.yml`) کد زنده‌ی هر ربات را با `main` مقایسه می‌کند؛
  اگر قرمز شد یعنی رباتی کدی اجرا می‌کند که در `main` نیست و باید اول به `main` آورده شود.

## ربات‌های جدید: هسته‌ی مشترک

از این به بعد هر ربات تازه روی **هسته‌ی مشترک Wanger** (`core/`) ساخته می‌شود؛ ربات‌های قبلی همان‌طور که هستند می‌مانند:

- ربات جدید فقط با این دستور شروع می‌شود (نه با کپی کردن پوشه‌ی یک ربات دیگر):
  `node scripts/new-bot.mjs quiz_bot --title "Wanger Quiz"`. پوشه، `bot.json`، workflow مقایسه و استقرار، ردیف
  جدول‌ها و بررسی روزانه‌ی Live bots vs main را خودش می‌سازد و کارهای باقی‌مانده را چاپ می‌کند.
- کاربران، پنل مدیر (`/admin`: آمار، کانال‌های عضویت اجباری، پیام همگانی)، عضویت اجباری (کانال‌های خود ربات و
  ربات مادر)، اتصال به ربات مادر و ابزار تست از هسته می‌آیند؛ کد خود ربات در `tgcloud/lib/bot.js` است.
- **هر ربات روی سه توکن اجرا می‌شود**: سه ربات با یک کد (بخش `instances` در `bot.json`)، تا اگر یکی قطع شد کاربران در
  دیگری ادامه دهند. هر سه از workflow همان ربات یکی‌یکی مستقر می‌شوند و کاربران آن‌ها را با «🛟 ربات‌های پشتیبان» می‌بینند.
- **همه‌ی متن‌ها به ۱۳ زبان‌اند**: روسی، انگلیسی، فارسی، عربی، چینی، ازبکی، اسپانیایی، اوکراینی، فرانسوی، اندونزیایی،
  آلمانی، پرتغالی و ترکی.
- `tgcloud/lib/core/` و `test/core/` هر ربات کپی ساخته‌شده‌اند و دستی تغییر نمی‌کنند. هسته فقط در `core/` تغییر
  می‌کند و `node scripts/core-sync.mjs` آن را در همه‌ی ربات‌های جدید کپی می‌کند.
- CI (کار `core`) قانون‌ها (`scripts/check-bots.mjs`)، به‌روز بودن کپی‌ها و تست همه‌ی ربات‌های جدید را بررسی می‌کند.
  جزئیات: بخش «New bots» در `AGENTS.md` و `core/README.md`.

## فایل‌های مشترک ریشه

- `.github/workflows/`: ‏`ci.yml` (تست نگهبان استقرار، بررسی‌های هسته و تست ربات‌های جدید، `todo_bot`، `x_downloader_bot`، `memebot`، `wanger-media`، `whisper_bot`، `game_bot`، `wanger-stickers`، `relay_bot`، `wanger-music` و `mother_bot/bot`)، `news.yml` (Wanger News)،
  `aegis-heartbeat.yml` (Aegis)، `wanger-music-tick.yml` (Wanger Music)، `mother-tick.yml` (ربات مادر؛ فعلاً فقط اجرای
  دستی)، `deploy-mother-diag-summary.yml` و `read-mother-diag-summary.yml` (عیب‌یابی ربات مادر؛ فقط اجرای
  دستی)، `todo-bot.yml`، `x-bot.yml`، `meme-bot.yml`، `media-bot.yml`، `whisper-bot.yml`، `game-bot.yml` و `music-bot.yml` (مقایسه یا استقرار ربات تودو، ربات دانلود X، ربات میم، ربات مدیا، ربات نجوا، ربات بازی و ربات موزیک؛ فقط اجرای دستی) و `wanger-hub.yml` (CI ‏Wanger Hub).
- `.gitignore`: قوانین مشترک برای همه‌ی پوشه‌ها؛ هر ربات `.gitignore` خودش را هم دارد.
- `AGENTS.md`: راهنمای کوتاه کل مخزن برای ابزارهای هوش مصنوعی؛ `CLAUDE.md` آن را برای Claude Code بار می‌کند.
- `scripts/deploy-guard.mjs`: نگهبان استقرار (تست: `node --test scripts/deploy-guard.test.mjs`).
- `scripts/live-drift.mjs`: مقایسه‌ی روزانه‌ی کد زنده‌ی ربات‌ها با `main` (تست: `node --test scripts/live-drift.test.mjs`).
- `core/`: هسته‌ی مشترک ربات‌های جدید؛ `scripts/new-bot.mjs` (ساخت ربات)، `scripts/core-sync.mjs` (کپی هسته) و
  `scripts/check-bots.mjs` (بررسی قانون‌ها) (تست: `node --test scripts/core-tools.test.mjs`).
