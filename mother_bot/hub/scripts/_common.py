"""Shared runner for the admin scripts: settings check, logging, one session, commit on success."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.redis import close_redis
from app.db.session import dispose_engine, get_sessionmaker


def run(job: Callable[[AsyncSession], Awaitable[Any]]) -> Any:
    settings = get_settings()
    settings.validate_for_env()
    configure_logging(settings)

    async def main() -> Any:
        try:
            async with get_sessionmaker()() as session:
                result = await job(session)
                await session.commit()
                return result
        finally:
            await dispose_engine()
            await close_redis()

    return asyncio.run(main())
