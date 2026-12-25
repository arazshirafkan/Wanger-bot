# AGENTS.md — repository overview

Orientation for AI coding assistants (and humans). This repository holds **several independent
Telegram bots, one per top-level folder**. Each folder is its own project with its own README,
AGENTS.md or CLAUDE.md, config, dependencies, tests and deploy steps. Nothing at the root is deployed.
Two top-level folders aren't bots: `core/` (the shared core new bots are built on, see "New bots" below) and
`scripts/` (the repository's tools).

| Folder | Project |
|---|---|
| `todo_bot/` | Persian to-do bot (Telegram Serverless, tgcloud) |
| `aegis/` | Aegis: group & channel management / security bot (tgcloud) |
| `game_bot/` | Game bot with a Mini App (tgcloud) |
| `memebot/` | Meme bot with inline search (tgcloud) |
| `mother_bot/` | Wanger mother bot: `bot/` (tgcloud) and `hub/` (Wanger Hub, a Python service, not tgcloud); spec in `docs/` |
| `relay_bot/` | Contact / relay bot (tgcloud) |
| `wanger-media/` | Wanger Media: media from links (tgcloud) |
| `wanger-music/` | Wanger Music: music search and channel publishing (tgcloud) |
| `wanger-stickers/` | Wanger Stickers: sticker and GIF studio with a Mini App and an Android companion app (tgcloud; live on @Wanger_Motionbot) |
| `whisper_bot/` | Whisper and anonymous messages (tgcloud) |
| `x_downloader_bot/` | X (Twitter) media downloader (tgcloud) |
| `traveler_bot/` | Wanger Traveler: built on the shared core (tgcloud) |
| `life_bot/` | Wanger Life: living creatures whose body is an inline message, with a Mini App (shared core, tgcloud) |
| `realms_bot/` | Wanger Realms: built on the shared core (tgcloud) |

## Rules for every folder

- Before changing a bot, read that folder's own AGENTS.md / CLAUDE.md and follow it. One folder's
  rules (tgcloud module rules, Python tooling, …) don't apply to the others.
- Change only the folder of the bot you are working on, unless the task says otherwise.
- Run `npm` and `npx tgcloud` only from inside a bot's folder (for the mother bot, `mother_bot/bot/`),
  never at the repository root. The
  tgcloud CLI acts on the nearest folder, from the current one upward, that contains `.tgcloud/`, so
  each tgcloud bot keeps its own `<folder>/.tgcloud/` and there must be no `.tgcloud/` at the root.

## Branches and deploys (every bot)

What runs live on Telegram Serverless must always be in `main`, and nothing may be deployed that `main`
has moved past. (In Dec 2026 the meme bot's Phase 8 went live from a branch 37 commits behind `main`:
`main` didn't have Phase 8 and the branch didn't have the mother-bot connection, so a deploy of either
would have removed the other's work.)

1. **Start from the latest `main`.** Before any work, `git fetch origin` and branch from `origin/main`. When
   you continue an older branch or session, and again before you call its pull request ready, run
   `node scripts/sync-main.mjs`: it merges `origin/main`, keeps the rows parallel bots added to the same tables,
   updates the core copies and checks the rules. Then run the tests. (Any other conflict undoes the merge; resolve
   it by hand.)
2. **Deploy only code that contains the latest `origin/main`, is committed and is pushed.**
   `scripts/deploy-guard.mjs` checks all three: every bot's `npm run deploy`, and `push` / `deploy` through
   its `scripts/tg.mjs`, run it first. A bare `npx tgcloud push` skips it, so don't deploy that way. Only in
   an emergency: `ALLOW_UNSAFE_DEPLOY=1`, and that exact code goes into `main` right after.
3. **Prefer deploying from `main`** through the bot's GitHub workflow (`CHECK_ONLY`, then `DEPLOY_<BOT>`),
   which runs from `main` only.
4. **A deploy from a branch is followed at once by its pull request to `main`.** A deployed branch never
   stays unmerged; until it is merged, that bot is deployed only from it (or from a branch containing it).
5. **Compare the live bot with your code before deploying** (`CHECK_ONLY`, or `status` / `diff` through
   the CLI): every difference must be your own change. Live code that isn't in `main` (another session's
   deploy) goes into `main` first.
6. **No full `tgcloud push` you haven't compared**: it deletes cloud-only modules. The GitHub workflows
   push the module folder only (`push tgcloud`), which never deletes.
7. **Every day `live-drift.yml` compares every live bot with `main`** (`scripts/live-drift.mjs`, read-only).
   A red run names the live modules `main` never had: find the branch with that code, merge `main` into it,
   open its pull request, and deploy that bot from `main` only after the merge. Modules `main` changed but
   hasn't deployed yet are fine. Run it by hand (Actions → "Live bots vs main") before a big deploy.

## New bots: the shared core

Every bot added from now on is built on the **Wanger core** (`core/`, see `core/README.md`): users, the owner
panel, forced join, broadcasts, the mother-bot connection, Persian and English texts and the test kit then work
the same way in every new bot, and a fix reaches all of them at once. Bots made before the core keep their own
code; moving one of them onto the core is a separate task, done only when the owner asks for it.

1. **A new bot is started only with `node scripts/new-bot.mjs <folder> --title "<Title>"`**, never by copying
   another bot's folder. It creates the folder from `core/template/` with its `bot.json` (key, title, hub and
   its three copies), copies the core in, writes its workflow `.github/workflows/<folder>.yml` (`CHECK_ONLY` /
   `DEPLOY_<KEY>`, `main` only), and adds the bot to the tables here and in `README.md` and to `live-drift.yml`.
