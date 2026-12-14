"""admin service: roles scoped by product. Authorization is checked here, on every action, never only in a UI."""

from __future__ import annotations

import uuid

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import uuid7
from app.modules.admin.models import ROLES, UserRole
from app.modules.audit import service as audit
from app.modules.identity import service as identity
from app.modules.identity.models import User

SUPER_ADMIN, PRODUCT_ADMIN, SUPPORT_AGENT = ROLES


class InvalidRole(ValueError):
    pass


def _check(role: str, product_id: uuid.UUID | None) -> None:
    if role not in ROLES:
        raise InvalidRole(f"unknown role {role}")
    if (role == SUPER_ADMIN) != (product_id is None):
        raise InvalidRole("SUPER_ADMIN is global (no product); PRODUCT_ADMIN and SUPPORT_AGENT need a product")


async def roles_of(session: AsyncSession, user: User) -> list[UserRole]:
    return list((await session.scalars(select(UserRole).where(UserRole.user_id == user.id))).all())


async def has_role(
    session: AsyncSession, user: User, roles: tuple[str, ...], product_id: uuid.UUID | None = None
) -> bool:
    """True if the user is SUPER_ADMIN, or holds one of `roles` for `product_id` (product-scoped roles never
    reach other products)."""
    for r in await roles_of(session, user):
        if r.role == SUPER_ADMIN:
            return True
        if r.role in roles and product_id is not None and r.product_id == product_id:
            return True
    return False


async def grant(
    session: AsyncSession,
    user: User,
    role: str,
    product_id: uuid.UUID | None,
    *,
    actor_type: audit.ActorType,
    actor_id: str,
    created_by: uuid.UUID | None = None,
) -> bool:
    """Grants a role (idempotent). Returns False if the user already had it."""
    _check(role, product_id)
    target = [UserRole.user_id] if product_id is None else [UserRole.user_id, UserRole.role, UserRole.product_id]
    where = UserRole.product_id.is_(None) if product_id is None else UserRole.product_id.is_not(None)
    stmt = (
        insert(UserRole)
        .values(id=uuid7(), user_id=user.id, role=role, product_id=product_id, created_by=created_by)
        .on_conflict_do_nothing(index_elements=target, index_where=where)
        .returning(UserRole.id)
    )
    created = (await session.scalar(stmt)) is not None
    if created:
        await audit.record(
            session,
            actor_type=actor_type,
            actor_id=actor_id,
            action="ADMIN_GRANTED_ROLE",
            target_type="user",
            target_id=str(user.id),
            metadata={"role": role, "product_id": str(product_id) if product_id else None},
        )
    return created


async def revoke(
    session: AsyncSession,
    user: User,
    role: str,
    product_id: uuid.UUID | None,
    *,
    actor_type: audit.ActorType,
    actor_id: str,
) -> bool:
    _check(role, product_id)
    scope = UserRole.product_id.is_(None) if product_id is None else UserRole.product_id == product_id
    res = await session.execute(delete(UserRole).where(UserRole.user_id == user.id, UserRole.role == role, scope))
    removed = bool(getattr(res, "rowcount", 0))
    if removed:
        await audit.record(
            session,
            actor_type=actor_type,
            actor_id=actor_id,
            action="ADMIN_REVOKED_ROLE",
            target_type="user",
            target_id=str(user.id),
            metadata={"role": role, "product_id": str(product_id) if product_id else None},
        )
    return removed


async def bootstrap_super_admins(session: AsyncSession, telegram_ids: list[int]) -> int:
    """Makes the configured Telegram ids SUPER_ADMIN (idempotent; audited as the system). Returns how many were new."""
    created = 0
    for tid in telegram_ids:
        user = await identity.ensure_user(session, tid)
        if await grant(session, user, SUPER_ADMIN, None, actor_type="system", actor_id="bootstrap"):
            created += 1
    return created
