from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_DETAILS_BYTES = 2048


class HeartbeatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["online", "degraded", "maintenance", "offline"] = "online"
    version: str | None = Field(default=None, max_length=40)
    details: dict[str, Any] = Field(default_factory=dict)

    @field_validator("details")
    @classmethod
    def _small_flat(cls, v: dict[str, Any]) -> dict[str, Any]:
        if len(v) > 20:
            raise ValueError("at most 20 detail keys")
        for key, value in v.items():
            if len(key) > 40 or not (value is None or isinstance(value, str | int | float | bool)):
                raise ValueError("details must be a flat object of short keys and scalar values")
        if len(json.dumps(v)) > MAX_DETAILS_BYTES:
            raise ValueError(f"details must be at most {MAX_DETAILS_BYTES} bytes")
        return v


class HeartbeatResponse(BaseModel):
    status: str
    product_status: str
    server_time: datetime
