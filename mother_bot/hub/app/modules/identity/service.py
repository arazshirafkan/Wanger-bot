"""identity service: users are upserted by telegram_user_id; usernames are display data."""

from __future__ import annotations

import secrets
import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.ids import uuid7
from app.core.time import utcnow
from app.modules.audit import service as audit
from app.modules.identity.models import LOCALES, User
from app.modules.identity.schemas import TelegramProfile


def resolve_locale(user: User) -> str:
    """preferred_locale → Telegram language_code → the default (fa)."""
    if user.preferred_locale in LOCALES:
        return user.preferred_locale
    lang = (user.language_code or "").split("-")[0].lower()
    if lang in LOCALES:
        return lang
    return get_settings().default_locale


async def get_by_telegram_id(session: AsyncSession, telegram_user_id: int) -> User | None:
    return await session.scalar(select(User).where(User.telegram_user_id == telegram_user_id))


async def get(session: AsyncSession, user_id: uuid.UUID) -> User | None:
    return await session.get(User, user_id)


async def upsert_from_telegram(session: AsyncSession, profile: TelegramProfile, *, seen: bool = True) -> User:
    """Creates the user or refreshes the profile fields; one atomic statement (safe under concurrency)."""
    now = utcnow()
    values = {
        "telegram_user_id": profile.telegram_user_id,
        "username": profile.username,
        "first_name": profile.first_name,
        "last_name": profile.last_name,
        "language_code": profile.language_code,
        "last_seen_at": now if seen else None,
    }
    update = {k: v for k, v in values.items() if k != "telegram_user_id" and (k != "last_seen_at" or seen)}
    update["updated_at"] = now
    stmt = (
        insert(User)
        .values(id=uuid7(), **values)
        .on_conflict_do_update(index_elements=[User.telegram_user_id], set_=update)
        .returning(User)
    )
    return (await session.scalars(stmt, execution_options={"populate_existing": True})).one()


async def ensure_user(session: AsyncSession, telegram_user_id: int) -> User:
    """A row for someone known only by id (e.g. a bootstrap admin before their first /start)."""
    existing = await get_by_telegram_id(session, telegram_user_id)
    if existing:
        return existing
    return await upsert_from_telegram(session, TelegramProfile(telegram_user_id=telegram_user_id), seen=False)


async def set_status(
    session: AsyncSession, user: User, status: str, *, actor_type: audit.ActorType, actor_id: str
) -> User:
    if status not in ("active", "blocked"):
        raise ValueError("status must be active or blocked (use anonymize for deletion)")
    before = user.status
    user.status = status
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="ADMIN_CHANGED_USER_STATUS",
        target_type="user",
        target_id=str(user.id),
        metadata={"from": before, "to": status},
    )
    return user


async def anonymize(session: AsyncSession, user: User, *, actor_type: audit.ActorType, actor_id: str) -> User:
    """Deletion: personal fields are cleared and the Telegram id is replaced by a unique negative placeholder
    (so a returning person starts fresh); the row stays for referential integrity (tickets, payments, audit)."""
    user.telegram_user_id = -(int(utcnow().timestamp() * 1000) * 1000 + secrets.randbelow(1000))
    user.username = user.first_name = user.last_name = user.language_code = user.preferred_locale = None
    user.status = "deleted"
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="USER_ANONYMIZED",
        target_type="user",
        target_id=str(user.id),
    )
    return user
