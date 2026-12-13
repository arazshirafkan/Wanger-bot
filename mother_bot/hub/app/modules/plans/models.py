"""plans: plans, features and the value of each feature on each plan. Products ask about features, never
about plan names."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, PrimaryKeyConstraint, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPk

VALUE_TYPES = ("bool", "int", "enum")
RESET_PERIODS = ("none", "daily", "monthly")
UNLIMITED = -1  # an int feature value of -1 means "no limit"


class Plan(UUIDPk, Timestamps, Base):
    __tablename__ = "plans"
    __table_args__ = (CheckConstraint("code ~ '^[A-Z][A-Z0-9_]{1,19}$'", name="code_format"),)

    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    name_fa: Mapped[str] = mapped_column(String(60), nullable=False)
    name_en: Mapped[str] = mapped_column(String(60), nullable=False)
    rank: Mapped[int] = mapped_column(Integer, unique=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")


class Feature(UUIDPk, Timestamps, Base):
    __tablename__ = "features"
    __table_args__ = (
        CheckConstraint("key ~ '^[a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*$'", name="key_format"),
        CheckConstraint("value_type IN ('bool', 'int', 'enum')", name="value_type"),
        CheckConstraint("reset_period IN ('none', 'daily', 'monthly')", name="reset_period"),
        CheckConstraint("reset_period = 'none' OR value_type = 'int'", name="reset_only_for_int"),
        CheckConstraint(
            "(value_type = 'enum') = (allowed_values IS NOT NULL AND jsonb_typeof(allowed_values) = 'array')",
            name="allowed_values_for_enum",
        ),
        CheckConstraint("grace_period_seconds >= 0", name="grace_period_non_negative"),
    )

    key: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id"), nullable=False, index=True
    )
    value_type: Mapped[str] = mapped_column(String(8), nullable=False)
    allowed_values: Mapped[list[str] | None] = mapped_column(JSONB)
    default_value: Mapped[Any] = mapped_column(JSONB, nullable=False)
    reset_period: Mapped[str] = mapped_column(String(8), nullable=False, default="none", server_default="none")
    # how long a product may keep using the last known answer while the Hub is unreachable
    grace_period_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")


class PlanFeature(Base):
    __tablename__ = "plan_features"
    __table_args__ = (PrimaryKeyConstraint("plan_id", "feature_id"),)

    plan_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("plans.id", ondelete="CASCADE"))
    feature_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("features.id", ondelete="CASCADE"), index=True
    )
    value: Mapped[Any] = mapped_column(JSONB, nullable=False)
