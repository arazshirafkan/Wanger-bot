# Wanger Bots

This repository contains multiple independent Telegram bots. **Each bot lives in its own directory** and has its own README, configuration, dependencies, tests, and deployment process. Nothing is deployed from the repository root.

| Directory | Bot | Runtime |
|---|---|---|
| [`todo_bot/`](todo_bot/) | Persian-language to-do list with mandatory channel membership | Telegram Serverless |
| [`aegis/`](aegis/) | Aegis, group and channel management and security | Telegram Serverless + GitHub Actions heartbeat |
| [`game_bot/`](game_bot/) | Game Night, group games with a Mini App | Telegram Serverless |
| [`memebot/`](memebot/) | Inline meme search | Telegram Serverless |
| [`mother_bot/`](mother_bot/) | Mother bot and Wanger Hub, bringing the bots together | Telegram Serverless (`bot/`) + Python service (`hub/`) |
| [`relay_bot/`](relay_bot/) | Contact-the-admin messaging bot | Telegram Serverless |
| [`wanger-media/`](wanger-media/) | Wanger Media, media retrieval from links | Telegram Serverless (+ optional companion service) |
| [`wanger-music/`](wanger-music/) | Wanger Music, music search and publishing | Telegram Serverless + GitHub Actions tick |
| [`wanger-stickers/`](wanger-stickers/) | Wanger Stickers, sticker and GIF studio with a Mini App and Android app (@Wanger_Motionbot) | Telegram Serverless |
| [`whisper_bot/`](whisper_bot/) | Whisper, anonymous messages | Telegram Serverless |
| [`x_downloader_bot/`](x_downloader_bot/) | Media downloader for X (formerly Twitter) | Telegram Serverless |
| [`life_bot/`](life_bot/) | Wanger Life, living entities represented by Telegram messages, with a living-tree Mini App | Telegram Serverless (Wanger core) |
| [`realms_bot/`](realms_bot/) | Wanger Realms | Telegram Serverless (Wanger core) |

## Working with a bot

- Open the bot's own directory first and read its README and its local `AGENTS.md` or `CLAUDE.md`.
- Run `npm` and `npx tgcloud` commands only inside that bot's directory, never from the repository root. The Telegram CLI treats the nearest directory containing `.tgcloud/` as the project. Each Serverless bot therefore has its own `.tgcloud/` directory, and the repository root must not contain one.

## Branching and deployment (all bots)

The code running on a live bot must always be present on `main`. Never deploy code that is behind `main`.

- Start every new task from the latest `main`. Older branches or sessions must merge the latest `main` before deployment.
- `scripts/deploy-guard.mjs` blocks deployments when the working tree is uncommitted, the code is not on GitHub, or the branch does not contain the latest `main`. Each bot's `npm run deploy` and push process runs this guard first. The preferred path is the bot's workflow from `main`.
- If a deployment is made from a feature branch, open a PR to `main` immediately. See the “Branches and deploys” section in `AGENTS.md`.
- The read-only daily **Live bots vs main** workflow (`live-drift.yml`) compares each live bot with `main`. A failing check means a live bot is running code that is not on `main`; bring that code into `main` first.

## New bots: shared core

Every new bot must be built on the **Wanger shared core** (`core/`). Existing bots remain unchanged.

- Create a new bot only with this command, rather than copying another bot's directory:
  `node scripts/new-bot.mjs quiz_bot --title "Wanger Quiz"`. It creates the directory, `bot.json`, comparison and deployment workflows, table entries, and the daily Live bots vs main check, then prints the remaining manual tasks.
- The core provides users, the admin panel (`/admin`: statistics, required-membership channels, and broadcasts), mandatory membership (the bot's own channels and the mother bot), mother-bot integration, and test utilities. Bot-specific code lives in `tgcloud/lib/bot.js`.
- **Each bot runs on three tokens**: three bot instances use the same code (the `instances` section in `bot.json`). If one instance becomes unavailable, users can continue with another. The bot's workflow deploys all three instances sequentially, and users see them under “🛟 Backup bots”.
- **All user-facing text supports 13 languages**: Russian, English, Persian, Arabic, Chinese, Uzbek, Spanish, Ukrainian, French, Indonesian, German, Portuguese, and Turkish.
- Generated copies of `tgcloud/lib/core/` and `test/core/` inside each bot must not be edited manually. Change the core only in `core/`, then run `node scripts/core-sync.mjs` to update every new bot.
- The `core` CI job checks the rules (`scripts/check-bots.mjs`), verifies generated copies are up to date, and runs tests for all new bots. See “New bots” in `AGENTS.md` and `core/README.md`.

## Shared root files

- `.github/workflows/`: `ci.yml` (deployment-guard tests, core checks, and tests for new bots, `todo_bot`, `x_downloader_bot`, `memebot`, `wanger-media`, `whisper_bot`, `game_bot`, `wanger-stickers`, `relay_bot`, `wanger-music`, and `mother_bot/bot`); `news.yml` (Wanger News); `aegis-heartbeat.yml` (Aegis); `wanger-music-tick.yml` (Wanger Music); `mother-tick.yml` (mother bot; currently manual only); `deploy-mother-diag-summary.yml` and `read-mother-diag-summary.yml` (mother-bot diagnostics; manual only); `todo-bot.yml`, `x-bot.yml`, `meme-bot.yml`, `media-bot.yml`, `whisper-bot.yml`, `game-bot.yml`, and `music-bot.yml` (comparison or deployment for the to-do, X downloader, meme, media, Whisper, game, and music bots; manual only); and `wanger-hub.yml` (Wanger Hub CI).
- `.gitignore`: shared ignore rules for all directories; each bot also has its own `.gitignore`.
- `AGENTS.md`: concise repository-wide guidance for AI coding tools. `CLAUDE.md` loads it for Claude Code.
- `scripts/deploy-guard.mjs`: deployment guard (test: `node --test scripts/deploy-guard.test.mjs`).
- `scripts/live-drift.mjs`: daily comparison of live bot code with `main` (test: `node --test scripts/live-drift.test.mjs`).
- `core/`: shared core for new bots; `scripts/new-bot.mjs` (create a bot), `scripts/core-sync.mjs` (sync the core), and `scripts/check-bots.mjs` (validate repository rules). Test with `node --test scripts/core-tools.test.mjs`.
