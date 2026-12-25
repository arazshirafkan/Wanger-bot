"""The shared async Redis client. Redis is cache, rate limits and queues — never the source of truth:
everything stays correct (if slower) after a flush. Keys are prefixed by environment."""

from __future__ import annotations

from redis.asyncio import Redis

from app.core.config import get_settings

_client: Redis | None = None


def get_redis() -> Redis:
    global _client
    if _client is None:
        _client = Redis.from_url(get_settings().require_redis_url(), decode_responses=True)
    return _client


def key(*parts: str | int) -> str:
    """'wanger:<env>:<part>:<part>…'"""
    return get_settings().redis_prefix + ":".join(str(p) for p in parts)


async def close_redis() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None
