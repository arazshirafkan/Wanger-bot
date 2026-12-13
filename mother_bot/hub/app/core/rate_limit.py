"""Sliding-window rate limits in Redis (one atomic Lua script per check).

A window keeps the timestamps of recent hits in a sorted set; a hit is allowed while fewer than `limit` hits
fall inside the last `window` seconds. `retry_after` is when the oldest hit leaves the window.
Redis unavailable → the check fails open (logged): availability of the Service API matters more than
strict limits for the few seconds Redis may be away; the database stays the source of truth.
"""

from __future__ import annotations

import math
import secrets
import time
from dataclasses import dataclass
from typing import Any, cast

from app.core.logging import get_logger
from app.core.redis import get_redis, key

log = get_logger("wanger.rate_limit")

_HIT = """
local now = tonumber(ARGV[1]); local window = tonumber(ARGV[2]); local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
local n = redis.call('ZCARD', KEYS[1])
if n >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2])}
end
if ARGV[4] == '1' then
  redis.call('ZADD', KEYS[1], now, ARGV[5])
  redis.call('PEXPIRE', KEYS[1], window)
end
return {1, 0}
"""


@dataclass(frozen=True)
class Decision:
    allowed: bool
    retry_after: int = 0


async def _run(bucket: str, limit: int, window_seconds: int, *, record: bool) -> Decision:
    now_ms = int(time.time() * 1000)
    window_ms = window_seconds * 1000
    try:
        res = await cast(
            Any,
            get_redis().eval(
                _HIT,
                1,
                key("rl", bucket),
                str(now_ms),
                str(window_ms),
                str(limit),
                "1" if record else "0",
                f"{now_ms}-{secrets.token_hex(4)}",
            ),
        )
    except Exception as exc:  # Redis down: fail open
        log.warning("rate_limit_unavailable", bucket=bucket.split(":")[0], error=type(exc).__name__)
        return Decision(True)
    allowed, oldest = int(res[0]), int(res[1])
    if allowed:
        return Decision(True)
    return Decision(False, max(1, math.ceil((oldest + window_ms - now_ms) / 1000)))


async def hit(bucket: str, limit: int, window_seconds: int) -> Decision:
    """Counts one hit, unless the window is already full."""
    return await _run(bucket, limit, window_seconds, record=True)


async def peek(bucket: str, limit: int, window_seconds: int) -> Decision:
    """Is the window full? Doesn't count anything (e.g. check before authenticating, record on failure)."""
    return await _run(bucket, limit, window_seconds, record=False)
