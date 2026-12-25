# The Wanger core (`core/`)

> **خلاصه:** هسته‌ی مشترک ربات‌های تازه‌ی Wanger. هر ربات جدید با `node scripts/new-bot.mjs` ساخته می‌شود و کاربران،
> پنل مدیر (آمار، کانال‌های عضویت اجباری، پیام همگانی)، عضویت اجباری (کانال‌های خود ربات و ربات مادر)، اتصال به ربات
> مادر، ۱۳ زبان، اجرا روی سه توکن (سه نسخه که اگر یکی قطع شد دیگری جایش کار کند) و تست‌ها را از همین‌جا می‌گیرد.
> هسته فقط همین‌جا تغییر می‌کند و بعد با `node scripts/core-sync.mjs` در همه‌ی ربات‌ها کپی می‌شود. ربات‌های قدیمی
> (قبل از هسته) دست نمی‌خورند.

The shared core of every **new** Wanger bot on Telegram Serverless. It is not deployed from here: the
platform can only load modules inside a bot's own `tgcloud/` folder, and a bot has no npm packages at
runtime, so `scripts/core-sync.mjs` copies the core into each bot built on it (a top-level folder with a
`bot.json`). The copies are committed with the bot, which keeps every bot folder self-contained.

| Here | Copied to | What it is |
|---|---|---|
| `runtime/` | `<bot>/tgcloud/lib/core/` | What the platform runs (below) |
| `../mother_bot/bot/client/mother-client.js` | `<bot>/tgcloud/lib/core/mother.js` | The mother bot's client, with the bot's `key` and `hub` from `bot.json` |
| the bot's `bot.json` (`instances`) | `<bot>/tgcloud/lib/core/instances.js` | The usernames of the bot's three copies |
| `testkit/` | `<bot>/test/core/` | SDK emulator (node:sqlite, `cache`, `kv`, `tasks`), strict mock Bot API, harness for end-to-end tests |
| `template/` | a new bot folder | What `scripts/new-bot.mjs` copies (an example bot: menu, about, feedback, echo) |
| `workflow.yml` | `.github/workflows/<bot>.yml` | The bot's manual `CHECK_ONLY` / `DEPLOY_<KEY>` workflow (from `main` only) |

## What a bot gets (`runtime/`)

| Module | What it does |
|---|---|
| `app.js` | `createBot(spec)`: the handlers, in the order every bot follows: load the user → the mother bot's gate (ban, maintenance, slow mode; owners pass) → the owner panel → forced join (not for owners) → the bot's feature → activity for the mother bot. Errors: a friendly message, the technical reason for owners, a report to the mother bot. Also `/lang`, `/backup`, `/cancel`. Optional parts of the spec: `open` (commands and callbacks before forced join), `panel` (extra rows in `/admin`), `after` (work after each update); `c.forgetUser()` for `/delete_me` |
| `peers.js` | The bot's three copies: each finds itself (getMe), shows users the others («🛟 Backup bots»), and shares the owner's forced-join settings with them through the hub (`#wc1` posts, newest version wins; one post per copy is kept) |
| `admin.js` | `/admin` for the ids in `config.OWNERS`: users, active in 24 h, blocked; forced-join channels (add with every check, remove, on/off); broadcasts in batches (429 resumes where it stopped, blocked users are marked) |
| `join.js` | Forced join: the owner's channels and the mother bot's central channels for this bot, checked in parallel; a broken channel is skipped and the owner warned at most every 3 hours |
| `store.js` | The core's tables (`core_users`, `core_state`, `core_kv`, `core_channels`, `core_broadcasts`), every query keyed or indexed and `LIMIT`ed |
| `tg.js` | Bot API calls recorded in a trace (`npx tgcloud run` prints it); `send` / `show` / `answer`; a 403 marks the user blocked and tells the mother bot |
| `i18n.js` + `lang/*.js` | 13 languages (ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr), one module each; the user's Telegram language picked automatically, the 🌐 picker, right-to-left lines for fa and ar; a bot adds its own texts and may override any core text by key |
| `text.js` | HTML escaping, numbers the reader's way (Persian digits, grouped thousands), cleaning input, cutting, `/command` parsing |

