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

## Shared at the root

- `.github/workflows/`: `ci.yml` (tests for `todo_bot/`, `x_downloader_bot/`, `memebot/`, `wanger-media/`,
  `whisper_bot/`, `game_bot/`, `wanger-stickers/`, `relay_bot/`, `wanger-music/` and `mother_bot/bot/`), `news.yml` (`wanger-news/`), `aegis-heartbeat.yml` (`aegis/`),
  `wanger-music-tick.yml` (`wanger-music/`), `mother-tick.yml` (`mother_bot/bot/`, manual runs only for
  now), `deploy-mother-diag-summary.yml` and `read-mother-diag-summary.yml` (`mother_bot/bot/`
  diagnostics, manual only), `todo-bot.yml` (`todo_bot/`), `x-bot.yml` (`x_downloader_bot/`), `meme-bot.yml` (`memebot/`), `media-bot.yml`
  (`wanger-media/`), `whisper-bot.yml` (`whisper_bot/`), `game-bot.yml` (`game_bot/`) and `music-bot.yml` (`wanger-music/`):
  manual check or deploy, and
  `wanger-hub.yml` (`mother_bot/hub/`).
- `.gitignore`: shared safety rules; every bot folder also has its own.
