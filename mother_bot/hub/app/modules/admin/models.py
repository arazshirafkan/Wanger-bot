"""admin: roles, scoped by product. SUPER_ADMIN is global (product_id NULL); the others need a product."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDPk

ROLES = ("SUPER_ADMIN", "PRODUCT_ADMIN", "SUPPORT_AGENT")


class UserRole(UUIDPk, Base):
    __tablename__ = "user_roles"
    __table_args__ = (
        CheckConstraint("role IN ('SUPER_ADMIN', 'PRODUCT_ADMIN', 'SUPPORT_AGENT')", name="role"),
        CheckConstraint("(role = 'SUPER_ADMIN') = (product_id IS NULL)", name="scope_matches_role"),
        Index("uq_user_roles_global", "user_id", unique=True, postgresql_where=text("product_id IS NULL")),
        Index(
            "uq_user_roles_scoped",
            "user_id",
            "role",
            "product_id",
            unique=True,
            postgresql_where=text("product_id IS NOT NULL"),
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("products.id"))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
