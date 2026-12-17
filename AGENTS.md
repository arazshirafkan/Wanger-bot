# AGENTS.md — repository overview

Orientation for AI coding assistants (and humans). This repository holds **several independent
Telegram bots, one per top-level folder**. Each folder is its own project with its own README,
AGENTS.md or CLAUDE.md, config, dependencies, tests and deploy steps. Nothing at the root is deployed.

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
| `wanger-news/` | Wanger News: **a Python project** run by GitHub Actions, not a tgcloud bot |
| `wanger-stickers/` | Wanger Stickers: sticker and GIF studio with a Mini App and an Android companion app (tgcloud; live on @Wanger_Motionbot) |
| `whisper_bot/` | Whisper and anonymous messages (tgcloud) |
| `x_downloader_bot/` | X (Twitter) media downloader (tgcloud) |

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
   you continue an older branch or session, first `git merge origin/main` into it and run the tests.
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

## Shared at the root

- `.github/workflows/`: `ci.yml` (the deploy guard's tests, and tests for `todo_bot/`, `x_downloader_bot/`, `memebot/`, `wanger-media/`,
  `whisper_bot/`, `game_bot/`, `wanger-stickers/`, `relay_bot/`, `wanger-music/` and `mother_bot/bot/`), `news.yml` (`wanger-news/`), `aegis-heartbeat.yml` (`aegis/`),
  `wanger-music-tick.yml` (`wanger-music/`), `mother-tick.yml` (`mother_bot/bot/`, manual runs only for
  now), `deploy-mother-diag-summary.yml` and `read-mother-diag-summary.yml` (`mother_bot/bot/`
  diagnostics, manual only), `todo-bot.yml` (`todo_bot/`), `x-bot.yml` (`x_downloader_bot/`), `meme-bot.yml` (`memebot/`), `media-bot.yml`
  (`wanger-media/`), `whisper-bot.yml` (`whisper_bot/`), `game-bot.yml` (`game_bot/`) and `music-bot.yml` (`wanger-music/`):
  manual check or deploy, and
  `wanger-hub.yml` (`mother_bot/hub/`).
- `.gitignore`: shared safety rules; every bot folder also has its own.
- `CLAUDE.md`: loads this file for Claude Code sessions and repeats the branch and deploy rules.
- `scripts/deploy-guard.mjs`: the deploy guard above (tests: `node --test scripts/deploy-guard.test.mjs`, CI job
  `deploy_guard`).
- `scripts/live-drift.mjs` and `.github/workflows/live-drift.yml`: the daily read-only check that every live bot's
  code is in `main` (rule 7; tests: `node --test scripts/live-drift.test.mjs`, in the same CI job).
