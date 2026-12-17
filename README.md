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
| [`wanger-news/`](wanger-news/) | Wanger News، جمع‌آوری و انتشار خبر | پایتون روی GitHub Actions |
| [`wanger-stickers/`](wanger-stickers/) | Wanger Stickers، استودیوی استیکر و گیف با مینی‌اپ و اپ اندروید (@Wanger_Motionbot) | Telegram Serverless |
| [`whisper_bot/`](whisper_bot/) | نجوا و پیام ناشناس | Telegram Serverless |
| [`x_downloader_bot/`](x_downloader_bot/) | دانلود رسانه از X (توییتر) | Telegram Serverless |

## کار با هر ربات

- اول وارد پوشه‌ی همان ربات شوید و README و AGENTS.md یا CLAUDE.md خودش را بخوانید.
- دستورهای `npm` و `npx tgcloud` را فقط داخل پوشه‌ی ربات اجرا کنید، نه در ریشه. CLI تلگرام نزدیک‌ترین پوشه‌ی
  دارای `.tgcloud/` را پروژه حساب می‌کند؛ پس هر ربات Serverless پوشه‌ی `.tgcloud/` خودش را دارد و در ریشه نباید
  `.tgcloud/` باشد.

## فایل‌های مشترک ریشه

- `.github/workflows/`: ‏`ci.yml` (تست `todo_bot`، `x_downloader_bot`، `memebot`، `wanger-media`، `whisper_bot`، `game_bot`، `wanger-stickers`، `relay_bot`، `wanger-music` و `mother_bot/bot`)، `news.yml` (Wanger News)،
  `aegis-heartbeat.yml` (Aegis)، `wanger-music-tick.yml` (Wanger Music)، `mother-tick.yml` (ربات مادر؛ فعلاً فقط اجرای
  دستی)، `deploy-mother-diag-summary.yml` و `read-mother-diag-summary.yml` (عیب‌یابی ربات مادر؛ فقط اجرای
  دستی)، `todo-bot.yml`، `x-bot.yml`، `meme-bot.yml`، `media-bot.yml`، `whisper-bot.yml`، `game-bot.yml` و `music-bot.yml` (مقایسه یا استقرار ربات تودو، ربات دانلود X، ربات میم، ربات مدیا، ربات نجوا، ربات بازی و ربات موزیک؛ فقط اجرای دستی) و `wanger-hub.yml` (CI ‏Wanger Hub).
- `.gitignore`: قوانین مشترک برای همه‌ی پوشه‌ها؛ هر ربات `.gitignore` خودش را هم دارد.
- `AGENTS.md`: راهنمای کوتاه کل مخزن برای ابزارهای هوش مصنوعی.
