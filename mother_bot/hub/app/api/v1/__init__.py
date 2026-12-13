"""Version 1 of the HTTP API. /api/v1/service/* is the Service API for product services."""

from fastapi import APIRouter

from app.modules.entitlements.router import router as entitlements_router
from app.modules.identity.router import router as identity_router
from app.modules.services.router import router as services_router

service_router = APIRouter(prefix="/api/v1/service")
service_router.include_router(identity_router)
service_router.include_router(entitlements_router)
service_router.include_router(services_router)
