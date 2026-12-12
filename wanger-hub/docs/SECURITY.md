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
| A product reading another product's data | products have no database access; Service API scoped by service identity (Phase 1) |
| Forged identity, plan, price or role from a client | never trusted; resolved server-side |
| SQL injection | ORM / bound parameters only |
| Abuse / brute force | Redis rate limits per route group and for failed auth (Phase 1) |

## Incident: a leaked token

1. Rotate it (service token: `scripts/rotate_service_token.py`, Phase 1; bot token: @BotFather → revoke, then update
   the environment and redeploy).
2. Check `audit_logs` and logs (by `request_id` / service id) for use during the exposure window.
3. Record the incident and the follow-up in `docs/PLAN.md` → Known issues.

Sections for service authentication, roles and data rights are added with Phase 1 and later phases.
