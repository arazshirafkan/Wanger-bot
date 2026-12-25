# AGENTS.md — Wanger Traveler (`traveler_bot/`)

Orientation for AI coding assistants (and humans) working on this bot. It is one folder of a repository
that holds several independent bots: also read the repository's root `AGENTS.md` (branches, deploys and the
rules for new bots) and `core/README.md` (the shared core). Full platform SDK reference:
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this is

**Wanger Traveler**: a fictional traveler that is in only one Telegram group at a time, one traveler per
language (13 siblings). Design and reasons: [docs/](docs/README.md) (Persian).

Three principles never to break: (1) a traveler is really in one place only: no second copy, no paid queue, no
personal traveler; (2) anything said about earlier groups comes from a real, approved keepsake, everything else
is labelled as an imaginary road story; (3) it carries only what someone deliberately gave it.

A Telegram bot on **Telegram Serverless** (tgcloud), built on the **Wanger core**. The platform runs the
JavaScript modules in `tgcloud/` in a bare V8 isolate; the `tgcloud` CLI syncs this folder with the bot's
cloud environment. Run every command (`npm …`, `npx tgcloud …`) from `traveler_bot/`, never from the root.

It runs as **three copies**: three Telegram bots (three tokens) with the same code, listed in `bot.json`
(`instances`), so that when one is cut off its users carry on in another. Users see the other copies under
«🛟 Backup bots» (and `/backup`); the owner's forced-join settings are shared between the copies through the
mother bot's hub. Each copy has its own database on the platform, so users, their data and broadcasts are
per copy. It speaks **13 languages** (ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr): the core's texts
are in the core, this bot's in `tgcloud/lib/ui/` and `tgcloud/lib/voices/`, every key in all 13.

| Path | What it is |
|---|---|
| `bot.json` | The bot's identity for the repository's tools: `key` (its key in the mother bot's catalog, shared by the three copies), `title`, `hub` (the mother bot's hub channel, `0` = not connected) and `instances`: the three copies, each with its `secret` (the GitHub secret with its CLI token) and `username` |
| `tgcloud/schema.js` | Tables: the core's (`core_*`, `mother_hub`; don't change them) and this bot's own, below them |
| `tgcloud/lib/config.js` | Owners (numeric ids), default language, limits. The core reads every name in it |
| `tgcloud/lib/bot.js` | The `createBot({ … })` call (private chat) and what the handlers call: groups, migration, anonymous admins, then the clock |
| `lib/travelers.js` | **The only code that moves a traveler**: one conditional `UPDATE` of its single row per move |
| `lib/visit.js`, `lib/queue.js` | The stages of a visit; whose turn it is, notices and estimates |
| `lib/items.js`, `lib/filter.js` | Keepsakes from draft to shelf, reports, postcards; the automatic filter and the distress words |
| `lib/groups.js`, `lib/desk.js` | Group commands, settings and data deletion; the owner's `/desk` |
| `lib/clock.js`, `endpoints/tick.js` | Due work, on the side of every update and from the outside clock |
| `lib/story.js`, `lib/ai.js` | The 90-day season and its riddles; optional Gemini |
| `lib/role.js`, `lib/backup.js` | Which copy is the main one (`#wt1`, pinned in the hub); the backup file |
| `lib/ui/<lang>.js` (joined by `texts.js`) | Buttons, settings, privacy, desk: every key in all 13 languages |
| `lib/voices/<lang>.js` (joined by `voices.js`) | What each traveler says, written in its own voice, never translated from another |
| `tgcloud/lib/core/` | **Generated** copy of the repository's `core/runtime/` (+ `mother.js` from the mother bot's client and `instances.js` from `bot.json`). Never edit it |
| `tgcloud/handlers/` | One-line handlers that hand each update to the core (`bot.message(…)`, …) |
| `test/` | `all.mjs` runs everything: `unit.test.mjs`, `traveler.test.mjs` (texts, filter), `e2e.mjs` (private chat, core), `visit.mjs`, `story.mjs`, `sim.mjs` (1000 trips with random failures); `world.mjs` has the groups and the clock |
| `test/core/` | **Generated** copy of `core/testkit/` (SDK emulator, mock Bot API, harness). Never edit it |

## Rules of this bot

- **`tv_travelers.gid` is the only place that says where a traveler is.** Move it only through
  `lib/travelers.js`; every move is conditional on `lang`, `trip`, `state` and `stage`. Never add a second place.
- **Take a stage first, send after.** A cut run may lose a message, never send it twice. Write a group's side of
  leaving first and the traveler's row last.
- Every message must be fine to lose, late, or answered after the traveler left (`callback_data` has the trip).
- Texts: at most 5 sentences a message with its prefix, 8 spontaneous messages a visit, 11 frames or more per
  whole-message category. No guilt, no begging, no ethnic clichés, no invented reactions of other groups, no
  "previous group" or dates. The program quotes keepsakes; no text or model rewrites them.
- Nothing about a group (name, link, id, member count) may reach another group. Answers are kept without
  writers. A keepsake's text goes through `esc()` and the filter, and only status `bag` or `shelf` is shown.
- An admin's status is asked from Telegram at that moment (`getChatAdministrators`), never cached.
- Only the main copy moves travelers; one that can't read the register moves nothing.
- The Gemini key lives only in the database (`secret:gemini`): never in code, logs, the backup or a reply.
- After changing a move, a stage or the queue, run `test/sim.mjs` with a few seeds, not just the default.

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
  13 languages (`lib/ui/`; `test/unit.test.mjs` checks keys, placeholders and tags). Persian and Arabic
  lines get a right-to-left mark from `c.t()`; a text built from pieces goes through `c.dir()`.
- Nothing may depend on data being shared between the three copies, except the owner's forced-join settings
  (the core shares those): each copy has its own database.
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

- `npm test` runs every suite side by side, locally (no network, no real bot; about 40 seconds).
- `.github/workflows/traveler-tick.yml` is the outside clock: every 15 minutes it runs the deployed `endpoints/tick`
  on each copy that has its secret.
- Deploy from GitHub: `.github/workflows/traveler_bot.yml` (manual, `main` only; secrets `TRAVELER_BOT_TGCLOUD_TOKEN`,
  `TRAVELER_BOT_2_TGCLOUD_TOKEN`, `TRAVELER_BOT_3_TGCLOUD_TOKEN`, one per copy, a missing one skips its copy): `CHECK_ONLY` compares each live
  copy with `main` and changes nothing; `DEPLOY_TRAVELER_BOT` goes through the copies one at a time: the tests,
  `migrate --safe --local`, then `push tgcloud` (never deletes a module that exists only in the cloud). A copy
  that fails stops the ones after it, so they keep the code they had.
- A local `npm run deploy` deploys the one copy this folder's `.tgcloud/` is linked to, and runs
  `scripts/deploy-guard.mjs` first: it refuses code that isn't the latest `main`, isn't committed or isn't
  pushed (root `AGENTS.md`, "Branches and deploys"). Prefer the workflow, which deploys all three.
