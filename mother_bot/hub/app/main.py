"""FastAPI application factory."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.health import router as health_router
from app.api.v1 import service_router
from app.core.config import Settings, get_settings
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging, get_logger
from app.core.redis import close_redis
from app.core.request_id import RequestIdMiddleware
from app.db.session import dispose_engine, get_sessionmaker
from app.modules.admin import service as admin

log = get_logger("wanger.app")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    settings.validate_for_env()
    configure_logging(settings)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        log.info("startup", env=settings.app_env.value)
        await bootstrap_admins(settings)
        yield
        await dispose_engine()
        await close_redis()
        log.info("shutdown")

    app = FastAPI(
        title="Wanger Hub",
        version="0.1.0",
        debug=settings.debug,
        lifespan=lifespan,
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url="/openapi.json",
    )
    app.add_middleware(RequestIdMiddleware)
    install_error_handlers(app)
    app.include_router(health_router)
    app.include_router(service_router)
    return app


async def bootstrap_admins(settings: Settings) -> None:
    """BOOTSTRAP_SUPER_ADMIN_TELEGRAM_IDS → SUPER_ADMIN roles (idempotent). A failure is logged, not fatal."""
    ids = settings.bootstrap_admin_ids()
    if not ids:
        return
    try:
        async with get_sessionmaker()() as session:
            created = await admin.bootstrap_super_admins(session, ids)
            await session.commit()
        log.info("bootstrap_admins", configured=len(ids), created=created)
    except Exception as exc:
        log.error("bootstrap_admins_failed", error=type(exc).__name__)


app = create_app()
