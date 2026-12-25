# Plan and status

## Implementation assessment (2026-12-12, before Phase 0)

**What exists.** This repository (`imkiimiw/Kimia`) is a monorepo of Wanger products: nine Telegram Serverless
(tgcloud, JavaScript) bots, the Python `wanger-news` pipeline, and `mother_bot/` — a tgcloud "mother bot" already
deployed that covers part of this vision (catalog, support tickets with triage, status board, opt-in news, club
codes, moderation) with child bots linked through a private Telegram channel. There was no Wanger Hub code.

**Tooling.** Python 3.12 (also 3.11/3.13) with uv 0.11; Docker 29 (daemon started for this work), PostgreSQL 16
and Redis 7 images; GitHub Actions already used by the repository.

**What is missing.** Everything in the Hub spec: the FastAPI service, its database, Service API, worker, bot,
docs and CI.

**Risks and contradictions (decisions in DECISIONS.md):**

1. *Two hubs.* `mother_bot` (tgcloud) and Wanger Hub overlap. The Hub does not touch `mother_bot`; the owner decides
   when the Hub bot (Phase 2) replaces it (ADR-009).
2. *Catalog vs. real bots.* The spec's eleven slugs don't match today's bots one to one (Aegis ≈ security, Shadow ≈
   najva, Chaos ≈ meme, Converter ≈ file_utility?; media/X downloaders, todo, movie, motion and news are not in the
   list). The seed uses the spec's list; the owner confirms the mapping (ADR-010).
3. *Products are JavaScript on tgcloud.* They can call the Hub over HTTPS (`fetch` exists there) but have no
   secret store, and the Phase 8 `wanger_sdk` is Python. A small JavaScript client for tgcloud products will be
   needed next to the Python SDK (ADR-011, decided in Phase 8).
4. *Hub bot token.* aiogram's webhook needs a bot whose webhook tgcloud doesn't manage — a new bot or one with
   Serverless switched off (Phase 2).
5. *Repository layout.* The spec describes its own repository; this session can only write to `imkiimiw/Kimia`, so
   the Hub is the self-contained folder `wanger-hub/` and its workflow lives in the repository root (ADR-001).
6. *Render cost.* The arq worker (heartbeat sweeper, expiries) needs a Render background worker, which is not on
   the free plan (DEPLOYMENT.md).

## Phases

| Phase | Scope | State |
|---|---|---|
| 0 Foundation | repo, config, logging + redaction, errors, request ids, DB session, Alembic, docker-compose, CI, tests, /healthz /readyz, docs | ✅ done |
| 1 Core | users, products, plans, features, entitlements, overrides, usage, service identities, heartbeat + sweeper, roles, audit | ✅ done — waiting for the owner's review |
| 2 Hub Bot | aiogram, /start + deep links, catalog, My Plan, My Account, Help, fa/en | — |
| 3 Wanger Desk – Support | tickets, routing, staff replies | — |
| 4 Feedback | ideas, statuses, followers, votes | — |
| 5 Service Requests | capabilities, jobs, leases, quotas | — |
| 6 Payments | Telegram Stars, subscriptions, refunds | — |
| 7 Admin | dashboards, management, audit views | — |
| 8 Integrations | reference service, SDK, first product | — |
| 9 Mini App | React/TS | — |

## Phase 1 summary

Service API live (`users/sync`, `entitlements/check`, `usage`, `heartbeat`), scoped hashed service tokens with
rotation, sliding-window rate limits, heartbeat sweeper in the arq worker, roles with product scope, append-only audit,
idempotent seed of the spec's catalog. 72 tests on real PostgreSQL + Redis; coverage 96 % (modules ≥ 94 %). Verified
end to end with `docker compose` (seed → create_service → curl the Service API).

## Next

Phase 2 (Hub bot) after the owner's review. Needed from the owner: a bot token for the Hub bot that tgcloud does not
manage, and confirmation of the catalog mapping (risk 2 above).

## Known issues

- Admin changes are possible only through scripts until Phase 7 (ADR-024).
- Status changes are not yet pushed to admins (notifications module).
