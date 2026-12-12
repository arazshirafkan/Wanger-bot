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
