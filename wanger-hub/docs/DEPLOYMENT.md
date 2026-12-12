# Deployment

## Local

```bash
docker compose up -d postgres redis
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

Or the whole stack: `docker compose up --build` (the API container runs `alembic upgrade head` first).

## Environment variables

See `.env.example` (each later-phase variable is marked with its phase). Required in production: `APP_ENV=production`,
`DATABASE_URL` (`postgresql+asyncpg://…`), `REDIS_URL`. `DEBUG` must be false.

## Render (target)

| Service | Command |
|---|---|
| Web service (Docker) | image default command (`uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers`); health check path `/readyz` |
| Pre-deploy command | `alembic upgrade head` |
| Background worker (from Phase 1) | `arq app.workers.settings.WorkerSettings` — not on Render's free plan |
| PostgreSQL 16 | Render Postgres; use its internal URL with the `postgresql+asyncpg://` scheme |
| Key Value (Redis 7) | Render Key Value; internal URL |

## Migrations

Every migration upgrades and downgrades cleanly (CI runs upgrade → downgrade base → upgrade). Deploy order: migrate,
then roll out code that needs the new schema. Additive changes first; drop old columns in a later release.

## Backups and rollback

Render Postgres takes daily backups on paid plans; before a risky migration take a manual snapshot. Rollback: redeploy
the previous image; run `alembic downgrade -1` only if the migration is known to be reversible without data loss.
