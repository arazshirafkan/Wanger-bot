"""Background tasks (arq). Each task opens its own session and commits its own work."""

from __future__ import annotations

from typing import Any

from app.core.logging import get_logger
from app.db.session import get_sessionmaker
from app.modules.services import service as services

log = get_logger("wanger.worker")


async def sweep_heartbeats(_ctx: dict[str, Any] | None = None) -> dict[str, int]:
    """Marks silent services degraded/offline and refreshes their products' status."""
    async with get_sessionmaker()() as session:
        changes = await services.sweep(session)
        await session.commit()
    for service_id, before, after in changes:
        log.info("service_status_changed", service_id=service_id, before=before, after=after)
    return {"changed": len(changes)}