2. **Build on the core, don't rebuild it.** Users, `/admin` (statistics, forced-join channels, broadcasts),
   forced join (the bot's own channels and the mother bot's), the mother bot's gate and reports, the backup
   copies, 13 languages and Bot API calls with traces come from `createBot()`. The bot's own code lives in `tgcloud/lib/bot.js` (and
   more `lib/` modules); something every bot needs goes into the core instead.
3. **Never edit a bot's `tgcloud/lib/core/` or `test/core/`**: they are generated copies. The core changes only
   in `core/` (the mother bot's client only in `mother_bot/bot/client/`); `node scripts/core-sync.mjs` then
   updates every core bot in the same pull request, and every core bot's tests must pass. A change in behaviour
   bumps `CORE_VERSION` (`core/runtime/admin.js`).
4. **What belongs to the core:** the tables `core_*` and `mother_hub` (declared in every core bot's `schema.js`
   and not changed there), and `callback_data` and input names that start with `~`.
5. **Each bot stays independent:** its own folder, README, AGENTS.md, `bot.json`, `package.json` and lockfile,
   tests (`npm test`: unit and end-to-end with `test/core/`), its own key in the mother bot's catalog, and at
   most 90 modules in `tgcloud/`.
6. **Every bot runs as three copies (three tokens)**, so one stands in when another is cut off: `bot.json`
   lists three `instances`, each with its own repository secret (`<KEY>_TGCLOUD_TOKEN`, `<KEY>_2_…`, `<KEY>_3_…`)
   and username; the bot's workflow deploys all three, and each is in `live-drift.yml`. The copies share the
   bot's key in the mother bot and the owner's forced-join settings; their databases are separate.
7. **Every text exists in all 13 languages** of the core (ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr):
   the core's in `core/runtime/lang/`, the bot's in its `tgcloud/lib/texts.js`.
8. **CI enforces it** (job `core` in `ci.yml`): `node scripts/check-bots.mjs` (these rules),
   `node scripts/core-sync.mjs --check` (the copies), every core bot's tests and the scaffold's own tests.

## Shared at the root

- `core/`: the shared core of new bots (`core/README.md`), and `scripts/new-bot.mjs` (start a bot),
  `scripts/core-sync.mjs` (copy the core into the core bots) and `scripts/check-bots.mjs` (their rules): the
  "New bots" section above (tests: `node --test scripts/core-tools.test.mjs`, CI job `core`).
- `.github/workflows/`: `ci.yml` (the deploy guard's tests, the core's checks and every core bot's tests, and tests for `todo_bot/`, `x_downloader_bot/`, `memebot/`, `wanger-media/`,
  `whisper_bot/`, `game_bot/`, `wanger-stickers/`, `relay_bot/`, `wanger-music/` and `mother_bot/bot/`), `aegis-heartbeat.yml` (`aegis/`),
  `wanger-music-tick.yml` (`wanger-music/`), `traveler-tick.yml` (`traveler_bot/`, every 15 minutes), `mother-tick.yml` (`mother_bot/bot/`, manual runs only for
  now), `deploy-mother-diag-summary.yml` and `read-mother-diag-summary.yml` (`mother_bot/bot/`
  diagnostics, manual only), `todo-bot.yml` (`todo_bot/`), `x-bot.yml` (`x_downloader_bot/`), `meme-bot.yml` (`memebot/`), `media-bot.yml`
  (`wanger-media/`), `whisper-bot.yml` (`whisper_bot/`), `game-bot.yml` (`game_bot/`) and `music-bot.yml` (`wanger-music/`):
  manual check or deploy, and
  `wanger-hub.yml` (`mother_bot/hub/`).
- `.gitignore`: shared safety rules; every bot folder also has its own.
- `CLAUDE.md`: loads this file for Claude Code sessions and repeats the branch and deploy rules.
- `scripts/deploy-guard.mjs`: the deploy guard above (tests: `node --test scripts/deploy-guard.test.mjs`, CI job
  `deploy_guard`).
- `scripts/sync-main.mjs`: brings a branch up to date with `main` (rule 1; tests: `node --test scripts/sync-main.test.mjs`,
  in the same CI job).
- `scripts/live-drift.mjs` and `.github/workflows/live-drift.yml`: the daily read-only check that every live bot's
  code is in `main` (rule 7; tests: `node --test scripts/live-drift.test.mjs`, in the same CI job).
- `.github/workflows/repo-hygiene.yml`: CI check that blocks PRs if they add binary files (>100 KB),
  duplicate a folder that already exists in `public-bot-wanger`, or introduce a hardcoded numeric
  Telegram user-id outside of test files.

## Repository hygiene rules

1. **No binary blobs.** Never commit compiled wheels, archives, executables or any file >100 KB that
   isn't source code. Install dependencies in CI with the package manager instead. The one exception is the
   Android app's fonts (`wanger-stickers/android/app/src/main/res/font/`).
2. **No duplicate bots across repos.** `wanger-news` was migrated to `public-bot-wanger`; never re-add it
   here. If a bot moves, delete it from the source repo and update the tables above.
3. **Owner / channel IDs belong in `.env`.** New bots on the core already read `OWNERS` from `config.js`;
   hardcoding numeric Telegram IDs in source outside of tests or the core template is discouraged. Existing
   old bots (not yet on core) still have them; when migrating a bot to the core, remove the hardcoded value.
4. **Keep this repo private.** It contains channel IDs, usernames and an owner ID that should not be public.
   If it must stay public temporarily, never add secrets, tokens or API keys to committed files.
