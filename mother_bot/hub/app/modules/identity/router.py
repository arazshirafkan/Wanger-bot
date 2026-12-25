"""POST /api/v1/service/users/sync — a product tells the Hub about a Telegram user (upsert by telegram id)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_service
from app.db.session import session_dependency
from app.modules.identity import service as identity
from app.modules.identity.schemas import TelegramProfile, UserOut
from app.modules.services.service import ServiceContext

router = APIRouter(tags=["service: users"])


@router.post("/users/sync", response_model=UserOut)
async def sync_user(
    body: TelegramProfile,
    _ctx: ServiceContext = Depends(require_service("users:sync")),
    session: AsyncSession = Depends(session_dependency),
) -> UserOut:
    user = await identity.upsert_from_telegram(session, body)
    out = UserOut(
        id=user.id,
        telegram_user_id=user.telegram_user_id,
        status=user.status,
        locale=identity.resolve_locale(user),
    )
    await session.commit()
    return out
