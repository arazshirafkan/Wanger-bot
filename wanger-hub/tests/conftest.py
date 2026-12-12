"""Test harness: real PostgreSQL and Redis (docker compose services), never SQLite.

TEST_DATABASE_URL (default: the compose Postgres, database `wanger_test`) and TEST_REDIS_URL (default: compose
Redis, db 15) are forced into the environment before the app is imported, and the database name must end in
`_test`, so a test run can never touch a development or production database.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator
from pathlib import Path

import pytest

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "postgresql+asyncpg://wanger:wanger@localhost:5432/wanger_test")
TEST_REDIS_URL = os.environ.get("TEST_REDIS_URL", "redis://localhost:6379/15")
if not TEST_DATABASE_URL.rsplit("/", 1)[-1].split("?")[0].endswith("_test"):
    raise RuntimeError("TEST_DATABASE_URL must point at a database whose name ends in _test")
os.environ.update({"APP_ENV": "test", "DATABASE_URL": TEST_DATABASE_URL, "REDIS_URL": TEST_REDIS_URL})

import asyncpg  # noqa: E402
import httpx  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.redis import close_redis, get_redis  # noqa: E402
from app.db import models as _models  # noqa: E402, F401  (all tables on Base.metadata)
from app.db.base import Base  # noqa: E402
from app.db.session import dispose_engine, get_sessionmaker  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def alembic_config() -> Config:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "app/db/migrations"))
    cfg.attributes["configure_logger"] = False
    cfg.attributes["database_url"] = TEST_DATABASE_URL
    return cfg


async def _ensure_database() -> None:
    dsn = TEST_DATABASE_URL.replace("postgresql+asyncpg://", "postgresql://")
    base, name = dsn.rsplit("/", 1)
    conn = await asyncpg.connect(f"{base}/postgres")
    try:
        exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", name)
        if not exists:
            await conn.execute(f'CREATE DATABASE "{name}"')
    finally:
        await conn.close()


@pytest.fixture(scope="session", autouse=True)
async def database() -> AsyncIterator[None]:
    get_settings.cache_clear()
    await _ensure_database()
    await asyncio.to_thread(command.upgrade, alembic_config(), "head")
    yield
    await dispose_engine()
    await close_redis()


@pytest.fixture(autouse=True)
async def clean_state(database: None) -> AsyncIterator[None]:
    yield
    tables = [t.name for t in reversed(Base.metadata.sorted_tables)]
    async with get_sessionmaker()() as s:
        if tables:
            await s.execute(text("SET session_replication_role = replica"))  # audit_logs triggers off while cleaning
            await s.execute(text(f"TRUNCATE {', '.join(tables)} RESTART IDENTITY CASCADE"))
            await s.execute(text("SET session_replication_role = DEFAULT"))
        await s.commit()
    await get_redis().flushdb()


@pytest.fixture
async def session() -> AsyncIterator[AsyncSession]:
    async with get_sessionmaker()() as s:
        yield s


@pytest.fixture
def app():  # type: ignore[no-untyped-def]
    from app.main import create_app

    return create_app()


@pytest.fixture
async def client(app) -> AsyncIterator[httpx.AsyncClient]:  # type: ignore[no-untyped-def]
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://hub.test") as c:
        yield c


@pytest.fixture
async def seeded(session: AsyncSession) -> None:
    from tests.helpers import seed_catalog

    await seed_catalog(session)


@pytest.fixture
def fake_clock():  # type: ignore[no-untyped-def]
    from tests.helpers import FakeClock

    c = FakeClock()
    yield c
    c.stop()
