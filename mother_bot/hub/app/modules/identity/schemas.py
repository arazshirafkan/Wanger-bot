from __future__ import annotations

import uuid

from pydantic import BaseModel, ConfigDict, Field


class TelegramProfile(BaseModel):
    """What a Telegram update tells us about a user (identity = telegram_user_id, never the username)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    telegram_user_id: int = Field(gt=0, lt=2**53)
    username: str | None = Field(default=None, max_length=32, pattern=r"^[A-Za-z0-9_]{1,32}$")
    first_name: str | None = Field(default=None, max_length=64)
    last_name: str | None = Field(default=None, max_length=64)
    language_code: str | None = Field(default=None, max_length=16)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    telegram_user_id: int
    status: str
    locale: str
