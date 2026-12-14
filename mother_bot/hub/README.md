# Wanger Hub

The central platform of the Wanger ecosystem: one identity, plans and entitlements, support, feedback,
service requests and health for many independent Wanger products. Products stay separate services and talk
to the Hub only through its authenticated Service API.

FastAPI · PostgreSQL 16 · Redis 7 · SQLAlchemy 2 (async) · Alembic · arq · aiogram 3 (from Phase 2).

## Run locally

```bash
cd mother_bot/hub
docker compose up -d postgres redis      # PostgreSQL + Redis
uv sync                                  # Python 3.12 environment
uv run alembic upgrade head              # schema
uv run uvicorn app.main:app --reload     # http://localhost:8000/healthz, /readyz, /docs
```

Everything in containers instead: `docker compose up --build` (API + worker).

First data: `uv run python -m scripts.seed`, then a service identity for a product:
`uv run python -m scripts.create_service --service-id wanger-music --product music --scopes entitlements:check,usage:write,heartbeat:write,users:sync`
(the token is printed once). The Service API is described in [docs/API_CONTRACT.md](docs/API_CONTRACT.md).

## Checks

```bash
uv run pytest            # real PostgreSQL + Redis from docker compose (database wanger_test, Redis db 15)
uv run ruff check . && uv run ruff format --check . && uv run mypy
```

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [API contract](docs/API_CONTRACT.md) · [Plan and status](docs/PLAN.md) ·
[Decisions](docs/DECISIONS.md) · [Security](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md)
