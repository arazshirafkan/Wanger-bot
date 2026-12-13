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
| `relay_bot/` | Contact / relay bot (tgcloud) |
| `wanger-media/` | Wanger Media: media from links (tgcloud) |
| `wanger-music/` | Wanger Music: music search and channel publishing (tgcloud) |
| `wanger-news/` | Wanger News: **a Python project** run by GitHub Actions, not a tgcloud bot |
| `whisper_bot/` | Whisper and anonymous messages (tgcloud) |
| `x_downloader_bot/` | X (Twitter) media downloader (tgcloud) |

## Rules for every folder

- Before changing a bot, read that folder's own AGENTS.md / CLAUDE.md and follow it. One folder's
  rules (tgcloud module rules, Python tooling, …) don't apply to the others.
- Change only the folder of the bot you are working on, unless the task says otherwise.
- Run `npm` and `npx tgcloud` only from inside a bot's folder, never at the repository root. The
  tgcloud CLI acts on the nearest folder, from the current one upward, that contains `.tgcloud/`, so
  each tgcloud bot keeps its own `<folder>/.tgcloud/` and there must be no `.tgcloud/` at the root.

## Shared at the root

- `.github/workflows/`: `ci.yml` (tests for `todo_bot/`, `relay_bot/` and `wanger-music/`),
  `news.yml` (`wanger-news/`), `aegis-heartbeat.yml` (`aegis/`), `wanger-music-tick.yml`
  (`wanger-music/`).
- `.gitignore`: shared safety rules; every bot folder also has its own.
