# AGENTS.md — Wanger Life (`life_bot/`)

Orientation for AI coding assistants (and humans) working on this bot. It is one folder of a repository
that holds several independent bots: also read the repository's root `AGENTS.md` (branches, deploys and the
rules for new bots) and `core/README.md` (the shared core). Full platform SDK reference:
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this is

A Telegram bot on **Telegram Serverless** (tgcloud), built on the **Wanger core**. The platform runs the
JavaScript modules in `tgcloud/` in a bare V8 isolate; the `tgcloud` CLI syncs this folder with the bot's
cloud environment. Run every command (`npm …`, `npx tgcloud …`) from `life_bot/`, never from the root.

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
| `tgcloud/lib/rules.js` | **Every number of the game** (life, heredity, species, batches), in one file |
| `tgcloud/lib/genome.js` | Genes, mutation, looks, traits, distance. Pure and deterministic |
| `tgcloud/lib/body.js` | Genes + age → lines of text, buttons and the next moment they change. Pure |
| `tgcloud/lib/life.js` | Inline offers, births, the buttons under a creature |
| `tgcloud/lib/birth.js`, `sign.js` | Signed offers (nothing is written for an inline query), limits, the atomic birth |
| `tgcloud/lib/creatures.js` | Rows, touches, packing, and `redraw()`: the only way a creature's message is edited |
| `tgcloud/lib/species.js`, `latin.js` | What a hatching does to the tree: descendants, species, extinction, news |
| `tgcloud/lib/planet.js` | This copy's key, open/paused, forbidden looks, signed creature refs |
| `tgcloud/lib/pages.js`, `owner.js` | The private chat: everyone's pages; the owner's planet panel and backup |
| `tgcloud/lib/clock.js`, `tgcloud/tasks/` | One self-queueing background run (`tick`), with updates as the fallback; `backup` |
| `tgcloud/lib/tree.js`, `tgcloud/endpoints/`, `webapp/` | The Mini App: plain files, no build; deployed by `push tgcloud webapp` |
| `tgcloud/lib/lab.js`, `tasks/speed.js`, tables `life_probes` / `life_speed` | The owner's lab for `docs/PHASE0.md`; its creatures (`lab > 0`) are outside the tree |
| `sim/evolve.mjs`, `sim/load.mjs` | Simulated people with the real genes and laws; timings with 100,000 creatures |
| `docs/` | `LAWS.md` (every change of a law, dated), `SIMULATION.md`, `DATABASE.md`, `PHASE0.md` (real-Telegram results) |
| `tgcloud/lib/bot.js` | **This bot's features**: one `createBot({ … })` call (see the comment at its top) |
| `tgcloud/lib/texts.js` | This bot's texts in the 13 languages |
| `tgcloud/lib/core/` | **Generated** copy of the repository's `core/runtime/` (+ `mother.js` from the mother bot's client and `instances.js` from `bot.json`). Never edit it |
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
- Texts are HTML (`parse_mode: HTML`): escape whatever a user wrote with `c.esc()`. Every text exists in all
  13 languages (`lib/texts.js`; `test/unit.test.mjs` checks keys, placeholders and tags). Persian and Arabic
  lines get a right-to-left mark from `c.t()`; a text built from pieces goes through `c.dir()`.
- Nothing may depend on data being shared between the three copies, except the owner's forced-join settings
  (the core shares those): each copy has its own database.
- **Waking up** goes through `lib/clock.js` only (`sdk/tasks`, CLI 0.3.0): one queued `tick` at a time. A task runs at
  most once and may be lost, so correctness never depends on it: age and death come from the clock (`dies_at`), and
  every update repairs the chain. No `schedules` block: it deploys only with a full `push`, which this repository forbids.
- Keep the module count low (`scripts/check-bots.mjs` allows at most 90 modules in `tgcloud/`).

## Laws of this bot

- The message **is** the creature. Looks and behaviour come only from its row; nobody, the owner included, can favour,
  revive or extend one. No coins, points, levels, rewards or user rankings.
- Every creature's message, fossils too, keeps **at least one button**: without one there is no `inline_message_id`.
- An inline query **writes nothing** and its offers are the same for every keystroke. Everything that comes back (query,
  result id, button) is checked: signature, sender, parent alive, number of children, planet open.
- A birth is recorded by `chosen_inline_result` or by the first press, whichever comes first; `imid` is unique.
- Dead = `dies_at <= now`, whatever the message still shows. The dead take no touch and no child.
- Edit only through `redraw()`: only when the look changes, never during a 429 pause, never again once deleted.
- Buttons under a creature get no forced join and no private messages; bans and maintenance are checked in `life.js`
  (the core doesn't do it for them), and errors are caught there.
- Never store chat type, `chat_instance`, location or chat text. People are only in `life_links`.
- Never write «ویروس» ("virus") in a text. Bodies are ASCII in `<pre>`, first character not a space.
- A change of a number in `rules.js` after a planet has opened goes into `docs/LAWS.md` with its date, after `sim/evolve.mjs`.
- `genome.js` and the drawing decide what already-sent creatures look like: changing either changes the living.
- Never mark an experiment in `docs/PHASE0.md`
  done before its real result is in.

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

- `npm test` runs the unit tests, `test/e2e.mjs` (the core) and `test/life.e2e.mjs` (the creatures) locally (no network,
  no real bot). `test/tasks-sdk.mjs` emulates `sdk/tasks`, which the core's test kit lacks.
- Deploy from GitHub: `.github/workflows/life_bot.yml` (manual, `main` only; secrets `LIFE_BOT_TGCLOUD_TOKEN`,
  `LIFE_BOT_2_TGCLOUD_TOKEN`, `LIFE_BOT_3_TGCLOUD_TOKEN`, one per copy, a missing one skips its copy): `CHECK_ONLY` compares each live
  copy with `main` and changes nothing; `DEPLOY_LIFE_BOT` goes through the copies one at a time: the tests,
  `migrate --safe --local`, then `push tgcloud webapp` (never deletes a module that exists only in the cloud). A copy
  that fails stops the ones after it, so they keep the code they had.
- A local `npm run deploy` deploys the one copy this folder's `.tgcloud/` is linked to, and runs
  `scripts/deploy-guard.mjs` first: it refuses code that isn't the latest `main`, isn't committed or isn't
  pushed (root `AGENTS.md`, "Branches and deploys"). Prefer the workflow, which deploys all three.
