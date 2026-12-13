# Decisions

Short records: context → decision → why → alternatives.

### ADR-001 — The Hub lives in `wanger-hub/` of the existing monorepo
- **Context:** the spec describes a dedicated repository; this work can only write to `imkiimiw/Kimia`.
- **Decision:** a self-contained `wanger-hub/` folder (own pyproject, lockfile, Dockerfile, compose, docs). Its CI
  workflow is `.github/workflows/wanger-hub.yml` in the repository root, filtered to `wanger-hub/**`, because GitHub
  reads workflows only from the root.
- **Why:** nothing outside the folder depends on it, so it can be moved to its own repository with `git subtree split`.
- **Alternatives:** a new repository (not possible here).

### ADR-002 — SQLAlchemy 2.1
- **Context:** the spec says SQLAlchemy 2.0; the resolver picked 2.1, which keeps the 2.0 API.
- **Decision:** accept 2.1 (`sqlalchemy[asyncio]>=2.0.35` in pyproject, exact version in `uv.lock`).
- **Alternatives:** pin `<2.1` — no benefit found.

### ADR-003 — UUIDv7 generated in the application
- **Context:** internal ids are UUIDv7; Python 3.12 has no `uuid.uuid7` and no extra dependency is allowed.
- **Decision:** `app.core.ids.uuid7()` implements RFC 9562 §5.7 (48-bit ms timestamp, version, variant, 74 random bits).
- **Why:** time-ordered keys keep B-tree indexes compact; generated in Python so inserts can return ids without a round trip.

### ADR-004 — Routers own the unit of work
- **Context:** a client must never see success for a change that later fails to commit.
- **Decision:** services never commit; each router commits explicitly before returning. The session dependency only
  rolls back on error and closes.
- **Alternatives:** commit in the dependency's teardown — its timing relative to the response is framework-version specific.

### ADR-005 — Tests on real PostgreSQL and Redis, isolated by name
- **Decision:** tests use the compose services (CI: service containers): database `wanger_test`, Redis db 15. The
  harness refuses a database whose name doesn't end in `_test`. Migrations run once per session; tables are
  truncated and Redis flushed after every test. A test downgrades to base, upgrades again and checks that the models
  equal the migrated schema (`compare_metadata`).

### ADR-006 — No empty baseline migration
- **Decision:** Phase 0 has no tables, so no revision; the first migration comes with Phase 1's tables. The
  upgrade/downgrade pipeline (CLI, CI step, tests) already runs in Phase 0.

### ADR-007 — Optional build-time CA in the Dockerfile
- **Context:** builds behind a TLS-inspecting proxy need its CA to download packages.
- **Decision:** a BuildKit secret `build_ca` (`required=false`) is used only when present. Normal builds (Render,
  CI) don't pass it; nothing is written into the image.

### ADR-008 — Settings: development defaults, production must be explicit
- **Decision:** `DATABASE_URL` / `REDIS_URL` fall back to the compose services outside production; in production the
  app refuses to start without them or with `DEBUG=true`. Settings for later phases are added with those phases
  (`.env.example` lists them with their phase).

### ADR-009 — `mother_bot` stays untouched
- **Context:** `mother_bot/` (tgcloud, deployed) overlaps with the Hub.
- **Decision:** the Hub neither imports nor changes it. Replacing it is the owner's call once the Hub bot works.

### ADR-010 — Seed the spec's catalog
- **Decision:** the eleven products of the spec, lifecycle `planned`, operational `unknown`, via an idempotent seed.
  The mapping to existing bots (and missing ones) is listed in PLAN.md for the owner to confirm.

### ADR-011 — Client libraries for tgcloud products (open until Phase 8)
- **Context:** most products run on Telegram Serverless (JavaScript, no environment variables).
- **Decision:** decided in Phase 8: likely a small JS client next to `wanger_sdk`, with the service token stored in
  the product's own database by its owner.

## Phase 1

### ADR-012 — Status and type columns are VARCHAR + CHECK, not PostgreSQL enums
- **Why:** adding a value is a one-line constraint change in a migration (enum changes can't run in a transaction
  block on all versions and are awkward to downgrade). Same safety at write time.

### ADR-013 — Localized catalog fields as `name_fa`/`name_en` (and `description_*`) columns
- **Why:** two locales only; typed, queryable, simple to validate. A translations JSON column would make each read
  and admin form more complex. Revisit if a third locale is planned.

### ADR-014 — `usage_counters` table (not in the spec's Phase 1 list)
- **Context:** quota consumption must be atomic under concurrency (§9).
- **Decision:** one row per (user, feature, period start) with a conditional UPSERT
  (`… DO UPDATE SET used = used + q WHERE used + q <= limit RETURNING used`). PostgreSQL locks the row, so concurrent
  requests see each other's increments; no request can take the last unit twice. `usage_logs` stays the audit trail.
- **Alternatives:** advisory locks + `SUM(usage_logs)` (more locking, slower as logs grow).

