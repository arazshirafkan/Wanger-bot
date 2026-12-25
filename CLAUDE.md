# CLAUDE.md

@AGENTS.md

The rules above apply to every session in this repository. The ones that keep the live bots and `main`
the same, in short:

- **Start from the latest `origin/main`.** Continuing an older branch or session, or about to call a pull request
  ready? Run `node scripts/sync-main.mjs` (merges `origin/main`, fixes the usual conflicts, updates the core
  copies), then the tests. Never leave a red check unexplained.
- **Deploy only code that contains `origin/main`, is committed and is pushed.** `scripts/deploy-guard.mjs`
  enforces it in every bot's `npm run deploy` and `scripts/tg.mjs push` / `deploy`; never deploy with a bare
  `npx tgcloud push`. Prefer the bot's GitHub workflow from `main` (`CHECK_ONLY`, then `DEPLOY_<BOT>`).
- **After a deploy from a branch, open its pull request to `main` at once.**
- **Compare the live bot with your code before a deploy.** Live code that isn't in `main` (another
  session's deploy) is brought into `main` before anything else is deployed for that bot.
- **A red "Live bots vs main" run** (`live-drift.yml`, daily) means a bot runs code `main` never had: bring that
  code into `main` first, as above.
- **A new bot is started only with `node scripts/new-bot.mjs`** and built on the shared core (`core/`): never copy
  another bot's folder, never edit a bot's `tgcloud/lib/core/` or `test/core/` (change `core/`, then run
  `node scripts/core-sync.mjs`), and `node scripts/check-bots.mjs` must pass ("New bots" in `AGENTS.md`). Every
  bot runs as three copies (three tokens, `bot.json` "instances") and every text exists in all 13 languages.
