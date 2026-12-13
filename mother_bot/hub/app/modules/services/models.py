"""services: product service identities (Service API credentials) and their latest heartbeat status."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDPk

SERVICE_STATUSES = ("online", "degraded", "offline", "maintenance", "unknown")


class ServiceIdentity(UUIDPk, Base):
    __tablename__ = "service_identities"
    __table_args__ = (CheckConstraint("service_id ~ '^[a-z][a-z0-9-]{2,63}$'", name="service_id_format"),)

    service_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    token_prefix: Mapped[str] = mapped_column(String(16), nullable=False)
    # rotation overlap: the previous token keeps working until previous_token_expires_at
    previous_token_hash: Mapped[str | None] = mapped_column(String(64))
    previous_token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    scopes: Mapped[list[str]] = mapped_column(ARRAY(String(32)), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ServiceStatus(Base):
    __tablename__ = "service_status"
    __table_args__ = (
        CheckConstraint("status IN ('online', 'degraded', 'offline', 'maintenance', 'unknown')", name="status"),
        CheckConstraint("reported_status IN ('online', 'degraded', 'offline', 'maintenance')", name="reported_status"),
    )

    service_identity_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("service_identities.id", ondelete="CASCADE"), primary_key=True
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # effective (after the sweeper's checks)
    reported_status: Mapped[str] = mapped_column(String(16), nullable=False)  # what the service last said
    version: Mapped[str | None] = mapped_column(String(40))
    last_heartbeat_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
