# The Wanger core (`core/`)

> **خلاصه:** هسته‌ی مشترک ربات‌های تازه‌ی Wanger. هر ربات جدید با `node scripts/new-bot.mjs` ساخته می‌شود و کاربران،
> پنل مدیر (آمار، کانال‌های عضویت اجباری، پیام همگانی)، عضویت اجباری (کانال‌های خود ربات و ربات مادر)، اتصال به ربات
> مادر، فارسی و انگلیسی و تست‌ها را از همین‌جا می‌گیرد. هسته فقط همین‌جا تغییر می‌کند و بعد با
> `node scripts/core-sync.mjs` در همه‌ی ربات‌ها کپی می‌شود. ربات‌های قدیمی (قبل از هسته) دست نمی‌خورند.

The shared core of every **new** Wanger bot on Telegram Serverless. It is not deployed from here: the
platform can only load modules inside a bot's own `tgcloud/` folder, and a bot has no npm packages at
runtime, so `scripts/core-sync.mjs` copies the core into each bot built on it (a top-level folder with a
`bot.json`). The copies are committed with the bot, which keeps every bot folder self-contained.

| Here | Copied to | What it is |
|---|---|---|
| `runtime/` | `<bot>/tgcloud/lib/core/` | What the platform runs (below) |
| `../mother_bot/bot/client/mother-client.js` | `<bot>/tgcloud/lib/core/mother.js` | The mother bot's client, with the bot's `key` and `hub` from `bot.json` |
| `testkit/` | `<bot>/test/core/` | SDK emulator (node:sqlite), strict mock Bot API, harness for end-to-end tests |
| `template/` | a new bot folder | What `scripts/new-bot.mjs` copies (an example bot: menu, about, feedback, echo) |
| `workflow.yml` | `.github/workflows/<bot>.yml` | The bot's manual `CHECK_ONLY` / `DEPLOY_<KEY>` workflow (from `main` only) |

## What a bot gets (`runtime/`)

| Module | What it does |
|---|---|
| `app.js` | `createBot(spec)`: the handlers, in the order every bot follows: load the user → the mother bot's gate (ban, maintenance, slow mode; owners pass) → the owner panel → forced join (not for owners) → the bot's feature → activity for the mother bot. Errors: a friendly message, the technical reason for owners, a report to the mother bot |
| `admin.js` | `/admin` for the ids in `config.OWNERS`: users, active in 24 h, blocked; forced-join channels (add with every check, remove, on/off); broadcasts in batches (429 resumes where it stopped, blocked users are marked) |
| `join.js` | Forced join: the owner's channels and the mother bot's central channels for this bot, checked in parallel; a broken channel is skipped and the owner warned at most every 3 hours |
| `store.js` | The core's tables (`core_users`, `core_state`, `core_kv`, `core_channels`, `core_broadcasts`), every query keyed or indexed and `LIMIT`ed |
| `tg.js` | Bot API calls recorded in a trace (`npx tgcloud run` prints it); `send` / `show` / `answer`; a 403 marks the user blocked and tells the mother bot |
| `i18n.js` | Persian and English texts; a bot adds its own and may override any core text by key |
| `text.js` | HTML escaping, Persian digits, cleaning input, cutting, `/command` parsing |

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
`t`, `show`, `send`, `answer`, `ask`, `clear`, `btn`, `urlBtn`, `menuBtn`, `langBtn`, `esc`, `num`,
`short`, `normalize`, `call` (any Bot API method, traced) and `kv` (bot-wide settings). The handler files
are one line each (`export default (m) => bot.message(m)`). `callback_data` and state names starting with
`~` belong to the core (`~m` main menu, `~j` "I joined", `~l:<lang>`, `~a…`/`~c…`/`~b…` the owner panel).

## Changing the core

1. Change `core/` (or the mother bot's client) on a branch from the latest `origin/main`.
2. `node scripts/core-sync.mjs` writes the copies into every core bot; commit them in the same pull request.
3. Run every core bot's tests (`npm test` in each; CI does it) and `node scripts/check-bots.mjs`.
4. A change in behaviour bumps `CORE_VERSION` in `runtime/admin.js` (shown in each bot's `/admin`).
5. Each bot then goes live through its own workflow (`CHECK_ONLY`, then `DEPLOY_<KEY>`), from `main`.

A new table or column the core needs is added to `template/tgcloud/schema.js` **and** to every core bot's
`schema.js` in the same pull request (`check-bots.mjs` checks the core's tables are declared).

## Tests

- `node --test scripts/core-tools.test.mjs` (CI job `core`): scaffolds a bot from the template in a
  throwaway copy of the repository, runs its tests, and checks the sync, the rules and the scaffold's refusals.
- Each core bot's `npm test`: its unit tests and `test/e2e.mjs`, whose scenarios cover the core as the bot
  uses it (forced join, the owner panel, broadcasts, the mother bot's gate and reports, errors, blocking).
