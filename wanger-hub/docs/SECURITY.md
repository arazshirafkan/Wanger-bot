# Security

## Secrets

- Only from the environment (Render environment / secret files). Never in code, `.env.example`, logs or commits.
- Production refuses to start with `DEBUG=true` or without `DATABASE_URL` / `REDIS_URL`.
- Logs pass a redaction processor: keys such as `authorization`, `password`, `secret`, `token`, `api_key`, `dsn` are
  replaced, and values matching bearer tokens, Telegram bot tokens, Wanger service tokens (`wgs_…`) or URLs with
  credentials are masked — also in standard-library log records (uvicorn, SQLAlchemy). Tested.
- Errors returned to clients never contain stack traces or exception text.

## Threat model (summary)

| Threat | Control |
|---|---|
| Leaked secrets via logs or errors | redaction processor; generic 500 |
| A product reading another product's data | products have no database access; Service API scoped by service identity |
| Forged identity, plan, price or role from a client | never trusted; resolved server-side |
| SQL injection | ORM / bound parameters only |
| Abuse / brute force | Redis sliding-window limits per service and for failed auth (fail open if Redis is down) |

## Incident: a leaked token

1. Rotate it (service token: `python -m scripts.rotate_service_token --service-id … --overlap-seconds 0`; bot token: @BotFather → revoke, then update
   the environment and redeploy).
2. Check `audit_logs` and logs (by `request_id` / service id) for use during the exposure window.
3. Record the incident and the follow-up in `docs/PLAN.md` → Known issues.

## Service authentication

- One identity per service (`service_identities`), never shared. Tokens: `wgs_` + 32 random bytes (url-safe), shown
  once by `scripts/create_service.py` / `scripts/rotate_service_token.py`, stored as SHA-256 only (high-entropy tokens
  don't need a slow hash). The 8 characters after `wgs_` (`token_prefix`) identify a token in logs and the database.
- Comparison is constant-time; an unknown service id costs the same work as a wrong token.
- Scopes per identity; each endpoint requires its own scope (`403 SCOPE_MISSING`).
- Rotation with an overlap window: the previous token keeps working until `previous_token_expires_at` (default 1 h,
  `--overlap-seconds 0` stops it at once). Revocation disables the identity immediately.
- Failed authentications are counted per client address and rejected with `429` past the limit; they are logged with
  the claimed service id and address, never the token.
- A service can only read and write its own product's features (`403 FEATURE_FORBIDDEN`), and only sees a user's
  entitlement decision — never other users or other products.

## Roles

`user_roles`: `SUPER_ADMIN` (global, `product_id` NULL), `PRODUCT_ADMIN` and `SUPPORT_AGENT` (one product each). The
database enforces the scope rule (check constraint + partial unique indexes); `admin.has_role` checks it on every
action. Bootstrap: `BOOTSTRAP_SUPER_ADMIN_TELEGRAM_IDS` (applied at startup, idempotent) or `scripts/create_admin.py`.
Every grant/revoke is audited.

## Audit

`audit_logs` is append-only: a database trigger rejects `UPDATE` and `DELETE`. Entries carry the actor, action, target,
redacted metadata, result and request id. Recorded so far: service identity created/rotated/revoked, role
granted/revoked, plan value changed, override granted, user status changed / anonymized, maintenance switched, service
and product status changes.

## Data rights

Deleting a user anonymizes the row: personal fields are cleared and the Telegram id is replaced by a unique negative
placeholder, so the person disappears while tickets, payments and audit entries keep their references. Usage logs keep
no payload content. (Export and the user-facing request flow arrive with the bot.)
