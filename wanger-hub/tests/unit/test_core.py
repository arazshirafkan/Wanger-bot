from __future__ import annotations

import json
import uuid

import httpx
import pytest
import structlog
from fastapi import FastAPI
from pydantic import BaseModel, Field

from app.core.config import AppEnv, ConfigError, Settings
from app.core.errors import AppError
from app.core.ids import uuid7
from app.core.logging import REDACTED, configure_logging, redact_value


def test_production_refuses_debug_and_missing_urls() -> None:
    s = Settings(app_env=AppEnv.PRODUCTION, debug=True, database_url=None, redis_url=None)
    with pytest.raises(ConfigError) as exc:
        s.validate_for_env()
    msg = str(exc.value)
    assert "DEBUG" in msg
    assert "DATABASE_URL" in msg
    assert "REDIS_URL" in msg


def test_development_falls_back_to_local_services() -> None:
    s = Settings(app_env=AppEnv.DEVELOPMENT, database_url=None, redis_url=None)
    s.validate_for_env()
    assert s.database_url
    assert "localhost" in s.database_url
    assert s.redis_prefix == "wanger:development:"


def test_production_with_urls_is_valid() -> None:
    Settings(
        app_env=AppEnv.PRODUCTION, database_url="postgresql+asyncpg://x/y", redis_url="redis://r:6379/0"
    ).validate_for_env()


def test_uuid7_is_version_7_and_time_ordered() -> None:
    ids = [uuid7() for _ in range(200)]
    assert all(isinstance(i, uuid.UUID) and i.version == 7 and i.variant == uuid.RFC_4122 for i in ids)
    timestamps = [i.int >> 80 for i in ids]
    assert timestamps == sorted(timestamps)
    assert len(set(ids)) == len(ids)


@pytest.mark.parametrize(
    ("value", "secret"),
    [
        ("Authorization: Bearer abc.def-ghi", "abc.def-ghi"),
        ("bot token 123456789:AAH1234567890abcdefghijklmnopqrstuvw", "AAH1234567890abcdefghijklmnopqrstuvw"),
        ("service wgs_abcdefghijklmnop1234567890", "wgs_abcdefghijklmnop1234567890"),
        ("postgresql+asyncpg://wanger:hunter2@db:5432/wanger", "hunter2"),
    ],
)
def test_redaction_by_value(value: str, secret: str) -> None:
    assert secret not in redact_value(value)


def test_redaction_by_key_in_nested_data() -> None:
    out = redact_value(
        {"user": 1, "headers": {"Authorization": "x", "X-Other": "ok"}, "items": [{"password": "p"}]}
    )
    assert out == {
        "user": 1,
        "headers": {"Authorization": REDACTED, "X-Other": "ok"},
        "items": [{"password": REDACTED}],
    }


def test_logs_never_contain_secrets(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging(
        Settings(app_env=AppEnv.PRODUCTION, database_url="postgresql+asyncpg://x/y", redis_url="redis://r")
    )
    log = structlog.get_logger("t")
    log.info(
        "calling",
        authorization="Bearer s3cr3t-value",
        url="redis://u:pw@h:6379",
        note="token wgs_0123456789abcdefghij",
    )
    line = capsys.readouterr().out.strip().splitlines()[-1]
    data = json.loads(line)
    assert "s3cr3t" not in line
    assert ":pw@" not in line
    assert "wgs_0123456789" not in line
    assert data["authorization"] == REDACTED
    configure_logging(Settings())


class _Body(BaseModel):
    name: str = Field(max_length=5)


async def test_error_format_for_app_and_validation_errors() -> None:
    from app.main import create_app

    app: FastAPI = create_app()

    @app.post("/_t/items")
    async def create(body: _Body) -> dict[str, str]:
        if body.name == "taken":
            raise AppError("Item exists", code="ITEM_EXISTS", status_code=409, details={"name": body.name})
        return {"ok": body.name}

    @app.get("/_t/boom")
    async def boom() -> None:
        raise RuntimeError("database password is hunter2")

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://t"
    ) as c:
        r = await c.post("/_t/items", json={"name": "taken"})
        assert r.status_code == 409
        assert r.json()["error"] == {
            "code": "ITEM_EXISTS",
            "message": "Item exists",
            "request_id": r.headers["x-request-id"],
            "details": {"name": "taken"},
        }
        r = await c.post("/_t/items", json={"name": "too long"})
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "VALIDATION_ERROR"
        r = await c.get("/_t/boom")
        assert r.status_code == 500
        assert r.json()["error"]["code"] == "INTERNAL_ERROR"
        assert "hunter2" not in r.text
