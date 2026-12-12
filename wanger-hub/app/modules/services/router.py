"""POST /api/v1/service/heartbeat — the service id comes from authentication, not the body."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_service
from app.core.time import utcnow
from app.db.session import session_dependency
from app.modules.services import service as services
from app.modules.services.schemas import HeartbeatRequest, HeartbeatResponse
from app.modules.services.service import ServiceContext

router = APIRouter(tags=["service: health"])


@router.post("/heartbeat", response_model=HeartbeatResponse)
async def heartbeat(
    body: HeartbeatRequest,
    ctx: ServiceContext = Depends(require_service("heartbeat:write")),
    session: AsyncSession = Depends(session_dependency),
) -> HeartbeatResponse:
    row, product_status = await services.heartbeat(session, ctx, body.status, body.version, body.details)
    out = HeartbeatResponse(status=row.status, product_status=product_status, server_time=utcnow())
    await session.commit()
    return out
