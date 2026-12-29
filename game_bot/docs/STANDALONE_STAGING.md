# Standalone staging and release gates

Last updated: 2026-12-29

## Staging resources

- PostgreSQL provider: Neon
- Project: `wanger-game-staging`
- Project ID: `long-hill-56164603`
- Region: Frankfurt (`aws-eu-central-1`)
- PostgreSQL: 17
- Database: `wanger_game`
- Role: `wanger_game_app`
- Initial schema: provisioned on the default branch using additive `CREATE TABLE IF NOT EXISTS` statements.

The database is an isolated staging resource. It now includes the `migration_imports` idempotency ledger, indexes, and a `schema_migrations` record for `001_initial` (13 tables including the migration ledger and version table). The versioned PostgreSQL baseline is stored at `standalone/migrations/001_initial.sql`. The current standalone API still uses its SQLite adapter; no runtime connection has been made. **Do not point the running service at this PostgreSQL database until the PostgreSQL repository adapter, migrations, integration tests, and deployment configuration have landed.** No production data was copied and no Telegram database was modified.

The Neon account is on the Free plan. Spending-limit controls are not available on that plan; monitor usage and avoid provisioning unnecessary compute.

## Backup storage provisioned

- Neon Object Storage bucket: `wanger-game-backups`
- Access: private
- Region: Frankfurt (`eu-central-1`)
- Project: `wanger-game-staging`
- Free-plan allowance: 5 GB per project.

The bucket is currently empty and is **not yet connected** to the backup job. Neon Object Storage is in the same provider/project region and is not cross-region replication. It must not be treated as a completed backup system until the application has upload credentials or a secure presigned-upload flow, retention cleanup, and a successful restore drill.

## Implemented safeguards on the standalone branch

- Production startup now rejects non-canonical origins, relative/non-persistent database paths, missing email-provider settings, and partially configured Telegram migration secrets. A checked-in `.env.example` documents the required settings.

- Production startup rejects missing, non-HTTPS, non-canonical `APP_ORIGIN`.
- Cookie parsing ignores malformed cookie values instead of failing the request.
- Cookie-authenticated mutation requests require an `Origin` header and reject cross-site Fetch Metadata.
- Forwarded client IPs are trusted only when `TRUST_PROXY=true`; configure this only behind a proxy that overwrites the header.
- Room state and invite preparation require the authenticated user to occupy a seat.
- Room identifiers use cryptographically secure random generation.
- Expired and revoked sessions, verification/reset tokens, and old rate-limit buckets are periodically cleaned.
- SIGTERM/SIGINT close the HTTP server and database cleanly.
- Password-reset delivery failures no longer disclose whether an email address exists.

These are targeted safeguards, not a substitute for an independent security review.

## Remaining release gates

1. **PostgreSQL adapter:** the PostgreSQL 17 baseline schema is created and versioned in staging. Replace direct SQLite statements with a repository interface and a PostgreSQL implementation; keep the SQLite adapter for isolated tests if useful. Convert JSONB fields to/from the existing domain representation and add integration/concurrency tests before switching the runtime.
2. **Transactional correctness:** make room compare-and-set, game result recording, counters, and solo-game writes atomic. Add concurrency tests against PostgreSQL.
3. **Migrations:** add versioned, repeatable schema migrations and a tested rollback/forward-recovery procedure. Compare the provisioned Neon schema against the migration output before use.
4. **Account linking and migration:** signed Telegram identity linking and one-time HMAC-protected import of global stats and Codeword progress are implemented in the feature branch. Remaining: set `STANDALONE_APP_URL`, provision the owner-only migration key, add `TELEGRAM_BOT_TOKEN` and `MIGRATION_SECRET` to the standalone secret store, deploy the Telegram-side endpoints, then run a dry-run reconciliation and test with real linked accounts. Never merge by display name or username.
5. **Mail operations:** configure a verified sender and secret store; test delivery, expiry, replay prevention, and provider outages.
6. **Staging runtime:** configure a persistent staging web service, HTTPS origin, secrets (`APP_ORIGIN`, `RESEND_API_KEY`, `MAIL_FROM`, `TELEGRAM_BOT_TOKEN`, `MIGRATION_SECRET`), health checks, logs, and deploy previews. Do not use SQLite across multiple replicas.
7. **Backups:** an AES-256-GCM encrypted SQLite snapshot/restore utility with retention and integrity checks is implemented and covered by tests. Remaining: schedule it on the host, copy backups off-site, protect and escrow the encryption key, and pass a real restore drill before real users are accepted.
8. **Security and abuse testing:** auth/session, CSRF, room membership, invite authorization, Telegram proof tampering/replay, migration signature tampering/replay, reset/verification token replay, session revocation, and 25-way concurrent room-polling tests now run in CI. Dependency audit is clean. Remaining: broader malformed-input and rate-limit fuzzing, independent review, and external penetration testing.
9. **Product QA:** run the browser suite with Chromium, test mobile Safari/Chrome, keyboard accessibility, reduced motion, RTL, and all four locales.
10. **Load and operations:** a 25-request concurrent polling regression check is implemented. Remaining: sustained load/concurrent-move benchmarks, set resource limits/alerts, and document incident response and rollback.
11. **Cutover:** retain Telegram as a rollback path until staging parity and user-data reconciliation are signed off. Production deployment, live migration, merge, and Telegram shutdown require a separate explicit release decision.

## Current release status

The product is not yet production-ready. The staging database exists, but the standalone service is not connected to it. The PR remains a draft. No production deploy, merge, live database migration, or user-data import has been performed.
