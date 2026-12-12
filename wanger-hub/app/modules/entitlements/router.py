"""Service API: entitlement checks and usage reports. The product is the authenticated service's product."""

from __future__ import annotations

import re
from dataclasses import asdict

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_service
from app.core.errors import AppError
from app.db.session import session_dependency
from app.modules.entitlements import service as entitlements
from app.modules.entitlements.schemas import CheckRequest, CheckResponse, UsageRequest, UsageResponse
from app.modules.services.service import ServiceContext

router = APIRouter(tags=["service: entitlements"])
_KEY = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")


@router.post("/entitlements/check", response_model=CheckResponse)
async def check(
    body: CheckRequest,
    ctx: ServiceContext = Depends(require_service("entitlements:check")),
    session: AsyncSession = Depends(session_dependency),
) -> CheckResponse:
    decision = await entitlements.check(session, ctx, body.telegram_user_id, body.feature, body.quantity)
    await session.commit()
    return CheckResponse(**asdict(decision))


@router.post("/usage", response_model=UsageResponse)
async def usage(
    body: UsageRequest,
    ctx: ServiceContext = Depends(require_service("usage:write")),
    session: AsyncSession = Depends(session_dependency),
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
) -> UsageResponse:
    key = body.idempotency_key or idempotency_key_header
    if idempotency_key_header and body.idempotency_key and idempotency_key_header != body.idempotency_key:
        raise AppError("Idempotency-Key header and body differ", code="IDEMPOTENCY_KEY_MISMATCH")
    if not key or not _KEY.match(key):
        raise AppError("An idempotency key (8–128 of A–Z a–z 0–9 . _ : -) is required", code="IDEMPOTENCY_KEY_REQUIRED")
    result = await entitlements.record_usage(
        session,
        ctx,
        telegram_user_id=body.telegram_user_id,
        feature_key=body.feature,
        quantity=body.quantity,
        idempotency_key=key,
        consume=body.consume,
    )
    await session.commit()
    return UsageResponse(**asdict(result))
