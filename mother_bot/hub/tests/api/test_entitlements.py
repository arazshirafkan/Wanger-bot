"""Entitlement resolution: plan values, defaults, overrides, unlimited, limits, quotas, availability, ownership."""

from __future__ import annotations

from datetime import timedelta

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.time import utcnow
from app.modules.entitlements import service as entitlements
from app.modules.identity import service as identity
from app.modules.plans import service as plans
from app.modules.products import service as products
from tests.helpers import auth, make_service, make_user

URL = "/api/v1/service/entitlements/check"


async def _check(client: httpx.AsyncClient, h: dict[str, str], tid: int, feature: str, quantity: int = 1) -> dict:  # type: ignore[type-arg]
    r = await client.post(URL, json={"telegram_user_id": tid, "feature": feature, "quantity": quantity}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()  # type: ignore[no-any-return]


async def test_bool_feature_on_free_plan_is_denied_with_an_upgrade(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "security")
    await make_user(session, 1001)
    d = await _check(client, auth(svc.service_id, token), 1001, "security.advanced_antispam")
    assert d["allowed"] is False
    assert d["reason"] == "FEATURE_NOT_AVAILABLE"
    assert d["plan"] == "FREE"
    assert d["value"] is False
    assert d["upgrade_to"] == "PLUS"
    assert d["grace_period_seconds"] == 86_400


async def test_override_grants_a_feature_until_it_expires(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "security")
    user = await make_user(session, 1002)
    feature = await plans.get_feature(session, "security.advanced_antispam")
    assert feature is not None
    await entitlements.grant_override(
        session,
        user,
        feature,
        True,
        reason="support compensation",
        expires_at=utcnow() + timedelta(days=1),
        actor_type="system",
        actor_id="test",
    )
    await session.commit()
    d = await _check(client, auth(svc.service_id, token), 1002, "security.advanced_antispam")
    assert d["allowed"] is True
    assert d["value"] is True
    assert d["cache_ttl_seconds"] == 300
    await entitlements.grant_override(
        session,
        user,
        feature,
        False,
        reason="newer, already expired",
        expires_at=utcnow() - timedelta(seconds=1),
        actor_type="system",
        actor_id="test",
    )
    await session.commit()
    assert (await _check(client, auth(svc.service_id, token), 1002, "security.advanced_antispam"))["allowed"] is True


async def test_int_limit_compares_the_requested_total(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "security")
    await make_user(session, 1003)
    h = auth(svc.service_id, token)
    assert (await _check(client, h, 1003, "security.max_groups", 1))["allowed"] is True
    d = await _check(client, h, 1003, "security.max_groups", 2)
    assert d["allowed"] is False
    assert d["reason"] == "PLAN_LIMIT_REACHED"
    assert d["value"] == 1
    assert d["upgrade_to"] == "PLUS"
    d = await _check(client, h, 1003, "security.max_groups", 50)
    assert d["upgrade_to"] is None  # no active plan allows 50 (BUSINESS is inactive)


async def test_unlimited_value(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    user = await make_user(session, 1004)
    feature = await plans.get_feature(session, "music.daily_plays")
    assert feature is not None
    await entitlements.grant_override(
        session, user, feature, -1, reason="test", expires_at=None, actor_type="system", actor_id="t"
    )
    await session.commit()
    d = await _check(client, auth(svc.service_id, token), 1004, "music.daily_plays", 10_000)
    assert d["allowed"] is True
    assert d["value"] == -1
    assert d["remaining"] is None
    assert d["cache_ttl_seconds"] == 0  # quotas are never cached
    assert d["resets_at"] is not None


async def test_enum_value_and_default(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 1005)
    d = await _check(client, auth(svc.service_id, token), 1005, "music.audio_quality")
    assert d["allowed"] is True
    assert d["value"] == "128"


async def test_unknown_user_feature_and_blocked_user(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    svc, token = await make_service(session, "music")
    h = auth(svc.service_id, token)
    d = await _check(client, h, 999_999, "music.daily_plays")
    assert (d["allowed"], d["reason"], d["cache_ttl_seconds"]) == (False, "USER_NOT_FOUND", 0)
    assert (await _check(client, h, 1006, "music.no_such_feature"))["reason"] == "UNKNOWN_FEATURE"
    user = await make_user(session, 1006)
    await identity.set_status(session, user, "blocked", actor_type="system", actor_id="test")
    await session.commit()
    assert (await _check(client, h, 1006, "music.daily_plays"))["reason"] == "USER_BLOCKED"


async def test_cross_product_check_is_rejected(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 1007)
    r = await client.post(
        URL, json={"telegram_user_id": 1007, "feature": "security.max_groups"}, headers=auth(svc.service_id, token)
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "FEATURE_FORBIDDEN"


async def test_retired_product_and_minimum_plan(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    svc, token = await make_service(session, "music")
    await make_user(session, 1008)
    h = auth(svc.service_id, token)
    music = await products.get_by_slug(session, "music")
    plus = await plans.get_plan(session, "PLUS")
    assert music
    assert plus
    music.minimum_plan_id = plus.id
    await session.commit()
    d = await _check(client, h, 1008, "music.daily_plays")
    assert (d["reason"], d["upgrade_to"]) == ("SUBSCRIPTION_REQUIRED", "PLUS")
    music.lifecycle_status = "retired"
    await session.commit()
    assert (await _check(client, h, 1008, "music.daily_plays"))["reason"] == "PRODUCT_UNAVAILABLE"


async def test_plan_value_changes_apply_and_are_audited(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    from app.modules.audit import service as audit

    svc, token = await make_service(session, "game")
    await make_user(session, 1009)
    free = await plans.get_plan(session, "FREE")
    feature = await plans.get_feature(session, "games.premium_modes")
    assert free
    assert feature
    await plans.set_plan_value(session, free, feature, True, actor_type="user", actor_id="admin-1")
    await session.commit()
    assert (await _check(client, auth(svc.service_id, token), 1009, "games.premium_modes"))["allowed"] is True
    actions = [e.action for e in await audit.recent(session)]
    assert "ADMIN_CHANGED_FEATURE_LIMIT" in actions
    try:
        await plans.set_plan_value(session, free, feature, "yes", actor_type="user", actor_id="admin-1")
    except plans.InvalidFeatureValue:
        pass
    else:
        raise AssertionError("a string is not a bool value")
