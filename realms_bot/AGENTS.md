# AGENTS.md — Wanger Realms (`realms_bot/`)

Orientation for AI coding assistants (and humans) working on this bot. It is one folder of a repository
that holds several independent bots: also read the repository's root `AGENTS.md` (branches, deploys and the
rules for new bots) and `core/README.md` (the shared core). Full platform SDK reference:
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this is

A Telegram bot on **Telegram Serverless** (tgcloud), built on the **Wanger core**. The platform runs the
JavaScript modules in `tgcloud/` in a bare V8 isolate; the `tgcloud` CLI syncs this folder with the bot's
cloud environment. Run every command (`npm …`, `npx tgcloud …`) from `realms_bot/`, never from the root.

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
| `tgcloud/lib/bot.js` | Wires the game into `createBot({ … })`, plus what the core has no hook for (group `my_chat_member`, supergroup upgrades) |
| `tgcloud/lib/rules.js` | **Every number of the game**; also what `docs/sim/` plays with |
| `tgcloud/lib/hexmap.js`, `night.js` | Pure: the map, and a whole night computed from state + input. Never import the sdk there |
| `tgcloud/lib/worlds.js`, `countries.js` | The database: worlds, days, the queue; countries and citizens |
| `tgcloud/lib/moves.js`, `clock.js` | Storing a move; the nights, the outbox, reminders, `tick()` and waking itself |
| `tgcloud/lib/game.js`, `war.js`, `politics.js` | Screens and buttons in groups and private. `game.menu` / `game.words`: every button and command, filled in by `bot.js` |
| `tgcloud/lib/mail.js`, `views.js`, `names.js`, `context.js`, `owner.js` | Messages sent unasked (built from stored rows only); map and titles; country names; a context without an update; the owner's commands |
| `tgcloud/lib/seasons.js`, `transfer.js` | The end of a season (cups, results, back to the queue; inside a night, repeatable); stopping, starting, exporting and importing a world |
| `webapp/`, `tgcloud/lib/app.js`, `tgcloud/endpoints/world.js`, `act.js` | The Mini App: a page that only draws and asks; the server decides, takes the person from verified init data only, and never sends others' moves, walls, coins or ids (`test/app.mjs` checks it) |
| `tgcloud/endpoints/tick.js` | The backup clock, for `.github/workflows/realms-tick.yml` (owner only) |
| `tgcloud/lib/texts.js`, `lib/lang/*.js` | This bot's texts in the 13 languages (`en.js` is the source) |
| `tgcloud/lib/core/` | **Generated** copy of the repository's `core/runtime/` (+ `mother.js` from the mother bot's client and `instances.js` from `bot.json`). Never edit it |
| `tgcloud/handlers/` | One-line handlers that hand each update to the core (`bot.message(…)`, …) |
| `test/e2e.mjs`, `test/unit.test.mjs`, `test/game.mjs`, `test/war.mjs`, `test/politics.mjs`, `test/app.mjs`, `test/season.mjs` (+ `world.mjs`: groups for them), `docs/sim/engine.test.mjs` | Tests: the core as used here, the game, the night; the real handlers against an emulated SDK and a strict mock Bot API |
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
- **No scheduler** exists on the platform: nothing may depend on the bot waking up by itself. `clock.js` runs on a
  post in the tick channel, GitHub's tick, our own stopped poll, or after any update (`pulse`); every step can be
  cut off or repeated. A night always comes from the stored rows; mail rows are taken before sending and an
  interrupted one is `uncertain`, never sent again; at most two unasked messages per group and day (the key).
- **The database changes by one statement at a time** (no transactions): state changes only at night, and the
  whole result of a night is one `INSERT OR IGNORE` into `r_nights` ([docs/DESIGN.md](docs/DESIGN.md)).
- **Groups aren't gated by the core**: `game.js` `guard()` asks the mother bot, `adminOnly()` asks Telegram each
  time; forced join is asked of a country's founder only. Nothing people write in a group is read beyond
  commands, or stored. Never show a group's id, link or members to anyone: countries are known by `code`.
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

- `npm test` runs `test:unit`, `test:e2e`, `test:game`, `test:war`, `test:politics`, `test:app` and `test:season` locally (no network, no real bot).
- Deploy from GitHub: `.github/workflows/realms_bot.yml` (manual, `main` only; secrets `REALMS_BOT_TGCLOUD_TOKEN`,
  `REALMS_BOT_2_TGCLOUD_TOKEN`, `REALMS_BOT_3_TGCLOUD_TOKEN`, one per copy, a missing one skips its copy): `CHECK_ONLY` compares each live
  copy with `main` and changes nothing; `DEPLOY_REALMS_BOT` goes through the copies one at a time: the tests,
  `migrate --safe --local`, then `push tgcloud` (never deletes a module that exists only in the cloud). A copy
  that fails stops the ones after it, so they keep the code they had.
- A local `npm run deploy` deploys the one copy this folder's `.tgcloud/` is linked to, and runs
  `scripts/deploy-guard.mjs` first: it refuses code that isn't the latest `main`, isn't committed or isn't
  pushed (root `AGENTS.md`, "Branches and deploys"). Prefer the workflow, which deploys all three.
