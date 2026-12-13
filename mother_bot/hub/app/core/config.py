"""Application settings, read from the environment (and `.env` in development).

Production refuses to start with missing infrastructure URLs or with DEBUG on (see `validate_for_env`).
Development and test fall back to the local docker-compose services.
"""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from typing import Self

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class AppEnv(StrEnum):
    DEVELOPMENT = "development"
    TEST = "test"
    PRODUCTION = "production"


DEV_DATABASE_URL = "postgresql+asyncpg://wanger:wanger@localhost:5432/wanger"
DEV_REDIS_URL = "redis://localhost:6379/0"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: AppEnv = AppEnv.DEVELOPMENT
    debug: bool = False
    log_level: str = "INFO"
    public_base_url: str = ""

    database_url: str | None = None
    redis_url: str | None = None

    default_locale: str = Field(default="fa", pattern="^(fa|en)$")

    # comma-separated Telegram ids that become SUPER_ADMIN on startup (idempotent)
    bootstrap_super_admin_telegram_ids: str = ""

    heartbeat_degraded_after_seconds: int = Field(default=120, ge=10)
    heartbeat_offline_after_seconds: int = Field(default=600, ge=20)
    entitlement_cache_ttl_seconds: int = Field(default=300, ge=0, le=86_400)

    # rate limits, "<requests>/<seconds>": per service identity, and failed authentications per client address
    rate_limit_service: str = "600/60"
    rate_limit_failed_auth: str = "10/300"

    @model_validator(mode="after")
    def _fill_dev_defaults(self) -> Self:
        if self.app_env is not AppEnv.PRODUCTION:
            self.database_url = self.database_url or DEV_DATABASE_URL
            self.redis_url = self.redis_url or DEV_REDIS_URL
        return self

    @property
    def is_production(self) -> bool:
        return self.app_env is AppEnv.PRODUCTION

    @property
    def redis_prefix(self) -> str:
        return f"wanger:{self.app_env.value}:"

    def bootstrap_admin_ids(self) -> list[int]:
        return [int(part) for part in self.bootstrap_super_admin_telegram_ids.split(",") if part.strip()]

    def validate_for_env(self) -> None:
        """Raise ConfigError when this configuration must not run (called at startup)."""
        problems: list[str] = []
        if self.heartbeat_offline_after_seconds <= self.heartbeat_degraded_after_seconds:
            problems.append("HEARTBEAT_OFFLINE_AFTER_SECONDS must be greater than HEARTBEAT_DEGRADED_AFTER_SECONDS")
        for name in ("rate_limit_service", "rate_limit_failed_auth"):
            try:
                parse_rate(getattr(self, name))
            except ValueError as exc:
                problems.append(f"{name.upper()}: {exc}")
        try:
            self.bootstrap_admin_ids()
        except ValueError:
            problems.append("BOOTSTRAP_SUPER_ADMIN_TELEGRAM_IDS must be comma-separated numeric ids")
        if self.is_production:
            if self.debug:
                problems.append("DEBUG must be false in production")
            if not self.database_url:
                problems.append("DATABASE_URL is required in production")
            if not self.redis_url:
                problems.append("REDIS_URL is required in production")
        if problems:
            raise ConfigError("; ".join(problems))

    def require_database_url(self) -> str:
        if not self.database_url:
            raise ConfigError("DATABASE_URL is not set")
        return self.database_url

    def require_redis_url(self) -> str:
        if not self.redis_url:
            raise ConfigError("REDIS_URL is not set")
        return self.redis_url


class ConfigError(RuntimeError):
    """The configuration is not allowed to run."""


def parse_rate(spec: str) -> tuple[int, int]:
    """'600/60' → (600 requests, 60 seconds)."""
    try:
        count_s, window_s = spec.split("/")
        count, window = int(count_s), int(window_s)
    except ValueError as exc:
        raise ValueError(f"expected '<requests>/<seconds>', got {spec!r}") from exc
    if count <= 0 or window <= 0:
        raise ValueError(f"both numbers must be positive, got {spec!r}")
    return count, window


@lru_cache
def get_settings() -> Settings:
    return Settings()
