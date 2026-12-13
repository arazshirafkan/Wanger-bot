"""Roles are scoped by product and checked in the service layer; bootstrap is idempotent and audited."""

from __future__ import annotations

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.main import bootstrap_admins
from app.modules.admin import service as admin
from app.modules.admin.models import UserRole
from app.modules.audit import service as audit
from app.modules.products import service as products
from tests.helpers import make_user


async def test_product_scoped_roles_never_reach_other_products(session: AsyncSession, seeded: None) -> None:
    music = await products.get_by_slug(session, "music")
    security = await products.get_by_slug(session, "security")
    assert music
    assert security
    agent = await make_user(session, 3001)
    await admin.grant(session, agent, admin.SUPPORT_AGENT, music.id, actor_type="system", actor_id="t")
    await session.commit()
    assert await admin.has_role(session, agent, (admin.SUPPORT_AGENT,), music.id)
    assert not await admin.has_role(session, agent, (admin.SUPPORT_AGENT,), security.id)
    assert not await admin.has_role(session, agent, (admin.PRODUCT_ADMIN,), music.id)
    assert not await admin.has_role(session, agent, (admin.SUPPORT_AGENT,), None)
    boss = await make_user(session, 3002)
    await admin.grant(session, boss, admin.SUPER_ADMIN, None, actor_type="system", actor_id="t")
    assert await admin.has_role(session, boss, (admin.SUPPORT_AGENT,), security.id)


async def test_role_scope_rules(session: AsyncSession, seeded: None) -> None:
    music = await products.get_by_slug(session, "music")
    assert music is not None
    user = await make_user(session, 3003)
    with pytest.raises(admin.InvalidRole):
        await admin.grant(session, user, admin.SUPER_ADMIN, music.id, actor_type="system", actor_id="t")
    with pytest.raises(admin.InvalidRole):
        await admin.grant(session, user, admin.PRODUCT_ADMIN, None, actor_type="system", actor_id="t")
    session.add(UserRole(user_id=user.id, role=admin.PRODUCT_ADMIN, product_id=None))  # the database refuses it too
    with pytest.raises(IntegrityError):
        await session.flush()
    await session.rollback()


async def test_grant_is_idempotent_and_audited(session: AsyncSession, seeded: None) -> None:
    music = await products.get_by_slug(session, "music")
    assert music is not None
    user = await make_user(session, 3004)
    assert await admin.grant(session, user, admin.PRODUCT_ADMIN, music.id, actor_type="user", actor_id="boss")
    assert not await admin.grant(session, user, admin.PRODUCT_ADMIN, music.id, actor_type="user", actor_id="boss")
    assert await admin.revoke(session, user, admin.PRODUCT_ADMIN, music.id, actor_type="user", actor_id="boss")
    await session.commit()
    assert [e.action for e in await audit.recent(session)] == ["ADMIN_REVOKED_ROLE", "ADMIN_GRANTED_ROLE"]


async def test_bootstrap_super_admins(session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "bootstrap_super_admin_telegram_ids", "5557901897, 42")
    await bootstrap_admins(settings)
    await bootstrap_admins(settings)  # idempotent
    from app.modules.identity import service as identity

    owner = await identity.get_by_telegram_id(session, 5557901897)
    assert owner is not None
    roles = await admin.roles_of(session, owner)
    assert [(r.role, r.product_id) for r in roles] == [(admin.SUPER_ADMIN, None)]
    grants = [e for e in await audit.recent(session) if e.action == "ADMIN_GRANTED_ROLE"]
    assert len(grants) == 2
    assert all(e.actor_id == "bootstrap" for e in grants)