### ADR-015 — What can be consumed, and what `quantity` means
- **Decision:** only `int` features with a `daily`/`monthly` reset are quotas (consumable, counted). An `int` feature
  without a reset is a limit: `quantity` is the total the product wants to have (e.g. groups after adding one) and is
  compared with the value; the Hub doesn't count it. `bool`/`enum` features are never consumed (usage may be reported).

### ADR-016 — Plan resolution before subscriptions exist
- **Context:** §9 resolves "active subscription (or FREE)", but subscriptions arrive in Phase 6 and empty tables are
  not allowed (§0.6).
- **Decision:** `plans.resolve_plan` returns FREE until Phase 6 adds the subscription lookup there. Admin overrides work
  now. `SUBSCRIPTION_REQUIRED` comes from `products.minimum_plan_id`; `SUBSCRIPTION_EXPIRED` waits for Phase 6.

### ADR-017 — A cross-product feature check is an error, not a decision
- **Decision:** `403 FEATURE_FORBIDDEN` (the spec says "rejected"). A missing feature is the decision `UNKNOWN_FEATURE`.

### ADR-018 — Entitlement responses always have every field
- **Decision:** absent values are `null`, so clients parse one shape. `cache_ttl_seconds`: the setting (300) for plan
  decisions, `0` for quota answers (only `consume` is authoritative) and `USER_NOT_FOUND` (the product syncs the user).
  `grace_period_seconds` is per feature (`features.grace_period_seconds`) for the outage rules of §20.

### ADR-019 — Service token format and storage
- **Decision:** `wgs_` + `secrets.token_urlsafe(32)`; SHA-256 hex stored (no salt/KDF needed for 256-bit random tokens);
  `token_prefix` for identification; rotation overlap through `previous_token_hash` + `previous_token_expires_at`;
  `last_used_at` written at most once a minute per identity.

### ADR-020 — Rate limiting
- **Decision:** a Redis sliding-window log in one Lua script per check. Per service id after authentication; failed
  authentications per client address (checked before authenticating, counted on failure). If Redis is unreachable the
  limiter fails open and logs it — the Service API stays available and the database remains the source of truth.

### ADR-021 — Product operational status
- **Decision:** computed from the product's active services: `unknown` without any heartbeat, the common status when
  all agree, `degraded` when they differ. `products.maintenance_mode` (admins) overrides it. Every change is an audit
  entry (`SERVICE_STATUS_CHANGED`, `PRODUCT_STATUS_CHANGED`) instead of a separate history table. Notifying admins of
  changes comes with the notifications module.

### ADR-022 — Audit logs are append-only in the database
- **Decision:** a trigger raises on `UPDATE`/`DELETE` of `audit_logs`. `TRUNCATE` (owner-only, used by the test harness)
  is not blocked.

### ADR-023 — The seed never overwrites
- **Decision:** products, plans, features and plan values are inserted only when missing (`ON CONFLICT DO NOTHING`), so
  re-running the seed can't undo an admin's change. Seeded limits are initial data for the owner to adjust.

### ADR-024 — Admin operations before the admin interface
- **Context:** roles and audit are Phase 1; the admin API/bot is Phase 7.
- **Decision:** admin actions exist in the service layer (authorized and audited) and are reachable through scripts:
  `create_admin`, `create_service`, `rotate_service_token`, `set_maintenance` (the spec listed only some of them).

### ADR-025 — Deleting a user
- **Decision:** anonymize: clear personal fields, status `deleted`, Telegram id replaced by a unique negative placeholder
  so the person can't be matched again and a returning user starts fresh. The row keeps referential integrity.

### ADR-026 — No Hub-side Redis cache yet
- **Decision:** entitlement and catalog reads are indexed single-row queries; a Redis cache would add invalidation
  without a measured need. Products cache answers for `cache_ttl_seconds`. The bot's catalog cache comes with Phase 2.

### ADR-027 — arq and redis-py 5
- **Context:** arq requires redis-py `< 6`, so the lock resolves redis 5.3 (async API unchanged).
- **Decision:** accept it; arq's queue name is prefixed by environment (`wanger:<env>:arq:queue`).

### ADR-028 — Coverage measures greenlets
- **Decision:** `concurrency = ["thread", "greenlet"]`: SQLAlchemy's async engine runs code inside greenlets, which
  coverage otherwise reports as unexecuted.

## Repository layout

### ADR-029 — The Hub moves to `mother_bot/hub/`
- **Context:** the owner treats the mother bot, the Hub and the ecosystem spec as one product, and wants them in
  one folder (2026-12-14). This is a structural move only; the two designs (the mother bot's private hub channel
  and the Hub's HTTPS Service API) are not merged here.
- **Decision:** `wanger-hub/` becomes `mother_bot/hub/`, next to `mother_bot/bot/` (the tgcloud mother bot) and
  `mother_bot/docs/WANGER_ECOSYSTEM.md`. Nothing inside the Hub changes except paths in docs. `docker-compose.yml`
  pins `name: wanger-hub`, so containers and the `pgdata` volume keep their old names. The CI workflow keeps its
  file name (`.github/workflows/wanger-hub.yml`) and now filters on `mother_bot/hub/**`. A Render service built
  from this code needs the root directory `mother_bot/hub` (ADR-001's `wanger-hub/` is superseded).
