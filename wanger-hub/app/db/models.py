"""Imports every module's models so Base.metadata knows all tables (Alembic, tests).
A module's tables are added here when the module is created."""

from app.modules.admin.models import UserRole
from app.modules.audit.models import AuditLog
from app.modules.entitlements.models import EntitlementOverride, UsageCounter, UsageLog
from app.modules.identity.models import User
from app.modules.plans.models import Feature, Plan, PlanFeature
from app.modules.products.models import Product
from app.modules.services.models import ServiceIdentity, ServiceStatus

__all__ = [
    "AuditLog",
    "EntitlementOverride",
    "Feature",
    "Plan",
    "PlanFeature",
    "Product",
    "ServiceIdentity",
    "ServiceStatus",
    "UsageCounter",
    "UsageLog",
    "User",
    "UserRole",
]
