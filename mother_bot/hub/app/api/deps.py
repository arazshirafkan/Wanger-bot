"""Authentication dependencies.

Service API: `Authorization: Bearer <token>` + `X-Wanger-Service-Id: <service_id>`. Failed attempts are counted
per client address (and rejected with 429 past RATE_LIMIT_FAILED_AUTH); authenticated services are limited per
service id (RATE_LIMIT_SERVICE). Tokens never reach a log line.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

import structlog
from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings, parse_rate
from app.core.errors import AuthenticationError, PermissionDeniedError, RateLimitedError
from app.core.logging import get_logger
from app.core.rate_limit import hit, peek
from app.db.session import session_dependency
from app.modules.services import service as services
from app.modules.services.service import ServiceContext

log = get_logger("wanger.auth")


def _client_address(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def require_service(scope: str) -> Callable[..., Awaitable[ServiceContext]]:
    async def dependency(
        request: Request,
        authorization: str | None = Header(default=None),
        x_wanger_service_id: str | None = Header(default=None, max_length=64),
        session: AsyncSession = Depends(session_dependency),
    ) -> ServiceContext:
        settings = get_settings()
        address = _client_address(request)
        fail_limit, fail_window = parse_rate(settings.rate_limit_failed_auth)
        blocked = await peek(f"authfail:{address}", fail_limit, fail_window)
        if not blocked.allowed:
            raise RateLimitedError(
                "Too many failed authentication attempts", headers={"Retry-After": str(blocked.retry_after)}
            )
        token = None
        if authorization and authorization[:7].lower() == "bearer ":
            token = authorization[7:].strip()
        ctx = None
        if token and x_wanger_service_id:
            ctx = await services.authenticate(session, x_wanger_service_id, token)
        if ctx is None:
            await hit(f"authfail:{address}", fail_limit, fail_window)
            log.warning(
                "service_auth_failed",
                service_id=(x_wanger_service_id or "")[:64],
                address=address,
                reason="missing credentials" if not (token and x_wanger_service_id) else "rejected",
            )
            raise AuthenticationError(
                "Service authentication failed",
                code="SERVICE_AUTH_FAILED",
                headers={"WWW-Authenticate": "Bearer"},
            )
        await session.commit()  # last_used_at
        if scope not in ctx.scopes:
            log.warning("service_scope_missing", service_id=ctx.service_id, scope=scope)
            raise PermissionDeniedError(
                f"This service lacks the scope {scope}", code="SCOPE_MISSING", details={"scope": scope}
            )
        limit, window = parse_rate(settings.rate_limit_service)
        decision = await hit(f"svc:{ctx.service_id}", limit, window)
        if not decision.allowed:
            raise RateLimitedError("Rate limit reached", headers={"Retry-After": str(decision.retry_after)})
        structlog.contextvars.bind_contextvars(service_id=ctx.service_id)
        return ctx

    return dependency
