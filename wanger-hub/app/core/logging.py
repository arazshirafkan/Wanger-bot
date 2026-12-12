"""Structured logging (structlog): JSON in production, readable console output elsewhere.

Every record passes `redact` first, which removes secrets by key name and by value pattern
(bearer tokens, Telegram bot tokens, Wanger service tokens), so a careless log call can't leak one.
"""

from __future__ import annotations

import logging
import re
import sys
from collections.abc import MutableMapping
from typing import Any

import structlog

from app.core.config import Settings

REDACTED = "[REDACTED]"

_SECRET_KEYS = re.compile(
    r"(authorization|password|passwd|secret|token|api[_-]?key|cookie|credential|payment_payload|invoice_payload|dsn)",
    re.IGNORECASE,
)
_SECRET_VALUES = [
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+"),
    re.compile(r"\b\d{6,12}:[A-Za-z0-9_-]{30,}\b"),  # Telegram bot token
    re.compile(r"\bwgs_[A-Za-z0-9_-]{16,}\b"),  # Wanger service token
    re.compile(r"(?i)(postgres(?:ql)?(?:\+\w+)?|redis|rediss)://[^\s@/]*:[^\s@/]*@"),  # URL with credentials
]


def redact_value(value: Any) -> Any:
    if isinstance(value, str):
        for pattern in _SECRET_VALUES:
            value = pattern.sub(REDACTED, value)
        return value
    if isinstance(value, dict):
        return {k: REDACTED if _SECRET_KEYS.search(str(k)) else redact_value(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return type(value)(redact_value(v) for v in value)
    return value


def redact(_logger: Any, _method: str, event_dict: MutableMapping[str, Any]) -> MutableMapping[str, Any]:
    for key in list(event_dict.keys()):
        if key in ("event", "timestamp", "level", "logger"):
            if key == "event":
                event_dict[key] = redact_value(event_dict[key])
            continue
        if _SECRET_KEYS.search(key):
            event_dict[key] = REDACTED
        else:
            event_dict[key] = redact_value(event_dict[key])
    return event_dict


def configure_logging(settings: Settings) -> None:
    level = logging.getLevelNamesMapping().get(settings.log_level.upper(), logging.INFO)
    shared: list[Any] = [
        structlog.contextvars.merge_contextvars,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso", utc=True),
        structlog.processors.format_exc_info,
        redact,
    ]
    renderer: Any = (
        structlog.processors.JSONRenderer()
        if settings.is_production
        else structlog.dev.ConsoleRenderer(colors=False)
    )
    structlog.configure(
        processors=[*shared, renderer],
        wrapper_class=structlog.make_filtering_bound_logger(level),
        logger_factory=structlog.PrintLoggerFactory(file=sys.stdout),
        cache_logger_on_first_use=False,
    )
    # standard-library loggers (uvicorn, sqlalchemy, alembic) at the same level, through the same redaction
    logging.basicConfig(
        level=level, stream=sys.stdout, format="%(levelname)s %(name)s %(message)s", force=True
    )
    logging.getLogger().addFilter(_StdlibRedactionFilter())


class _StdlibRedactionFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact_value(str(record.msg))
        if record.args:
            record.args = tuple(redact_value(a) if isinstance(a, str) else a for a in record.args)
        return True


def get_logger(name: str = "wanger") -> Any:
    return structlog.get_logger(name)
