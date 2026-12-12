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

    def validate_for_env(self) -> None:
        """Raise ConfigError when this configuration must not run (called at startup)."""
        problems: list[str] = []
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


@lru_cache
def get_settings() -> Settings:
    return Settings()
