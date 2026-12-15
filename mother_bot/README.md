# ربات مادر Wanger (Mother Bot + Wanger Hub)

همه‌ی بخش‌های «ربات مادر» در این پوشه جمع شده‌اند. این دو بخش هنوز **دو طراحی جدا** هستند و فقط جایشان یکی شده؛
یکی کردن طراحی‌ها تصمیم بعدی مالک است.

| پوشه | چیست | وضعیت |
|---|---|---|
| [`bot/`](bot/) | ربات مادر روی سرورلس تلگرام (JavaScript، tgcloud). با ربات‌های دیگر از راه یک **کانال خصوصی تلگرام** («کانال هاب») حرف می‌زند؛ فایل اتصال ربات‌ها: `bot/client/mother-client.js` | روی سرورلس تلگرام مستقر است |
| [`hub/`](hub/) | Wanger Hub، سرویس مرکزی (FastAPI، PostgreSQL، Redis) با **Service API روی HTTPS** | فاز ۰ و ۱ ساخته شده؛ طبق مستنداتش مقصد استقرار Render است |
| [`docs/WANGER_ECOSYSTEM.md`](docs/WANGER_ECOSYSTEM.md) | سند طراحی کل اکوسیستم (نسخه‌ی ۱، ۱۷ آبان): قواعد مشترک ربات‌ها و قرارداد Hub و ربات مادر | مرجع |

Aegis و Wanger News گزارش‌هایشان را با HTTPS به آدرسی می‌فرستند که مالک در خودشان تنظیم می‌کند؛ این گزارش‌ها هنوز به
`hub/` وصل نشده‌اند.

## کار با هر بخش

- **ربات مادر:** همه‌ی دستورها داخل `mother_bot/bot/` (راهنما: [bot/README.md](bot/README.md)). پوشه‌ی وضعیت CLI
  یعنی `.tgcloud/` باید در `mother_bot/bot/` باشد. اگر از قبل از این جابه‌جایی پوشه‌ی `mother_bot/.tgcloud/` مانده،
  آن را به `mother_bot/bot/` منتقل کنید؛ وگرنه `push` روی `mother_bot/` اجرا می‌شود که پوشه‌ی `tgcloud/` ندارد و
  ماژول‌های مستقرشده را در ابر حذف می‌کند.
- **Hub:** همه‌ی دستورها داخل `mother_bot/hub/` (راهنما: [hub/README.md](hub/README.md)). اسم پروژه‌ی docker compose
  همان `wanger-hub` مانده تا داده‌ی محلی PostgreSQL از دست نرود. اگر روی Render مستقر شود، Root Directory باید
  `mother_bot/hub` باشد.

## Workflowها

| فایل | کار |
|---|---|
| `.github/workflows/ci.yml` (جاب `mother_bot`) | تست‌های ربات مادر در هر push |
| `.github/workflows/mother-tick.yml` | ساعت بیرونی ربات مادر؛ **فعلاً فقط اجرای دستی**، زمان‌بند ۳۰ دقیقه‌ای خاموش است |
| `.github/workflows/wanger-hub.yml` | CI خود Hub (lint، type، migration، تست با PostgreSQL 16 و Redis 7) وقتی `mother_bot/hub/` تغییر کند |
| `.github/workflows/deploy-mother-diag-summary.yml` | فقط دستی: استقرار همان یک فایل `endpoints/diagSummary.js` (باید `DEPLOY_DIAG_SUMMARY` را انتخاب کرد) |
| `.github/workflows/read-mother-diag-summary.yml` | فقط دستی و فقط‌خواندنی: خلاصه‌ی عیب‌یابی ربات زنده (فقط عدد و true/false) و وضعیت هاب هر ربات (کلید، چند دقیقه پیش گزارش داده، نسخه‌ها و تعدادها) را در صفحه‌ی همان اجرا نشان می‌دهد |
