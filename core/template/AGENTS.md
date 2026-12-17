# AGENTS.md — __TITLE__ (`__FOLDER__/`)

Orientation for AI coding assistants (and humans) working on this bot. It is one folder of a repository
that holds several independent bots: also read the repository's root `AGENTS.md` (branches, deploys and the
rules for new bots) and `core/README.md` (the shared core). Full platform SDK reference:
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this is

A Telegram bot on **Telegram Serverless** (tgcloud), built on the **Wanger core**. The platform runs the
JavaScript modules in `tgcloud/` in a bare V8 isolate; the `tgcloud` CLI syncs this folder with the bot's
cloud environment. Run every command (`npm …`, `npx tgcloud …`) from `__FOLDER__/`, never from the root.

| Path | What it is |
|---|---|
| `bot.json` | The bot's identity for the repository's tools: `key` (its key in the mother bot's catalog), `title`, `secret` (the GitHub secret with its CLI token), `hub` (the mother bot's hub channel, `0` = not connected) |
| `tgcloud/schema.js` | Tables: the core's (`core_*`, `mother_hub`; don't change them) and this bot's own, below them |
| `tgcloud/lib/config.js` | Owners (numeric ids), default language, limits. The core reads every name in it |
| `tgcloud/lib/bot.js` | **This bot's features**: one `createBot({ … })` call (see the comment at its top) |
| `tgcloud/lib/core/` | **Generated** copy of the repository's `core/runtime/` (+ `mother.js` from the mother bot's client). Never edit it |
| `tgcloud/handlers/` | One-line handlers that hand each update to the core (`bot.message(…)`, …) |
| `test/e2e.mjs`, `test/unit.test.mjs` | Tests: the real handlers against an emulated SDK and a strict mock Bot API |
| `test/core/` | **Generated** copy of `core/testkit/` (SDK emulator, mock Bot API, harness). Never edit it |

## Rules

- **The core is changed only in `core/`** at the repository root, then copied with
  `node ../scripts/core-sync.mjs` (from the root: `node scripts/core-sync.mjs`). CI fails when a copy differs.
  Need something the core lacks? Add it to the core (for every bot) or build it in `lib/` of this bot.
- **Don't rebuild what the core does**: users, the owner panel (`/admin`: stats, forced-join channels,
  broadcasts), forced join (the owner's channels and the mother bot's), the mother-bot gate and reports,
  Bot API calls with traces, Persian and English texts.
- `callback_data` and pending-input names starting with `~` belong to the core; `createBot` refuses them.
- **Owners by numeric id only** (`config.OWNERS`); every user-data query filters by `user_id`, is served by
  an index and is `LIMIT`ed; ids that come back in `callback_data` are checked against the user again.
- Texts are HTML (`parse_mode: HTML`): escape whatever a user wrote with `c.esc()`. Every text exists in
  `fa` and `en` (`texts` in `lib/bot.js`).
- **No scheduler** exists on the platform: nothing may depend on the bot waking up by itself.
- Keep the module count low (`scripts/check-bots.mjs` allows at most 90 modules in `tgcloud/`).

## Platform rules that bite

- Import project modules by relative path **with** `.js` (`import { x } from '../lib/x.js'`); import the SDK
  by name (`import { db, api } from 'sdk'`, `import { sql } from 'sdk/db'`). Nothing outside `tgcloud/` is
  reachable at runtime: no npm packages, no filesystem, no `fetch`/`URL`/timers as globals (use `sdk`).
- `tgcloud/handlers/` and `tgcloud/endpoints/` are one level only. A handler's `export default` gets the
  update's payload (`update.message`, …); an endpoint's gets `(input, ctx)` with `ctx.initData` verified.
- Every DB call is async (`await`). No foreign keys. A column or table is dropped only with
  `.deprecated('reason')`; deleting its declaration drops nothing. Type changes are done by hand.
- Deploying never touches the database: `migrate` is a separate step (the workflow runs `migrate --safe`).

## Test and deploy

- `npm test` runs `test/unit.test.mjs` and `test/e2e.mjs` locally (no network, no real bot).
- Deploy from GitHub: `.github/workflows/__FOLDER__.yml` (manual, `main` only, secret `__SECRET__`):
  `CHECK_ONLY` compares the live bot with `main` and changes nothing; `__ACTION__` runs the tests,
  `migrate --safe --local`, then `push tgcloud` (never deletes a module that exists only in the cloud).
- A local `npm run deploy` runs `scripts/deploy-guard.mjs` first: it refuses code that isn't the latest
  `main`, isn't committed or isn't pushed (root `AGENTS.md`, "Branches and deploys").
