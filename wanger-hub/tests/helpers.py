"""Shared test helpers: seeded catalog, service identities with tokens, request headers, a movable clock."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import time as clock
from app.modules.identity import service as identity
from app.modules.identity.models import User
from app.modules.identity.schemas import TelegramProfile
from app.modules.products import service as products
from app.modules.services import service as services
from app.modules.services.models import ServiceIdentity
from app.seed import seed

ALL_SCOPES = sorted(services.SCOPES)


async def seed_catalog(session: AsyncSession) -> None:
    await seed(session)
    await session.commit()


async def make_service(
    session: AsyncSession, product_slug: str, *, service_id: str | None = None, scopes: list[str] | None = None
) -> tuple[ServiceIdentity, str]:
    product = await products.get_by_slug(session, product_slug)
    assert product is not None, product_slug
    identity_row, token = await services.create_identity(
        session,
        service_id or f"wanger-{product_slug.replace('_', '-')}",
        product,
        scopes or ALL_SCOPES,
        actor_type="system",
        actor_id="test",
    )
    await session.commit()
    return identity_row, token


def auth(service_id: str, token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}", "X-Wanger-Service-Id": service_id}


async def make_user(session: AsyncSession, telegram_user_id: int, **fields: str) -> User:
    user = await identity.upsert_from_telegram(session, TelegramProfile(telegram_user_id=telegram_user_id, **fields))
    await session.commit()
    return user


class FakeClock:
    def __init__(self, start: datetime | None = None) -> None:
        self.now = start or datetime(2026, 12, 12, 10, 0, tzinfo=UTC)
        clock.set_clock(lambda: self.now)

    def advance(self, **kwargs: float) -> None:
        self.now += timedelta(**kwargs)

    def stop(self) -> None:
        clock.set_clock(None)
