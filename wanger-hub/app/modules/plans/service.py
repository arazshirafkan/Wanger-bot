"""plans service: plans, features and plan values.

Feature values are JSON: bool → true/false, int → an integer ≥ -1 (-1 = unlimited), enum → one of the
feature's allowed values. Every write goes through `validate_value`.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import uuid7
from app.modules.audit import service as audit
from app.modules.identity.models import User
from app.modules.plans.models import RESET_PERIODS, UNLIMITED, VALUE_TYPES, Feature, Plan, PlanFeature

FREE = "FREE"


class InvalidFeatureValue(ValueError):
    pass


@dataclass(frozen=True)
class PlanSeed:
    code: str
    name_fa: str
    name_en: str
    rank: int
    is_active: bool = True


@dataclass(frozen=True)
class FeatureSeed:
    key: str
    product_slug: str
    value_type: str
    default_value: Any
    description: str
    reset_period: str = "none"
    allowed_values: list[str] | None = None
    grace_period_seconds: int = 0


def validate_value(feature: Feature, value: Any) -> Any:
    """The value, checked against the feature's type; raises InvalidFeatureValue."""
    if feature.value_type == "bool":
        if not isinstance(value, bool):
            raise InvalidFeatureValue(f"{feature.key} expects true/false")
        return value
    if feature.value_type == "int":
        if isinstance(value, bool) or not isinstance(value, int) or value < UNLIMITED:
            raise InvalidFeatureValue(f"{feature.key} expects an integer ≥ -1 (-1 = unlimited)")
        return value
    allowed = feature.allowed_values or []
    if value not in allowed:
        raise InvalidFeatureValue(f"{feature.key} expects one of {allowed}")
    return value


async def get_plan(session: AsyncSession, code: str) -> Plan | None:
    return await session.scalar(select(Plan).where(Plan.code == code))


async def active_plans(session: AsyncSession) -> list[Plan]:
    return list((await session.scalars(select(Plan).where(Plan.is_active.is_(True)).order_by(Plan.rank))).all())


async def resolve_plan(session: AsyncSession, user: User) -> Plan:
    """The user's plan. Until subscriptions exist (Phase 6) everyone is on FREE."""
    plan = await get_plan(session, FREE)
    if plan is None:
        raise RuntimeError("the FREE plan is missing: run scripts/seed.py")
    return plan


async def get_feature(session: AsyncSession, key: str) -> Feature | None:
    return await session.scalar(select(Feature).where(Feature.key == key))


async def plan_value(session: AsyncSession, plan: Plan, feature: Feature) -> Any:
    """The plan's value for a feature, else the feature's default."""
    row = await session.get(PlanFeature, (plan.id, feature.id))
    return row.value if row is not None else feature.default_value


async def lowest_plan_where(
    session: AsyncSession, feature: Feature, above_rank: int, satisfied: Callable[[Any], bool]
) -> Plan | None:
    """The cheapest active plan above `above_rank` whose value for the feature satisfies the request."""
    for plan in await active_plans(session):
        if plan.rank > above_rank and satisfied(await plan_value(session, plan, feature)):
            return plan
    return None


async def set_plan_value(
    session: AsyncSession,
    plan: Plan,
    feature: Feature,
    value: Any,
    *,
    actor_type: audit.ActorType,
    actor_id: str,
) -> None:
    """Admin change of a plan's feature value (audited)."""
    value = validate_value(feature, value)
    row = await session.get(PlanFeature, (plan.id, feature.id))
    before = row.value if row is not None else None
    if row is None:
        session.add(PlanFeature(plan_id=plan.id, feature_id=feature.id, value=value))
    else:
        row.value = value
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="ADMIN_CHANGED_FEATURE_LIMIT",
        target_type="feature",
        target_id=str(feature.id),
        metadata={"feature": feature.key, "plan": plan.code, "from": before, "to": value},
    )


# ---------- seed helpers (never overwrite existing rows) ----------


async def insert_plan_if_missing(session: AsyncSession, seed: PlanSeed) -> bool:
    stmt = (
        insert(Plan)
        .values(
            id=uuid7(),
            code=seed.code,
            name_fa=seed.name_fa,
            name_en=seed.name_en,
            rank=seed.rank,
            is_active=seed.is_active,
        )
        .on_conflict_do_nothing(index_elements=[Plan.code])
        .returning(Plan.id)
    )
    return (await session.scalar(stmt)) is not None


async def insert_feature_if_missing(session: AsyncSession, seed: FeatureSeed, product_id: Any) -> bool:
    if seed.value_type not in VALUE_TYPES or seed.reset_period not in RESET_PERIODS:
        raise InvalidFeatureValue(f"bad type or reset period for {seed.key}")
    probe = Feature(key=seed.key, value_type=seed.value_type, allowed_values=seed.allowed_values)
    validate_value(probe, seed.default_value)
    stmt = (
        insert(Feature)
        .values(
            id=uuid7(),
            key=seed.key,
            product_id=product_id,
            value_type=seed.value_type,
            allowed_values=seed.allowed_values,
            default_value=seed.default_value,
            reset_period=seed.reset_period,
            grace_period_seconds=seed.grace_period_seconds,
            description=seed.description,
        )
        .on_conflict_do_nothing(index_elements=[Feature.key])
        .returning(Feature.id)
    )
    return (await session.scalar(stmt)) is not None


async def insert_plan_value_if_missing(session: AsyncSession, plan: Plan, feature: Feature, value: Any) -> bool:
    value = validate_value(feature, value)
    stmt = (
        insert(PlanFeature)
        .values(plan_id=plan.id, feature_id=feature.id, value=value)
        .on_conflict_do_nothing(index_elements=[PlanFeature.plan_id, PlanFeature.feature_id])
        .returning(PlanFeature.plan_id)
    )
    return (await session.scalar(stmt)) is not None
