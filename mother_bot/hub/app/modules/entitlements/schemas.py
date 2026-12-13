from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

FEATURE_KEY = r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$"


class CheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    telegram_user_id: int = Field(gt=0, lt=2**53)
    feature: str = Field(max_length=80, pattern=FEATURE_KEY)
    quantity: int = Field(default=1, ge=1, le=1_000_000)


class CheckResponse(BaseModel):
    allowed: bool
    reason: str | None = None
    plan: str | None = None
    value: Any = None
    remaining: int | None = None
    resets_at: datetime | None = None
    upgrade_to: str | None = None
    cache_ttl_seconds: int
    grace_period_seconds: int


class UsageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    telegram_user_id: int = Field(gt=0, lt=2**53)
    feature: str = Field(max_length=80, pattern=FEATURE_KEY)
    quantity: int = Field(default=1, ge=1, le=1_000_000)
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    consume: bool = False


class UsageResponse(BaseModel):
    recorded: bool
    replayed: bool
    allowed: bool
    reason: str | None = None
    plan: str | None = None
    remaining: int | None = None
    resets_at: datetime | None = None
    upgrade_to: str | None = None
