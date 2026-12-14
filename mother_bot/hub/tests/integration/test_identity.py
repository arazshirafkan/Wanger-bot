from __future__ import annotations

import pytest
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.audit import service as audit
from app.modules.identity import service as identity
from app.modules.identity.models import User
from app.modules.identity.schemas import TelegramProfile


async def test_create_retrieve_and_upsert(session: AsyncSession) -> None:
    u = await identity.upsert_from_telegram(
        session, TelegramProfile(telegram_user_id=111, username="ali", first_name="علی", language_code="en-US")
    )
    await session.commit()
    assert u.status == "active"
    assert identity.resolve_locale(u) == "en"
    again = await identity.upsert_from_telegram(session, TelegramProfile(telegram_user_id=111, username="ali_new"))
    await session.commit()
    assert again.id == u.id
    assert again.username == "ali_new"
    found = await identity.get_by_telegram_id(session, 111)
    assert found is not None
    assert found.id == u.id


async def test_locale_resolution_order(session: AsyncSession) -> None:
    u = await identity.upsert_from_telegram(session, TelegramProfile(telegram_user_id=222, language_code="de"))
    assert identity.resolve_locale(u) == "fa"  # unsupported language → default
    u.preferred_locale = "en"
    assert identity.resolve_locale(u) == "en"


async def test_duplicate_telegram_id_is_rejected_by_the_database(session: AsyncSession) -> None:
    session.add(User(telegram_user_id=333))
    await session.commit()
    session.add(User(telegram_user_id=333))
    with pytest.raises(IntegrityError):
        await session.commit()
    await session.rollback()


async def test_usernames_are_not_identity(session: AsyncSession) -> None:
    a = await identity.upsert_from_telegram(session, TelegramProfile(telegram_user_id=1, username="same"))
    b = await identity.upsert_from_telegram(session, TelegramProfile(telegram_user_id=2, username="same"))
    await session.commit()
    assert a.id != b.id


async def test_anonymize_keeps_the_row_and_frees_the_telegram_id(session: AsyncSession) -> None:
    u = await identity.upsert_from_telegram(
        session, TelegramProfile(telegram_user_id=444, username="x", first_name="X")
    )
    await identity.anonymize(session, u, actor_type="system", actor_id="test")
    await session.commit()
    assert u.status == "deleted"
    assert u.telegram_user_id < 0
    assert (u.username, u.first_name) == (None, None)
    assert await identity.get_by_telegram_id(session, 444) is None
    fresh = await identity.upsert_from_telegram(session, TelegramProfile(telegram_user_id=444))
    await session.commit()
    assert fresh.id != u.id
    assert [e.action for e in await audit.recent(session)] == ["USER_ANONYMIZED"]


async def test_audit_log_is_append_only(session: AsyncSession) -> None:
    entry = await audit.record(session, actor_type="system", actor_id="t", action="X", metadata={"token": "secret"})
    await session.commit()
    assert entry.meta == {"token": "[REDACTED]"}
    with pytest.raises(Exception, match="append-only"):
        await session.execute(update(type(entry)).values(action="Y"))
    await session.rollback()
