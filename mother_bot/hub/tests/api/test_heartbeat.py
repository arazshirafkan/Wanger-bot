"""Heartbeats, the sweeper (degraded → offline), product status aggregation, maintenance override."""

from __future__ import annotations

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_sessionmaker
from app.modules.audit import service as audit
from app.modules.products import service as products
from app.modules.services import service as services
from app.workers.tasks import sweep_heartbeats
from tests.helpers import FakeClock, auth, make_service

URL = "/api/v1/service/heartbeat"


async def _status(_session: AsyncSession, slug: str) -> str:
    async with get_sessionmaker()() as fresh:  # a new session sees what the API and the worker committed
        p = await products.get_by_slug(fresh, slug)
        assert p is not None
        return p.operational_status


async def test_unknown_until_the_first_heartbeat(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, fake_clock: FakeClock
) -> None:
    svc, token = await make_service(session, "music")
    assert await _status(session, "music") == "unknown"
    r = await client.post(
        URL,
        json={"status": "online", "version": "1.2.0", "details": {"queue_depth": 3}},
        headers=auth(svc.service_id, token),
    )
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["product_status"]) == ("online", "online")
    assert await _status(session, "music") == "online"
    actions = [e.action for e in await audit.recent(session)]
    assert "SERVICE_STATUS_CHANGED" in actions
    assert "PRODUCT_STATUS_CHANGED" in actions


async def test_sweeper_degrades_then_offlines_then_recovers(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, fake_clock: FakeClock
) -> None:
    svc, token = await make_service(session, "music")
    h = auth(svc.service_id, token)
    await client.post(URL, json={"status": "online"}, headers=h)
    fake_clock.advance(seconds=60)
    assert (await sweep_heartbeats())["changed"] == 0
    fake_clock.advance(seconds=90)  # 150 s > 120 s
    assert (await sweep_heartbeats())["changed"] == 1
    assert await _status(session, "music") == "degraded"
    fake_clock.advance(seconds=500)  # 650 s > 600 s
    await sweep_heartbeats()
    assert await _status(session, "music") == "offline"
    assert (await sweep_heartbeats())["changed"] == 0  # offline stays offline quietly
    await client.post(URL, json={"status": "online"}, headers=h)
    assert await _status(session, "music") == "online"


async def test_product_status_aggregates_its_services(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, fake_clock: FakeClock
) -> None:
    bot, t1 = await make_service(session, "music", service_id="wanger-music-bot")
    worker, t2 = await make_service(session, "music", service_id="wanger-music-worker")
    await client.post(URL, json={"status": "online"}, headers=auth(bot.service_id, t1))
    await client.post(URL, json={"status": "online"}, headers=auth(worker.service_id, t2))
    assert await _status(session, "music") == "online"
    await client.post(URL, json={"status": "degraded"}, headers=auth(worker.service_id, t2))
    assert await _status(session, "music") == "degraded"


async def test_maintenance_overrides_heartbeats(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, fake_clock: FakeClock
) -> None:
    svc, token = await make_service(session, "music")
    h = auth(svc.service_id, token)
    await client.post(URL, json={"status": "online"}, headers=h)
    music = await products.get_by_slug(session, "music")
    assert music is not None
    await services.set_product_maintenance(session, music, True, actor_type="user", actor_id="admin")
    await session.commit()
    r = await client.post(URL, json={"status": "online"}, headers=h)
    assert r.json()["product_status"] == "maintenance"
    await services.set_product_maintenance(session, music, False, actor_type="user", actor_id="admin")
    await session.commit()
    assert await _status(session, "music") == "online"


@pytest.mark.parametrize(
    "details",
    [{"nested": {"a": 1}}, {f"k{i}": i for i in range(21)}, {"big": "x" * 3000}],
)
async def test_heartbeat_details_are_small_and_flat(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, details: dict
) -> None:  # type: ignore[type-arg]
    svc, token = await make_service(session, "music")
    r = await client.post(URL, json={"status": "online", "details": details}, headers=auth(svc.service_id, token))
    assert r.status_code == 422


def test_aggregate() -> None:
    assert services.aggregate([]) == "unknown"
    assert services.aggregate(["online", "online"]) == "online"
    assert services.aggregate(["offline", "offline"]) == "offline"
    assert services.aggregate(["online", "offline"]) == "degraded"
