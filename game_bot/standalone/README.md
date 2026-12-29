# Wanger Game — standalone service

This service is the first independently hosted runtime for Wanger Game. It is not a production cutover of the Telegram Mini App. The existing Telegram deployment remains available while the standalone service is validated.

## Included in this implementation

- Native Node.js HTTP service; no runtime npm dependency for the API.
- Node.js 22.13+ built-in SQLite storage, using WAL and foreign keys.
- Email/password accounts, email verification, password reset, HttpOnly sessions, session revocation and password hashing with scrypt.
- Optional Telegram identity linking and signed history import: validates raw Telegram Web App init data with the bot token, requires a verified standalone session, enforces one-to-one identity mapping, verifies an HMAC-signed export, and imports global game stats plus Codeword progress once.
- Rate limits for authentication and authenticated API requests.
- Server-authoritative room engine for all eight room games, reusing the existing pure game rules.
- Codeword server-side word checking and Fusion seed/replay scoring.
- Profile stats, global leaderboard, canonical room invite links, and browser-native sharing.
- Vite client served by the same origin in production; Vite proxies `/api` to localhost:8787 in development.

## Local development

Requirements: Node.js 22.13 or newer.

Terminal 1:

```sh
npm ci
npm run dev:api
```

Terminal 2:

```sh
npm run dev
```

Open the Vite URL. API calls are proxied to `http://127.0.0.1:8787`.

Email registration requires a Resend API key and a verified sender:

```sh
RESEND_API_KEY=... MAIL_FROM="Wanger Game <accounts@example.com>" APP_ORIGIN="http://localhost:5173" npm run dev:api
```

For local testing without an email provider, the current registration flow intentionally refuses to create an account. Do not bypass email verification by inserting a session or setting `email_verified_at` manually outside isolated tests.

## Container deployment

Build from the `game_bot/` directory:

```sh
docker build -t wanger-game .
docker run --rm -p 8787:8787 \
  -e APP_ORIGIN=https://games.example.com \
  -e RESEND_API_KEY=... \
  -e MAIL_FROM="Wanger Game <accounts@example.com>" \
  -v wanger-game-data:/data \
  wanger-game
```

**A persistent volume mounted at `/data` is mandatory.** The SQLite database must not live on an ephemeral container filesystem. Run one application instance only; this initial SQLite adapter is not a horizontally scaled database. Back up the database file and test restoration before accepting real accounts. For a multi-instance deployment, replace the repository adapter with managed PostgreSQL and a shared rate-limit/session store before scaling out.

Required environment:
- `APP_ORIGIN`: exact public origin, no trailing slash, e.g. `https://games.example.com`.
- `RESEND_API_KEY`: secret used only by the server to send verification and reset emails.
- `TELEGRAM_BOT_TOKEN`: the same bot token used by the Telegram deployment; required only for cryptographic Telegram account linking. Store it only in the staging/production secret manager, never in Git or frontend code.
- `MIGRATION_SECRET`: 64-character secret provisioned by the owner-only Telegram `migrationKey` endpoint and copied from Settings; required for signed history import. Keep it private and use the exact same value in the standalone secret store.
- `MAIL_FROM`: verified Resend sender.
- `GAME_DB_PATH`: persistent database file path; default `/data/wanger-game.sqlite`.
- `PORT`: listening port; default `8787`.
- `TRUST_PROXY=true`: optional; enable only when the trusted reverse proxy overwrites `X-Forwarded-For`. Otherwise the service deliberately uses the direct socket address for rate limits.

### Read-only load benchmark

After staging is deployed, create a test account and a room, then run a read-only polling benchmark. It never submits moves or changes game state:

```sh
LOAD_API_ORIGIN=https://staging.example.com \
LOAD_SESSION_COOKIE='wanger_session=[test-session-cookie]' \
LOAD_ROOM_ID=[test-room-id] \
LOAD_REQUESTS=1000 LOAD_CONCURRENCY=25 \
npm run load:standalone
```

The report includes throughput and p50/p95/p99 latency. Use only a staging room and a dedicated test session. Do not expose the session cookie in shell history or CI logs.

