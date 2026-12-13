# Architecture

## Shape

A **modular monolith** (Wanger Core) plus **independent product services**.

```
Users ── Telegram ── Wanger Hub Bot (Phase 2) ──┐
                └─── Mini App (Phase 9) ────────┤
                                                 ▼
                          Wanger Core API (FastAPI)  ── PostgreSQL (source of truth)
                          app/modules/*              ── Redis (cache, rate limits, queues — never truth)
                                                 ▲
                         authenticated HTTPS only │
              Wanger Security · Wanger Music · other products (own code, own data)
```

Products never read the Hub database and the Hub never contains a product's implementation.

## Code layout

| Path | Role |
|---|---|
| `app/main.py` | application factory: settings check, logging, middleware, error handlers, routers |
| `app/core/` | config, structured logging with redaction, error format, request ids, ids (UUIDv7), Redis client |
| `app/db/` | declarative base (naming convention, timestamptz), async session, Alembic migrations |
| `app/api/` | HTTP surfaces: health; from Phase 1 `v1/service/*` (product services), later `v1/admin/*`, `v1/me/*` |
| `app/modules/<module>/` | `models.py`, `schemas.py`, `service.py`, `router.py` — created when its phase starts |
| `app/workers/` | arq tasks and cron (from Phase 1) |

## Modules (Phase 1)

| Module | Owns | Used by others through |
|---|---|---|
| `identity` | `users` | upsert by Telegram id, locale resolution, status, anonymization |
| `products` | `products` | catalog reads, availability, operational status / maintenance writes |
| `plans` | `plans`, `features`, `plan_features` | plan resolution, feature lookup, value validation, upgrade suggestions |
| `entitlements` | `entitlement_overrides`, `usage_logs`, `usage_counters` | `check`, `record_usage`, `grant_override` |
| `services` | `service_identities`, `service_status` | authentication, rotation, heartbeats, the sweeper, product status aggregation |
| `admin` | `user_roles` | `grant`, `revoke`, `has_role`, bootstrap |
| `audit` | `audit_logs` (append-only, trigger-enforced) | `record` |

Entitlements are computed on every check (`user → plan → plan value or default → override → usage`); nothing about a
decision is stored except usage. The worker (`app/workers`, arq) runs the heartbeat sweeper every minute.

## Module boundaries

- Each module owns its tables. Other modules call its **service layer**, never its tables or ORM models.
- Routers translate HTTP to service calls and own the unit of work (commit before the response, ADR-004).
- Bot handlers (Phase 2) call the same service layer, never the HTTP API of their own process.

## Cross-cutting

- **Errors:** one JSON format with a stable `code` (see API_CONTRACT.md); unexpected errors are a generic 500.
- **Request ids:** `X-Request-ID` accepted or generated, bound to every log line, echoed in responses and errors.
- **Logging:** structlog; JSON in production; a redaction processor removes secrets by key and by value pattern.
- **Time:** `timestamptz`, UTC.
- **IDs:** UUIDv7 internally (ADR-003); Telegram ids are `BIGINT`.

## Scaling path

Split a module into its own service only for a concrete reason (independent scaling, a different runtime, an
isolation requirement), recorded in DECISIONS.md. Module boundaries above keep that a move, not a rewrite.
