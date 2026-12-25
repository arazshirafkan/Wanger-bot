# AGENTS.md — Wanger Search (`search_bot/`)

Orientation for AI coding assistants (and humans) working on this bot. It is one folder of a repository
that holds several independent bots: also read the repository's root `AGENTS.md` (branches, deploys and the
rules for new bots) and `core/README.md` (the shared core). Full platform SDK reference:
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this is

A Telegram bot on **Telegram Serverless** (tgcloud), built on the **Wanger core**. The platform runs the
JavaScript modules in `tgcloud/` in a bare V8 isolate; the `tgcloud` CLI syncs this folder with the bot's
cloud environment. Run every command (`npm …`, `npx tgcloud …`) from `search_bot/`, never from the root.

It runs as **three copies**: three Telegram bots (three tokens) with the same code, listed in `bot.json`
(`instances`), so that when one is cut off its users carry on in another. Users see the other copies under
«🛟 Backup bots» (and `/backup`); the owner's forced-join settings are shared between the copies through the
mother bot's hub. Each copy has its own database on the platform, so users, their data and broadcasts are
per copy. It speaks **13 languages** (ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr): the core's texts
are in the core, this bot's in `tgcloud/lib/texts.js`, every key in all 13.

| Path | What it is |
|---|---|
| `bot.json` | The bot's identity for the repository's tools: `key` (its key in the mother bot's catalog, shared by the three copies), `title`, `hub` (the mother bot's hub channel, `0` = not connected) and `instances`: the three copies, each with its `secret` (the GitHub secret with its CLI token) and `username` |
| `tgcloud/schema.js` | Tables: the core's (`core_*`, `mother_hub`; don't change them) and this bot's own, below them |
| `tgcloud/lib/config.js` | Owners (numeric ids), default language, limits. The core reads every name in it |
| `tgcloud/lib/bot.js` | The router: one `createBot({ … })` call that names which function answers which command, button and message |
| `tgcloud/lib/normalize.js`, `engine.js` | Persian normalisation; the word index (`posts`, `terms`, `typos`) and the search |
| `tgcloud/lib/entries.js` | The directory's rows: every change goes through `update()` / `hide()` (index, quality `r`, `rev`) |
| `tgcloud/lib/find.js`, `discover.js`, `alerts.js` | Results, filters, cards, votes, reports, inline; suggestions and lists; "tell me when it's found" |
| `tgcloud/lib/submit.js`, `lookup.js`, `review.js`, `notices.js` | Registering and proof of ownership; `getChat`; the owner's queue, bulk add, backup, ads |
| `tgcloud/lib/sync.js` | The three copies' shared directory, through a private channel (protocol in its top comment) |
| `tgcloud/lib/health.js`, `tgcloud/tasks/` | The background round every 15 minutes (a self-queuing task) |
| `tgcloud/lib/safety.js`, `categories.js`, `privacy.js`, `sha256.js`, `ui.js` | Word lists, the 20 categories, `/privacy` and `/delete_me`, shared pieces of screens |
| `tgcloud/lib/texts.js`, `tgcloud/lib/lang/` | This bot's texts, one module per language |
| `docs/DESIGN.md`, `RULES.md`, `PLATFORM.md` | Why it is built this way, what content is accepted, what the platform can do and what is untested there |
| `tgcloud/lib/core/` | **Generated** copy of the repository's `core/runtime/` (+ `mother.js` from the mother bot's client and `instances.js` from `bot.json`). Never edit it |
| `tgcloud/handlers/` | One-line handlers that hand each update to the core (`bot.message(…)`, …) |
| `test/unit.test.mjs`, `e2e.mjs`, `search.mjs`, `queries.mjs` | Tests: texts; the core as this bot uses it; this bot's features; 100 fixed Persian searches (at least 85 right in the first three) |
| `test/stress.mjs` | By hand: speed and query plans with 100,000 made-up entries |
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
- Texts are HTML (`parse_mode: HTML`): escape whatever a user wrote with `c.esc()`. Every text exists in all
  13 languages (`lib/texts.js`; `test/unit.test.mjs` checks keys, placeholders and tags). Persian and Arabic
  lines get a right-to-left mark from `c.t()`; a text built from pieces goes through `c.dir()`.
- Nothing may depend on data being shared between the three copies, except the owner's forced-join settings
  (the core shares those): each copy has its own database.
- **No scheduler** is used (`schedules` needs a full push, which the repository forbids): background work is a chain
  of `tasks` that the next update restarts (`health.wake`). Nothing urgent may depend on it.
- **Only copy 1 writes the directory** (`sync.isMain`): copies apply what the channel brings and never touch `rev`.
  Nothing about a user or a search may enter the sync channel.
- **Never store a search with its user.** The buttons read the words back from the message's first line («…»);
  `search_seen` has only salted hashes of the current 7 days. Inline queries write nothing.
- **Never claim what isn't known**: no date for the last post, "unknown" members stay unknown, ✅ only says that
  someone proved control of the description. Rank can't be bought and the Wanger bots get no bonus.
- Every statement on `entries`, `posts`, `terms`, `typos` uses an index and a LIMIT (the platform stops at about
  50,000 rows read); after changing one, run `test/stress.mjs`.
- `createBot`'s callback names are short on purpose (64 bytes); the map is in `lib/bot.js`.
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

- `npm test` runs the four test files locally (no network, no real bot).
- Deploy from GitHub: `.github/workflows/search_bot.yml` (manual, `main` only; secrets `SEARCH_BOT_TGCLOUD_TOKEN`,
  `SEARCH_BOT_2_TGCLOUD_TOKEN`, `SEARCH_BOT_3_TGCLOUD_TOKEN`, one per copy, a missing one skips its copy): `CHECK_ONLY` compares each live
  copy with `main` and changes nothing; `DEPLOY_SEARCH_BOT` goes through the copies one at a time: the tests,
  `migrate --safe --local`, then `push tgcloud` (never deletes a module that exists only in the cloud). A copy
  that fails stops the ones after it, so they keep the code they had.
- A local `npm run deploy` deploys the one copy this folder's `.tgcloud/` is linked to, and runs
  `scripts/deploy-guard.mjs` first: it refuses code that isn't the latest `main`, isn't committed or isn't
  pushed (root `AGENTS.md`, "Branches and deploys"). Prefer the workflow, which deploys all three.
