"""arq worker: `arq app.workers.settings.WorkerSettings`. Queue names are prefixed by environment."""

from __future__ import annotations

from typing import Any, ClassVar

from arq import cron
from arq.connections import RedisSettings

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.redis import close_redis
from app.db.session import dispose_engine
from app.workers.tasks import sweep_heartbeats

_settings = get_settings()


async def _startup(_ctx: dict[str, Any]) -> None:
    _settings.validate_for_env()
    configure_logging(_settings)


async def _shutdown(_ctx: dict[str, Any]) -> None:
    await dispose_engine()
    await close_redis()


class WorkerSettings:
    functions: ClassVar[list[Any]] = [sweep_heartbeats]
    cron_jobs: ClassVar[list[Any]] = [cron(sweep_heartbeats, second=5, run_at_startup=True)]  # every minute
    redis_settings = RedisSettings.from_dsn(_settings.require_redis_url())
    queue_name = f"{_settings.redis_prefix}arq:queue"
    on_startup = _startup
    on_shutdown = _shutdown
