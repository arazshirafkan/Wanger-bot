"""products: the catalog of Wanger products (independent services; the Hub only describes them)."""

from __future__ import annotations

import uuid

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPk

LIFECYCLE = ("planned", "development", "beta", "published", "retired")
OPERATIONAL = ("online", "degraded", "offline", "maintenance", "unknown")


class Product(UUIDPk, Timestamps, Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("slug ~ '^[a-z][a-z0-9_]{1,39}$'", name="slug_format"),
        CheckConstraint(
            "lifecycle_status IN ('planned', 'development', 'beta', 'published', 'retired')",
            name="lifecycle_status",
        ),
        CheckConstraint(
            "operational_status IN ('online', 'degraded', 'offline', 'maintenance', 'unknown')",
            name="operational_status",
        ),
    )

    slug: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name_fa: Mapped[str] = mapped_column(String(80), nullable=False)
    name_en: Mapped[str] = mapped_column(String(80), nullable=False)
    description_fa: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    description_en: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    bot_username: Mapped[str | None] = mapped_column(String(32))
    lifecycle_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="planned", server_default="planned"
    )
    operational_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="unknown", server_default="unknown"
    )
    # set by admins; overrides the status computed from heartbeats
    maintenance_mode: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    version: Mapped[str | None] = mapped_column(String(40))
    minimum_plan_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("plans.id"))
    is_public: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=100, server_default="100")
