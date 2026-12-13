from __future__ import annotations

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity import service as identity
from tests.helpers import auth, make_service


async def test_sync_upserts_by_telegram_id(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    h = auth(svc.service_id, token)
    r = await client.post(
        "/api/v1/service/users/sync", json={"telegram_user_id": 77, "username": "a", "language_code": "en"}, headers=h
    )
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["telegram_user_id"] == 77
    assert first["locale"] == "en"
    r = await client.post("/api/v1/service/users/sync", json={"telegram_user_id": 77, "username": "b"}, headers=h)
    assert r.json()["id"] == first["id"]
    user = await identity.get_by_telegram_id(session, 77)
    assert user is not None
    assert user.username == "b"
    assert user.last_seen_at is not None


async def test_sync_validates_the_profile(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    r = await client.post(
        "/api/v1/service/users/sync",
        json={"telegram_user_id": 78, "username": "bad name!"},
        headers=auth(svc.service_id, token),
    )
    assert r.status_code == 422