A bot describes only its features, in its `tgcloud/lib/bot.js` (see the template):

```js
import { createBot } from './core/app.js';

export const bot = createBot({
  texts: { fa: { menu: 'سلام {name}!' }, en: { menu: 'Hi {name}!' } },
  start: (c, arg) => c.show('menu', c.t('menu', { name: c.esc(c.firstName) }), [[c.btn('📋', 'list')], [c.langBtn()]]),
  commands: { help: (c) => c.send('help', c.t('help')) },
  callbacks: { list: (c, args) => c.show('list', '…', [[c.menuBtn()]]) },       // callback_data "list" or "list:2"
  states: { title: (c, message, data) => c.send('saved', '…') },                // after c.ask('title', data)
  text: (c, text) => c.send('echo', c.esc(text)),
});
```

`c` is the update's context: `userId`, `chatId`, `firstName`, `lang`, `isOwner`, `isNew`, `user`, and
`t`, `show`, `send`, `answer`, `ask`, `clear`, `btn`, `urlBtn`, `menuBtn`, `langBtn`, `backupBtn`, `esc`,
`num`, `dir`, `short`, `normalize`, `call` (any Bot API method, traced) and `kv` (bot-wide settings). The
handler files are one line each (`export default (m) => bot.message(m)`). `callback_data` and state names
starting with `~` belong to the core (`~m` main menu, `~j` "I joined", `~L` / `~l:<lang>` languages, `~bk`
backup bots, `~a…`/`~c…`/`~b…` the owner panel).

## Three copies, 13 languages

- **Three copies (three tokens).** A bot's `bot.json` lists three `instances`, each a Telegram bot with its own
  token: `{ "secret": "<KEY>_TGCLOUD_TOKEN", "username": "…bot" }` (copies 2 and 3: `<KEY>_2_…`, `<KEY>_3_…`).
  The same code runs on all three; the bot's workflow deploys them one at a time (a failed copy stops the
  rest, so they keep their code), and the drift check watches each. They share one key in the mother bot,
  so its settings (central channels, bans, maintenance) reach all three and its statistics count them as one
  bot; every copy must be an admin of the hub and of the forced-join channels. Each copy has its own database
  (users, data, broadcasts); only the owner's forced-join settings are shared, through the hub.
- **13 languages.** Every core text is in `runtime/lang/<code>.js`; a new key goes into all 13 (each bot's
  unit test compares keys, placeholders and tags with English). With `DEFAULT_LANG = 'auto'` a user gets their
  Telegram language when it is one of the 13, else `FALLBACK_LANG`; the choice from 🌐 is kept.

## Changing the core

1. Change `core/` (or the mother bot's client) on a branch from the latest `origin/main`.
2. `node scripts/core-sync.mjs` writes the copies into every core bot; commit them in the same pull request.
3. Run every core bot's tests (`npm test` in each; CI does it) and `node scripts/check-bots.mjs`.
4. A change in behaviour bumps `CORE_VERSION` in `runtime/admin.js` (shown in each bot's `/admin`). A new text
   goes into all 13 files in `runtime/lang/`.
5. Each bot then goes live through its own workflow (`CHECK_ONLY`, then `DEPLOY_<KEY>`), from `main`.

A new table or column the core needs is added to `template/tgcloud/schema.js` **and** to every core bot's
`schema.js` in the same pull request (`check-bots.mjs` checks the core's tables are declared).

## Tests

- `node --test scripts/core-tools.test.mjs` (CI job `core`): scaffolds a bot from the template in a
  throwaway copy of the repository, runs its tests, and checks the sync, the rules and the scaffold's refusals.
- Each core bot's `npm test`: its unit tests and `test/e2e.mjs`, whose scenarios cover the core as the bot
  uses it (forced join, the owner panel, broadcasts, the mother bot's gate and reports, errors, blocking).
