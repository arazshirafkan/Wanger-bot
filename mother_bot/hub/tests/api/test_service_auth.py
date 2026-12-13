"""Service-to-Hub authentication: tokens, scopes, revocation, rotation, rate limits, no secrets in logs."""

from __future__ import annotations

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.modules.services import service as services
from tests.helpers import auth, make_service, make_user

BODY = {"telegram_user_id": 900001, "feature": "music.daily_plays"}


async def test_missing_or_wrong_credentials_are_rejected(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    identity, token = await make_service(session, "music")
    for headers in (
        {},
        {"Authorization": f"Bearer {token}"},  # no service id
        auth(identity.service_id, token + "x"),
        auth("wanger-unknown", token),
        {"Authorization": f"Basic {token}", "X-Wanger-Service-Id": identity.service_id},
    ):
        r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=headers)
        assert r.status_code == 401, headers
        assert r.json()["error"]["code"] == "SERVICE_AUTH_FAILED"


async def test_valid_token_works_and_marks_last_use(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    identity, token = await make_service(session, "music")
    await make_user(session, 900001)
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
    assert r.status_code == 200, r.text
    await session.refresh(identity)
    assert identity.last_used_at is not None


async def test_wrong_scope_is_forbidden(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    identity, token = await make_service(session, "music", scopes=["heartbeat:write"])
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
    assert r.status_code == 403
    assert r.json()["error"] == {
        "code": "SCOPE_MISSING",
        "message": "This service lacks the scope entitlements:check",
        "request_id": r.headers["x-request-id"],
        "details": {"scope": "entitlements:check"},
    }


async def test_revoked_service_is_rejected(client: httpx.AsyncClient, session: AsyncSession, seeded: None) -> None:
    identity, token = await make_service(session, "music")
    await services.revoke(session, identity, actor_type="system", actor_id="test")
    await session.commit()
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
    assert r.status_code == 401


async def test_rotation_keeps_the_old_token_during_the_overlap(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, fake_clock
) -> None:  # type: ignore[no-untyped-def]
    identity, old = await make_service(session, "music")
    await make_user(session, 900001)
    new = await services.rotate(session, identity, overlap_seconds=600, actor_type="system", actor_id="test")
    await session.commit()
    assert new != old
    for token in (old, new):
        r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
        assert r.status_code == 200
    fake_clock.advance(seconds=601)
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, old))
    assert r.status_code == 401
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, new))
    assert r.status_code == 200


async def test_tokens_are_stored_hashed(session: AsyncSession, seeded: None) -> None:
    identity, token = await make_service(session, "music")
    assert token.startswith("wgs_")
    assert len(token) >= 40
    assert token not in (identity.token_hash, identity.token_prefix)
    assert identity.token_prefix == token[4:12]


async def test_failed_authentication_is_rate_limited(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "rate_limit_failed_auth", "3/300")
    identity, token = await make_service(session, "music")
    for _ in range(3):
        r = await client.post(
            "/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, "wgs_bad")
        )
        assert r.status_code == 401
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
    assert r.status_code == 429  # even the right token waits: the address is blocked for a while
    assert r.json()["error"]["code"] == "RATE_LIMITED"
    assert int(r.headers["retry-after"]) > 0


async def test_service_rate_limit(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "rate_limit_service", "5/60")
    identity, token = await make_service(session, "music")
    await make_user(session, 900001)
    codes = [
        (
            await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
        ).status_code
        for _ in range(7)
    ]
    assert codes == [200] * 5 + [429] * 2


async def test_rate_limiter_fails_open_without_redis(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Down:
        async def eval(self, *_args: object) -> None:
            raise ConnectionError("redis down")

    monkeypatch.setattr("app.core.rate_limit.get_redis", lambda: Down())
    identity, token = await make_service(session, "music")
    await make_user(session, 900001)
    r = await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token))
    assert r.status_code == 200


async def test_tokens_never_reach_the_logs(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None, capsys: pytest.CaptureFixture[str]
) -> None:
    identity, token = await make_service(session, "music")
    capsys.readouterr()
    await client.post("/api/v1/service/entitlements/check", json=BODY, headers=auth(identity.service_id, token + "x"))
    out = capsys.readouterr().out
    assert "service_auth_failed" in out
    assert token not in out
    assert token[4:] not in out


async def test_invalid_input_is_a_validation_error(
    client: httpx.AsyncClient, session: AsyncSession, seeded: None
) -> None:
    identity, token = await make_service(session, "music")
    for body in (
        {"telegram_user_id": -1, "feature": "music.daily_plays"},
        {"telegram_user_id": 1, "feature": "DROP TABLE"},
        {"telegram_user_id": 1, "feature": "music.daily_plays", "quantity": 0},
        {"telegram_user_id": 1, "feature": "music.daily_plays", "extra": 1},
    ):
        r = await client.post("/api/v1/service/entitlements/check", json=body, headers=auth(identity.service_id, token))
        assert r.status_code == 422, body
        assert r.json()["error"]["code"] == "VALIDATION_ERROR"
