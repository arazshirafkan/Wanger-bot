"""Audit records. Callers pass the actor and what happened; metadata is redacted before it is stored."""

from __future__ import annotations

from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import redact_value
from app.core.request_id import current_request_id
from app.modules.audit.models import AuditLog

ActorType = Literal["user", "service", "system"]


async def record(
    session: AsyncSession,
    *,
    actor_type: ActorType,
    actor_id: str,
    action: str,
    target_type: str | None = None,
    target_id: str | None = None,
    metadata: dict[str, Any] | None = None,
    result: Literal["success", "failure"] = "success",
) -> AuditLog:
    entry = AuditLog(
        actor_type=actor_type,
        actor_id=actor_id[:64],
        action=action,
        target_type=target_type,
        target_id=None if target_id is None else str(target_id)[:64],
        meta=redact_value(metadata or {}),
        result=result,
        request_id=current_request_id(),
    )
    session.add(entry)
    await session.flush()
    return entry


async def recent(session: AsyncSession, *, action: str | None = None, limit: int = 50) -> list[AuditLog]:
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    return list((await session.scalars(stmt)).all())