### Production environment

Start from [`.env.example`](./.env.example). Production startup deliberately refuses incomplete configuration:

- `APP_ORIGIN`: canonical public HTTPS origin, with no trailing slash.
- `GAME_DB_PATH`: absolute path on a persistent volume. The current SQLite runtime is single-instance only; do not attach multiple replicas to the same file.
- `RESEND_API_KEY` and `MAIL_FROM`: required for account verification and password-reset email.
- `TELEGRAM_BOT_TOKEN` and `MIGRATION_SECRET`: set both, or neither. Both are required for Telegram identity linking and signed history import.
- `TRUST_PROXY=true`: only behind a trusted reverse proxy that overwrites `X-Forwarded-For`.

The production guard checks configuration, not the actual persistence guarantees of the hosting provider. Verify the mounted volume and restore process before accepting users.

### Encrypted local backups

Set `BACKUP_ENCRYPTION_KEY` to a separate 32-byte key encoded as 64 hexadecimal characters. Keep it outside the database volume and never commit it. The backup utility creates AES-256-GCM encrypted snapshots, writes them atomically, and prunes old local backups:

```sh
BACKUP_ENCRYPTION_KEY=[64-hex-character-secret] BACKUP_KEEP=14 npm run backup:standalone
```

Restore into a new path first (do not overwrite the live database until the restored copy has been checked):

```sh
BACKUP_ENCRYPTION_KEY=[same-secret] node standalone/restore.mjs /data/backups/backup.sqlite.enc /data/restore-check.sqlite
```

This is an encrypted local backup mechanism, not yet off-site backup automation. Schedule it with the host's supported scheduler, copy encrypted files to a separate storage provider, and perform a restore drill. Losing the encryption key makes backups unrecoverable.

Never commit secrets or a production database. Use HTTPS at the reverse proxy. Restrict access to the database volume and backups. Monitor disk space and test backup restoration. The current service does not yet include a production email domain setup, managed PostgreSQL, distributed realtime, off-site backup automation, or deployment automation.

## API surface

- `POST /api/auth/register`, `/api/auth/verify`, `/api/auth/login`, `/api/auth/logout`
- `POST /api/auth/forgot-password`, `/api/auth/reset-password`, `/api/auth/link-telegram`, `/api/auth/import-telegram`
- `POST /api/boot`, `/api/profile`, `/api/leaderboard`, `/api/setLanguage`
- `POST /api/createRoom`, `/api/joinRoom`, `/api/getState`, `/api/move`, `/api/roomAction`, `/api/prepareInvite`
- `POST /api/codeword`, `/api/fusion`
- `GET /api/health`

All gameplay state and outcomes are server-authoritative. Room updates preserve optimistic version checks. Client-supplied scores are never accepted.

## Current limitations and release gates

- The SQLite backend is a single-instance foundation, not yet a horizontally scalable production datastore.
- Telegram identity linking and one-time signed history import are implemented. They require the standalone HTTPS URL in `tgcloud/lib/config.js` as `STANDALONE_APP_URL`, `TELEGRAM_BOT_TOKEN` in the standalone secret store, and the owner-provisioned `MIGRATION_SECRET` copied into that store. The `/connect` bot command opens the standalone app inside Telegram with `standalone=1`; users sign in, link their Telegram identity, then import their own global stats and Codeword progress from Settings. The import is one-time per Telegram identity and does not import ephemeral rooms or overwrite an existing Codeword row. The bot-side endpoints and config change must be deployed to Telegram before this workflow is live.
- Telegram-specific inline mode, forced channel membership, broadcast, Telegram chat leaderboards and Bot API notifications remain Telegram-only features.
- WebSocket/SSE is not implemented; room synchronization currently uses the existing versioned polling model.
- Production deployment, live user migration, data cutover and removal of the Telegram service have not been performed.
- Before public release: execute CI, browser tests, auth abuse tests, concurrency/load tests, backup/restore drills, security review, accessibility and RTL checks on real devices, then deploy to a persistent staging environment.
