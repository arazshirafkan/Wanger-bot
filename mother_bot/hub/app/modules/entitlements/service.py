"""entitlements: computed, never stored.

    user → plan (FREE until subscriptions exist) → plan value or feature default → admin override → usage → decision

Quota features (int with a daily/monthly reset) are counted in `usage_counters`. `consume` checks and counts in
one conditional UPSERT, so two concurrent requests can never both take the last unit. Every usage report carries
an idempotency key, unique per service identity; a repeated key returns the original result and counts nothing.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import and_, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, PermissionDeniedError
from app.core.ids import uuid7
from app.core.time import add_month, start_of_day, start_of_month, utcnow
from app.modules.audit import service as audit
from app.modules.entitlements.models import EntitlementOverride, UsageCounter, UsageLog
from app.modules.identity import service as identity
from app.modules.identity.models import User
from app.modules.plans import service as plans
from app.modules.plans.models import UNLIMITED, Feature, Plan
from app.modules.products import service as products
from app.modules.products.models import Product
from app.modules.services.service import ServiceContext


class FeatureForbidden(PermissionDeniedError):
    code = "FEATURE_FORBIDDEN"


class FeatureNotConsumable(AppError):
    code = "FEATURE_NOT_CONSUMABLE"


class IdempotencyKeyReused(ConflictError):
    code = "IDEMPOTENCY_KEY_REUSED"


@dataclass(frozen=True)
class Decision:
    allowed: bool
    reason: str | None = None
    plan: str | None = None
    value: Any = None
    remaining: int | None = None
    resets_at: datetime | None = None
    upgrade_to: str | None = None
    cache_ttl_seconds: int = 0
    grace_period_seconds: int = 0


@dataclass(frozen=True)
class Resolved:
    user: User
    feature: Feature
    product: Product
    plan: Plan
    value: Any


@dataclass(frozen=True)
class UsageResult:
    recorded: bool
    replayed: bool
    allowed: bool
    reason: str | None = None
    plan: str | None = None
    remaining: int | None = None
    resets_at: datetime | None = None
    upgrade_to: str | None = None


def is_quota(feature: Feature) -> bool:
    return feature.value_type == "int" and feature.reset_period != "none"


def period_bounds(feature: Feature, now: datetime) -> tuple[datetime | None, datetime | None]:
    """The current period of a quota feature in UTC: (start, next reset)."""
    if feature.reset_period == "daily":
        start = start_of_day(now)
        return start, start + timedelta(days=1)
    if feature.reset_period == "monthly":
        start = start_of_month(now)
        return start, add_month(start)
    return None, None


async def active_override(session: AsyncSession, user: User, feature: Feature) -> EntitlementOverride | None:
    now = utcnow()
    return await session.scalar(
        select(EntitlementOverride)
        .where(
            EntitlementOverride.user_id == user.id,
            EntitlementOverride.feature_id == feature.id,
            or_(EntitlementOverride.expires_at.is_(None), EntitlementOverride.expires_at > now),
        )
        .order_by(EntitlementOverride.created_at.desc(), EntitlementOverride.id.desc())
        .limit(1)
    )


async def grant_override(
    session: AsyncSession,
    user: User,
    feature: Feature,
    value: Any,
    *,
    reason: str,
    expires_at: datetime | None,
    actor_type: audit.ActorType,
    actor_id: str,
    created_by: uuid.UUID | None = None,
) -> EntitlementOverride:
    """An admin grant for one user (e.g. support compensation); audited."""
    value = plans.validate_value(feature, value)
    if not reason.strip():
        raise ValueError("an override needs a reason")
    row = EntitlementOverride(
        user_id=user.id,
        feature_id=feature.id,
        value=value,
        expires_at=expires_at,
        reason=reason.strip()[:500],
        created_by=created_by,
    )
    session.add(row)
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="ADMIN_GRANTED_OVERRIDE",
        target_type="user",
        target_id=str(user.id),
        metadata={
            "feature": feature.key,
            "value": value,
            "expires_at": expires_at.isoformat() if expires_at else None,
            "reason": row.reason,
        },
    )
    return row


async def _resolve(
    session: AsyncSession, ctx: ServiceContext, telegram_user_id: int, feature_key: str
) -> Resolved | Decision:
    """Everything a decision needs, or an early denial."""
    feature = await plans.get_feature(session, feature_key)
    if feature is None:
        return Decision(False, "UNKNOWN_FEATURE")
    if feature.product_id != ctx.product_id:
        raise FeatureForbidden("This feature belongs to another product")
    grace = feature.grace_period_seconds
    product = await products.get(session, ctx.product_id)
    if product is None or not products.is_available(product):
        return Decision(False, "PRODUCT_UNAVAILABLE", grace_period_seconds=grace)
    user = await identity.get_by_telegram_id(session, telegram_user_id)
    if user is None:
        return Decision(False, "USER_NOT_FOUND", grace_period_seconds=grace)
    ttl = get_settings().entitlement_cache_ttl_seconds
    plan = await plans.resolve_plan(session, user)
    if user.status != "active":
        return Decision(False, "USER_BLOCKED", plan=plan.code, cache_ttl_seconds=ttl, grace_period_seconds=grace)
    if product.minimum_plan_id is not None:
        minimum = await session.get(Plan, product.minimum_plan_id)
        if minimum is not None and plan.rank < minimum.rank:
            upgrade = (
                minimum
                if minimum.is_active
                else await plans.lowest_plan_where(session, feature, minimum.rank - 1, lambda _v: True)
            )
            return Decision(
                False,
                "SUBSCRIPTION_REQUIRED",
                plan=plan.code,
                upgrade_to=upgrade.code if upgrade else None,
                cache_ttl_seconds=ttl,
                grace_period_seconds=grace,
            )
    override = await active_override(session, user, feature)
    value = override.value if override is not None else await plans.plan_value(session, plan, feature)
    return Resolved(user=user, feature=feature, product=product, plan=plan, value=value)


async def _used(session: AsyncSession, user: User, feature: Feature, period_start: datetime | None) -> int:
    if period_start is None:
        return 0
    used = await session.scalar(
        select(UsageCounter.used).where(
            UsageCounter.user_id == user.id,
            UsageCounter.feature_id == feature.id,
            UsageCounter.period_start == period_start,
        )
    )
    return int(used or 0)


async def _decide(session: AsyncSession, r: Resolved, quantity: int) -> Decision:
    f, value = r.feature, r.value
    ttl = get_settings().entitlement_cache_ttl_seconds
    base = Decision(
        True,
        plan=r.plan.code,
        value=value,
        cache_ttl_seconds=ttl,
        grace_period_seconds=f.grace_period_seconds,
    )
    if f.value_type == "bool":
        if value is True:
            return base
        upgrade = await plans.lowest_plan_where(session, f, r.plan.rank, lambda v: v is True)
        return replace(
            base, allowed=False, reason="FEATURE_NOT_AVAILABLE", upgrade_to=upgrade.code if upgrade else None
        )
    if f.value_type == "enum":
        return base
    if not is_quota(f):  # a limit: quantity is the total the product wants to have (e.g. groups after adding one)
        if value == UNLIMITED or quantity <= value:
            return base
        upgrade = await plans.lowest_plan_where(session, f, r.plan.rank, lambda v: v == UNLIMITED or v >= quantity)
        return replace(base, allowed=False, reason="PLAN_LIMIT_REACHED", upgrade_to=upgrade.code if upgrade else None)
    # a quota: never cache the answer (only consume is authoritative)
    start, resets_at = period_bounds(f, utcnow())
    base = replace(base, cache_ttl_seconds=0, resets_at=resets_at)
    if value == UNLIMITED:
        return base
    used = await _used(session, r.user, f, start)
    remaining = max(0, value - used)
    if remaining >= quantity:
        return replace(base, remaining=remaining)
    upgrade = await plans.lowest_plan_where(session, f, r.plan.rank, lambda v: v == UNLIMITED or v >= used + quantity)
    return replace(
        base,
        allowed=False,
        reason="PLAN_LIMIT_REACHED",
        remaining=remaining,
        upgrade_to=upgrade.code if upgrade else None,
    )


async def check(
    session: AsyncSession, ctx: ServiceContext, telegram_user_id: int, feature_key: str, quantity: int = 1
) -> Decision:
    resolved = await _resolve(session, ctx, telegram_user_id, feature_key)
    if isinstance(resolved, Decision):
        return resolved
    return await _decide(session, resolved, quantity)


# ---------- usage ----------


class _Duplicate(Exception):
    pass


class _Denied(Exception):
    def __init__(self, result: UsageResult) -> None:
        self.result = result


async def _replay(
    session: AsyncSession,
    ctx: ServiceContext,
    key: str,
    telegram_user_id: int,
    feature_key: str,
    quantity: int,
    operation: str,
) -> UsageResult | None:
    row = await session.scalar(
        select(UsageLog).where(UsageLog.service_identity_id == ctx.identity_id, UsageLog.idempotency_key == key)
    )
    if row is None:
        return None
    feature = await session.get(Feature, row.feature_id)
    user = await identity.get(session, row.user_id)
    same = (
        feature is not None
        and feature.key == feature_key
        and user is not None
        and user.telegram_user_id == telegram_user_id
        and row.quantity == quantity
        and row.operation == operation
    )
    if not same:
        raise IdempotencyKeyReused("This idempotency key was already used for a different request")
    assert feature is not None
    resets_at = None
    if row.period_start is not None:
        resets_at = period_bounds(feature, row.period_start)[1]
    plan = await plans.resolve_plan(session, user) if user is not None else None
    return UsageResult(
        recorded=True,
        replayed=True,
        allowed=True,
        plan=plan.code if plan else None,
        remaining=row.remaining_after,
        resets_at=resets_at,
    )


async def record_usage(
    session: AsyncSession,
    ctx: ServiceContext,
    *,
    telegram_user_id: int,
    feature_key: str,
    quantity: int,
    idempotency_key: str,
    consume: bool,
) -> UsageResult:
    """`consume=True`: check-and-count atomically (denied when the quota can't cover `quantity`).
    `consume=False`: report usage that already happened (counted even past the limit, e.g. buffered during an
    outage)."""
    operation = "consume" if consume else "report"
    replay = await _replay(session, ctx, idempotency_key, telegram_user_id, feature_key, quantity, operation)
    if replay is not None:
        return replay
    resolved = await _resolve(session, ctx, telegram_user_id, feature_key)
    if isinstance(resolved, Decision):
        return UsageResult(
            recorded=False,
            replayed=False,
            allowed=False,
            reason=resolved.reason,
            plan=resolved.plan,
            upgrade_to=resolved.upgrade_to,
        )
    f = resolved.feature
    if consume and not is_quota(f):
        raise FeatureNotConsumable("Only int features with a daily or monthly reset can be consumed")
    start, resets_at = period_bounds(f, utcnow())
    value = resolved.value
    try:
        async with session.begin_nested():
            log_id = await session.scalar(
                insert(UsageLog)
                .values(
                    id=uuid7(),
                    user_id=resolved.user.id,
                    product_id=ctx.product_id,
                    feature_id=f.id,
                    service_identity_id=ctx.identity_id,
                    operation=operation,
                    quantity=quantity,
                    idempotency_key=idempotency_key,
                    period_start=start,
                )
                .on_conflict_do_nothing(index_elements=[UsageLog.service_identity_id, UsageLog.idempotency_key])
                .returning(UsageLog.id)
            )
            if log_id is None:
                raise _Duplicate
            remaining: int | None = None
            if is_quota(f):
                assert start is not None
                limited = consume and value != UNLIMITED
                used = await _add_to_counter(
                    session, resolved.user.id, f.id, start, quantity, limit=value if limited else None
                )
                if used is None:
                    current = await _used(session, resolved.user, f, start)
                    upgrade = await plans.lowest_plan_where(
                        session, f, resolved.plan.rank, lambda v: v == UNLIMITED or v >= current + quantity
                    )
                    raise _Denied(
                        UsageResult(
                            recorded=False,
                            replayed=False,
                            allowed=False,
                            reason="PLAN_LIMIT_REACHED",
                            plan=resolved.plan.code,
                            remaining=max(0, value - current),
                            resets_at=resets_at,
                            upgrade_to=upgrade.code if upgrade else None,
                        )
                    )
                remaining = None if value == UNLIMITED else max(0, value - used)
                await session.execute(update(UsageLog).where(UsageLog.id == log_id).values(remaining_after=remaining))
    except _Duplicate:
        replay = await _replay(session, ctx, idempotency_key, telegram_user_id, feature_key, quantity, operation)
        assert replay is not None
        return replay
    except _Denied as denied:
        return denied.result
    return UsageResult(
        recorded=True,
        replayed=False,
        allowed=True,
        plan=resolved.plan.code,
        remaining=remaining,
        resets_at=resets_at,
    )


async def _add_to_counter(
    session: AsyncSession,
    user_id: uuid.UUID,
    feature_id: uuid.UUID,
    period_start: datetime,
    quantity: int,
    *,
    limit: int | None,
) -> int | None:
    """Adds `quantity` to the period's counter in one statement. With `limit`, only if the total stays within it
    (the row lock makes concurrent requests see each other's increments). Returns the new total, or None."""
    if limit is not None and quantity > limit:
        return None
    stmt = insert(UsageCounter).values(user_id=user_id, feature_id=feature_id, period_start=period_start, used=quantity)
    upsert = stmt.on_conflict_do_update(
        index_elements=[UsageCounter.user_id, UsageCounter.feature_id, UsageCounter.period_start],
        set_={"used": UsageCounter.used + stmt.excluded.used, "updated_at": text("now()")},
        where=and_(UsageCounter.used + stmt.excluded.used <= limit) if limit is not None else None,
    ).returning(UsageCounter.used)
    used = await session.scalar(upsert)
    return None if used is None else int(used)
