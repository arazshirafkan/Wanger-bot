# API contract

Base path: `/api/v1`. Surfaces: `/api/v1/service/*` (product services — **live since Phase 1**), `/api/v1/admin/*`
(admins, Phase 7), `/api/v1/me/*` (end users, Phase 9). OpenAPI: `/openapi.json` (interactive `/docs` outside production).

## Health

| Endpoint | Meaning |
|---|---|
| `GET /healthz` | the process answers: `200 {"status":"ok"}` |
| `GET /readyz` | PostgreSQL and Redis reachable: `200 {"status":"ready","checks":{...}}`, else `503` with the failing check |

## Service authentication

Every `/api/v1/service/*` call carries

```
Authorization: Bearer wgs_…              (the service token, shown once when created or rotated)
X-Wanger-Service-Id: wanger-music        (the service identity)
```

| Situation | Response |
|---|---|
| missing/unknown/wrong/revoked credentials | `401 SERVICE_AUTH_FAILED` |
| the identity lacks the endpoint's scope | `403 SCOPE_MISSING` (`details.scope`) |
| too many failed attempts from the client address (`RATE_LIMIT_FAILED_AUTH`, default 10 per 5 min) | `429 RATE_LIMITED` + `Retry-After` |
| over the per-service limit (`RATE_LIMIT_SERVICE`, default 600 per minute) | `429 RATE_LIMITED` + `Retry-After` |

Scopes: `users:sync`, `entitlements:check`, `usage:write`, `heartbeat:write` (later phases add `jobs:*`, `tickets:create`).
The product of a request is the authenticated service's product — never a body field.

## Endpoints

### `POST /service/users/sync` (`users:sync`)
Upsert by Telegram id; profile fields are refreshed. Usernames are display data, never identity.
```json
{ "telegram_user_id": 123456789, "username": "ali", "first_name": "Ali", "last_name": null, "language_code": "fa" }
→ { "id": "0192…", "telegram_user_id": 123456789, "status": "active", "locale": "fa" }
```

### `POST /service/entitlements/check` (`entitlements:check`)
```json
{ "telegram_user_id": 123456789, "feature": "security.advanced_antispam", "quantity": 1 }
```
Response (every field is always present; `null` when it doesn't apply):
```json
{ "allowed": false, "reason": "FEATURE_NOT_AVAILABLE", "plan": "FREE", "value": false, "remaining": null,
  "resets_at": null, "upgrade_to": "PLUS", "cache_ttl_seconds": 300, "grace_period_seconds": 86400 }
```

How `quantity` and `value` work, by feature type:

| Feature type | `value` | `allowed` when |
|---|---|---|
| `bool` | true / false | value is true |
| `enum` | the user's value (e.g. `"320"`) | always (the product applies the value) |
| `int`, no reset (a limit, e.g. `security.max_groups`) | the limit, `-1` = unlimited | `quantity` (the total the product wants, e.g. groups after adding one) ≤ limit |
| `int`, daily/monthly reset (a quota, e.g. `music.daily_plays`) | the quota, `-1` = unlimited | `remaining ≥ quantity`; `remaining` and `resets_at` (UTC period end) are set |

Reasons: `USER_NOT_FOUND` (sync the user first), `USER_BLOCKED`, `SUBSCRIPTION_REQUIRED` (the product has a minimum
plan), `PLAN_LIMIT_REACHED`, `FEATURE_NOT_AVAILABLE`, `PRODUCT_UNAVAILABLE` (retired), `UNKNOWN_FEATURE`.
`SUBSCRIPTION_EXPIRED` arrives with subscriptions (Phase 6). `upgrade_to` is the cheapest active plan that would allow
the request (`null` if none). A feature of another product → `403 FEATURE_FORBIDDEN`.

Caching: trust an answer for `cache_ttl_seconds` (default 300). Quota answers and `USER_NOT_FOUND` have `0` — for
quotas only `consume` is authoritative. While the Hub is unreachable a product may keep the last answer for
`grace_period_seconds` (per feature) — see the failure-isolation rules (SDK, Phase 8).

### `POST /service/usage` (`usage:write`)
```json
{ "telegram_user_id": 123456789, "feature": "music.daily_plays", "quantity": 1, "consume": true,
  "idempotency_key": "play-8f2c1e" }
→ { "recorded": true, "replayed": false, "allowed": true, "reason": null, "plan": "FREE", "remaining": 19,
    "resets_at": "2026-12-13T00:00:00Z", "upgrade_to": null }
```
- **Idempotency** (required): `idempotency_key` in the body or the `Idempotency-Key` header (8–128 of `A–Z a–z 0–9 . _ : -`;
  both present must match → else `400 IDEMPOTENCY_KEY_MISMATCH`; neither → `400 IDEMPOTENCY_KEY_REQUIRED`). Keys are
  unique per service identity. The same key again returns the original result with `"replayed": true` and counts
  nothing; the same key with a different request → `409 IDEMPOTENCY_KEY_REUSED`. A denied consume stores nothing, so a
  retry is evaluated again.
- `consume: true` — check and count atomically: two concurrent requests can never both take the last unit. Only quota
  features can be consumed (`400 FEATURE_NOT_CONSUMABLE` otherwise). Denied → `"allowed": false, "recorded": false`,
  `PLAN_LIMIT_REACHED` with `remaining` and `upgrade_to`.
- `consume: false` — report usage that already happened (e.g. buffered during an outage): always counted, even past
  the limit. Any feature can be reported; only quota features keep a counter.

### `POST /service/heartbeat` (`heartbeat:write`)
```json
{ "status": "online", "version": "1.0.0", "details": { "queue_depth": 3 } }
→ { "status": "online", "product_status": "online", "server_time": "2026-12-12T20:31:01Z" }
```
`status`: `online | degraded | maintenance | offline`. `details`: a flat object, ≤ 20 keys, scalar values, ≤ 2 KB. The
service id comes from authentication. A service silent for `HEARTBEAT_DEGRADED_AFTER_SECONDS` (120) becomes `degraded`,
after `HEARTBEAT_OFFLINE_AFTER_SECONDS` (600) `offline`. A product is `unknown` until its first heartbeat, then the common
status of its services (`degraded` when they differ); admin maintenance mode overrides it.

## Errors

```json
{ "error": { "code": "TICKET_NOT_FOUND", "message": "Ticket not found", "request_id": "…", "details": {} } }
```

- `code` is stable and machine-readable; clients localize from it. `message` is short English for developers.
- `422 VALIDATION_ERROR` lists the problems in `details.errors` (`loc`, `msg`, `type`).
- `500 INTERNAL_ERROR` never carries internal details; use `request_id` to find the log line.

## Request ids

Send `X-Request-ID` (8–128 characters of `A–Z a–z 0–9 . _ : -`) to correlate; otherwise one is generated. It is
returned in the `X-Request-ID` header and in error bodies, and stored on audit entries.

## Versioning

Additive changes (new fields, endpoints, error codes, reasons) stay in `v1`; clients must ignore unknown fields and
treat unknown reasons as "denied". Breaking changes go to `v2` with an overlap period.
