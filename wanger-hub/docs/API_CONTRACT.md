# API contract

Base path for versioned APIs: `/api/v1`. Surfaces: `/api/v1/service/*` (product services, from Phase 1),
`/api/v1/admin/*` (admins, Phase 7), `/api/v1/me/*` (end users, Phase 9). OpenAPI: `/openapi.json`
(interactive docs at `/docs` outside production).

## Health

| Endpoint | Meaning |
|---|---|
| `GET /healthz` | the process answers: `200 {"status":"ok"}` |
| `GET /readyz` | PostgreSQL and Redis reachable: `200 {"status":"ready","checks":{...}}`, else `503` with the failing check |

## Errors

Every error has the same shape:

```json
{ "error": { "code": "TICKET_NOT_FOUND", "message": "Ticket not found", "request_id": "…", "details": {} } }
```

- `code` is stable and machine-readable; clients localize from it. `message` is short English for developers.
- `422 VALIDATION_ERROR` lists the problems in `details.errors` (`loc`, `msg`, `type`).
- `500 INTERNAL_ERROR` never carries internal details; use `request_id` to find the log line.

## Request ids

Send `X-Request-ID` (8–128 characters of `A–Z a–z 0–9 . _ : -`) to correlate; otherwise one is generated. It is
returned in the `X-Request-ID` response header and in error bodies.

## Versioning

Additive changes (new fields, endpoints, error codes) stay in `v1`; clients must ignore unknown fields. Breaking
changes go to `v2` with an overlap period.
