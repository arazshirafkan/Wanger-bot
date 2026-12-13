from __future__ import annotations

import pytest

from app.core.config import ConfigError, Settings, parse_rate


def test_rate_specs() -> None:
    assert parse_rate("600/60") == (600, 60)
    for bad in ("600", "a/b", "0/60", "10/-1"):
        with pytest.raises(ValueError):
            parse_rate(bad)


def test_invalid_phase1_settings_refuse_to_start() -> None:
    s = Settings(
        heartbeat_degraded_after_seconds=600,
        heartbeat_offline_after_seconds=300,
        rate_limit_service="x",
        bootstrap_super_admin_telegram_ids="12,abc",
    )
    with pytest.raises(ConfigError) as exc:
        s.validate_for_env()
    msg = str(exc.value)
    assert "HEARTBEAT_OFFLINE" in msg
    assert "RATE_LIMIT_SERVICE" in msg
    assert "BOOTSTRAP" in msg
