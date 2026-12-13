"""Usage: idempotent reports, atomic check-and-consume (no overspend under concurrency), period reset."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.entitlements.models import UsageCounter, UsageLog
from tests.helpers import FakeClock, auth, make_service, make_user

URL = "/api/v1/service/usage"


def body(
    key: str, quantity: int = 1, consume: bool = True, tid: int = 2001, feature: str = "music.daily_plays"
) -> dict:  # type: ignore[type-arg]
    return {
        "telegram_user_id": tid,
        "feature": feature,
        "quantity": quantity,
        "idempotency_key": key,
        "consume": consume,
    }


async def test_consume_until_the_quota_is_used(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 2001)
    h = auth(svc.service_id, token)
    r = await client.post(URL, json=body("k-00000001", 15), headers=h)
    assert r.json()["remaining"] == 5
    r = await client.post(URL, json=body("k-00000002", 6), headers=h)
    d = r.json()
    assert (d["allowed"], d["recorded"], d["reason"], d["remaining"], d["upgrade_to"]) == (
        False,
        False,
        "PLAN_LIMIT_REACHED",
        5,
        "PLUS",
    )
    r = await client.post(URL, json=body("k-00000003", 5), headers=h)
    assert (r.json()["allowed"], r.json()["remaining"]) == (True, 0)
    check = await client.post(
        "/api/v1/service/entitlements/check", json={"telegram_user_id": 2001, "feature": "music.daily_plays"}, headers=h
    )
    assert check.json()["remaining"] == 0
    assert check.json()["allowed"] is False


async def test_idempotent_replay_returns_the_original_result(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 2001)
    h = auth(svc.service_id, token)
    first = (await client.post(URL, json=body("same-key-1", 3), headers=h)).json()
    again = (await client.post(URL, json=body("same-key-1", 3), headers=h)).json()
    assert first["replayed"] is False
    assert again["replayed"] is True
    assert again["remaining"] == first["remaining"] == 17
    used = await session.scalar(select(UsageCounter.used))
    assert used == 3
    assert await session.scalar(select(func.count()).select_from(UsageLog)) == 1
    reused = await client.post(URL, json=body("same-key-1", 4), headers=h)
    assert reused.status_code == 409
    assert reused.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSED"


async def test_idempotency_key_from_header_and_required(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 2001)
    h = auth(svc.service_id, token)
    payload = body("unused-key", 1)
    del payload["idempotency_key"]
    r = await client.post(URL, json=payload, headers=h)
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "IDEMPOTENCY_KEY_REQUIRED"
    r = await client.post(URL, json=payload, headers={**h, "Idempotency-Key": "header-key-1"})
    assert r.status_code == 200
    assert r.json()["recorded"] is True
    r = await client.post(URL, json=body("body-key-01"), headers={**h, "Idempotency-Key": "other-key-1"})
    assert r.json()["error"]["code"] == "IDEMPOTENCY_KEY_MISMATCH"


async def test_concurrent_consume_never_overspends(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 2001)
    h = auth(svc.service_id, token)
    responses = await asyncio.gather(*(client.post(URL, json=body(f"race-key-{i:04d}"), headers=h) for i in range(35)))
    results = [r.json() for r in responses]
    assert all(r.status_code == 200 for r in responses)
    assert sum(1 for r in results if r["allowed"]) == 20  # FREE: 20 plays a day
    assert await session.scalar(select(UsageCounter.used)) == 20
    assert await session.scalar(select(func.count()).select_from(UsageLog)) == 20


async def test_concurrent_duplicates_count_once(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 2001)
    h = auth(svc.service_id, token)
    responses = await asyncio.gather(*(client.post(URL, json=body("dup-key-0001", 2), headers=h) for _ in range(10)))
    assert all(r.status_code == 200 and r.json()["allowed"] for r in responses)
    assert sum(1 for r in responses if not r.json()["replayed"]) == 1
    assert await session.scalar(select(UsageCounter.used)) == 2


async def test_quota_resets_with_the_period(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    clock = FakeClock(datetime(2026, 12, 12, 23, 59, tzinfo=UTC))
    try:
        svc, token = await make_service(session, "music")
        await make_user(session, 2001)
        h = auth(svc.service_id, token)
        assert (await client.post(URL, json=body("day-1-key", 20), headers=h)).json()["remaining"] == 0
        assert (await client.post(URL, json=body("day-1-more", 1), headers=h)).json()["allowed"] is False
        clock.advance(minutes=2)
        d = (await client.post(URL, json=body("day-2-key", 1), headers=h)).json()
        assert (d["allowed"], d["remaining"]) == (True, 19)
        assert d["resets_at"].startswith("2026-12-14T00:00:00")
    finally:
        clock.stop()


async def test_monthly_quota_period(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    clock = FakeClock(datetime(2026, 12, 31, 12, 0, tzinfo=UTC))
    try:
        svc, token = await make_service(session, "file_utility")
        await make_user(session, 2001)
        d = (
            await client.post(
                URL,
                json=body("conv-key-01", 1, feature="files.monthly_conversions"),
                headers=auth(svc.service_id, token),
            )
        ).json()
        assert (d["remaining"], d["resets_at"][:10]) == (29, "2027-01-01")
    finally:
        clock.stop()


async def test_report_counts_past_the_limit_and_limits_are_not_consumable(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 2001)
    h = auth(svc.service_id, token)
    d = (await client.post(URL, json=body("report-key-1", 25, consume=False), headers=h)).json()
    assert (d["recorded"], d["remaining"]) == (True, 0)
    assert await session.scalar(select(UsageCounter.used)) == 25
    r = await client.post(URL, json=body("quality-key", 1, feature="music.audio_quality"), headers=h)
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "FEATURE_NOT_CONSUMABLE"
    d = (
        await client.post(URL, json=body("report-key-2", 1, consume=False, feature="music.audio_quality"), headers=h)
    ).json()
    assert d["recorded"] is True


async def test_unknown_user_records_nothing(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    d = (await client.post(URL, json=body("nouser-key", tid=424242), headers=auth(svc.service_id, token))).json()
    assert (d["recorded"], d["reason"]) == (False, "USER_NOT_FOUND")
    assert await session.scalar(select(func.count()).select_from(UsageLog)) == 0
