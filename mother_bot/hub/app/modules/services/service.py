"""services: service identities (credentials of product services), heartbeats and health.

Tokens are shown once at creation/rotation and stored as SHA-256 only. Rotation keeps the previous token valid
for an overlap window. A product's operational status is computed from its services' statuses; the sweeper turns
silent services `degraded` and then `offline`; admin maintenance mode overrides everything (products module).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_token, new_service_token, token_matches, token_prefix
from app.core.time import utcnow
from app.modules.audit import service as audit
from app.modules.products import service as products
from app.modules.products.models import Product
from app.modules.services.models import ServiceIdentity, ServiceStatus

# Scopes a service identity can hold (later phases add jobs:*, tickets:create).
SCOPES = frozenset({"entitlements:check", "usage:write", "heartbeat:write", "users:sync"})
LAST_USED_WRITE_EVERY = timedelta(seconds=60)


class InvalidServiceConfig(ValueError):
    pass


@dataclass(frozen=True)
class ServiceContext:
    identity_id: uuid.UUID
    service_id: str
    product_id: uuid.UUID
    product_slug: str
    scopes: frozenset[str]


async def get_identity(session: AsyncSession, service_id: str) -> ServiceIdentity | None:
    return await session.scalar(select(ServiceIdentity).where(ServiceIdentity.service_id == service_id))


async def create_identity(
    session: AsyncSession,
    service_id: str,
    product: Product,
    scopes: list[str],
    *,
    actor_type: audit.ActorType,
    actor_id: str,
) -> tuple[ServiceIdentity, str]:
    """Creates a service identity. Returns it and the token — the only time the token exists in clear."""
    unknown = set(scopes) - SCOPES
    if unknown or not scopes:
        raise InvalidServiceConfig(f"unknown or empty scopes: {sorted(unknown) or scopes}")
    if await get_identity(session, service_id):
        raise InvalidServiceConfig(f"service id {service_id} already exists")
    token = new_service_token()
    identity = ServiceIdentity(
        service_id=service_id,
        product_id=product.id,
        token_hash=hash_token(token),
        token_prefix=token_prefix(token),
        scopes=sorted(set(scopes)),
    )
    session.add(identity)
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="SERVICE_IDENTITY_CREATED",
        target_type="service",
        target_id=service_id,
        metadata={"product": product.slug, "scopes": identity.scopes, "token_prefix": identity.token_prefix},
    )
    return identity, token


async def authenticate(session: AsyncSession, service_id: str, token: str) -> ServiceContext | None:
    """The service's context if the token is its current (or still-overlapping previous) token and it's active."""
    identity = await get_identity(session, service_id)
    now = utcnow()
    current_ok = token_matches(token, identity.token_hash if identity else None)
    previous_ok = (
        identity is not None
        and identity.previous_token_hash is not None
        and identity.previous_token_expires_at is not None
        and identity.previous_token_expires_at > now
        and token_matches(token, identity.previous_token_hash)
    )
    if identity is None or not identity.is_active or not (current_ok or previous_ok):
        return None
    product = await products.get(session, identity.product_id)
    if product is None:
        return None
    if identity.last_used_at is None or now - identity.last_used_at >= LAST_USED_WRITE_EVERY:
        identity.last_used_at = now
        await session.flush()
    return ServiceContext(
        identity_id=identity.id,
        service_id=identity.service_id,
        product_id=product.id,
        product_slug=product.slug,
        scopes=frozenset(identity.scopes),
    )


async def rotate(
    session: AsyncSession,
    identity: ServiceIdentity,
    *,
    overlap_seconds: int,
    actor_type: audit.ActorType,
    actor_id: str,
) -> str:
    """A new token; the old one keeps working for `overlap_seconds` (0 = stops at once). Returns the new token."""
    if overlap_seconds < 0:
        raise InvalidServiceConfig("overlap must be ≥ 0")
    token = new_service_token()
    now = utcnow()
    identity.previous_token_hash = identity.token_hash if overlap_seconds else None
    identity.previous_token_expires_at = now + timedelta(seconds=overlap_seconds) if overlap_seconds else None
    identity.token_hash = hash_token(token)
    identity.token_prefix = token_prefix(token)
    identity.rotated_at = now
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="SERVICE_TOKEN_ROTATED",
        target_type="service",
        target_id=identity.service_id,
        metadata={"token_prefix": identity.token_prefix, "overlap_seconds": overlap_seconds},
    )
    return token


async def revoke(
    session: AsyncSession, identity: ServiceIdentity, *, actor_type: audit.ActorType, actor_id: str
) -> None:
    identity.is_active = False
    identity.previous_token_hash = None
    identity.previous_token_expires_at = None
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="SERVICE_REVOKED",
        target_type="service",
        target_id=identity.service_id,
    )


# ---------- health ----------


async def _service_statuses(session: AsyncSession, product_id: uuid.UUID) -> list[str]:
    rows = await session.scalars(
        select(ServiceStatus.status)
        .join(ServiceIdentity, ServiceIdentity.id == ServiceStatus.service_identity_id)
        .where(ServiceIdentity.product_id == product_id, ServiceIdentity.is_active.is_(True))
    )
    return list(rows.all())


def aggregate(statuses: list[str]) -> str:
    """unknown without heartbeats; the common status when all agree; degraded when they differ."""
    if not statuses:
        return "unknown"
    first = statuses[0]
    return first if all(s == first for s in statuses) else "degraded"


async def recompute_product_status(session: AsyncSession, product_id: uuid.UUID) -> str:
    product = await products.get(session, product_id)
    if product is None:
        return "unknown"
    computed = aggregate(await _service_statuses(session, product_id))
    await products.set_operational_status(session, product, computed)
    return product.operational_status


async def computed_product_status(session: AsyncSession, product_id: uuid.UUID) -> str:
    """The heartbeat-based status, ignoring maintenance mode (what it returns to when maintenance ends)."""
    return aggregate(await _service_statuses(session, product_id))


async def heartbeat(
    session: AsyncSession, ctx: ServiceContext, status: str, version: str | None, details: dict[str, Any]
) -> tuple[ServiceStatus, str]:
    """Records a heartbeat (one atomic upsert); returns the service status row and the product's status."""
    now = utcnow()
    previous = await session.get(ServiceStatus, ctx.identity_id)
    before = previous.status if previous else "unknown"
    stmt = (
        insert(ServiceStatus)
        .values(
            service_identity_id=ctx.identity_id,
            status=status,
            reported_status=status,
            version=version,
            last_heartbeat_at=now,
            details=details,
            changed_at=now,
        )
        .on_conflict_do_update(
            index_elements=[ServiceStatus.service_identity_id],
            set_={
                "status": status,
                "reported_status": status,
                "version": version,
                "last_heartbeat_at": now,
                "details": details,
                "changed_at": _changed_at(before, status, now, previous.changed_at if previous else now),
            },
        )
        .returning(ServiceStatus)
    )
    row = (await session.scalars(stmt, execution_options={"populate_existing": True})).one()
    if before != status:
        await audit.record(
            session,
            actor_type="service",
            actor_id=ctx.service_id,
            action="SERVICE_STATUS_CHANGED",
            target_type="service",
            target_id=ctx.service_id,
            metadata={"from": before, "to": status, "version": version},
        )
    product_status = await recompute_product_status(session, ctx.product_id)
    return row, product_status


def _changed_at(before: str, after: str, now: Any, previous: Any) -> Any:
    return now if before != after else previous


async def sweep(session: AsyncSession) -> list[tuple[str, str, str]]:
    """Marks silent services: online → degraded after HEARTBEAT_DEGRADED_AFTER, anything → offline after
    HEARTBEAT_OFFLINE_AFTER. Returns [(service_id, from, to)]. Safe to run concurrently with heartbeats: an update
    only applies if no heartbeat arrived since the row was read."""
    settings = get_settings()
    now = utcnow()
    degraded_before = now - timedelta(seconds=settings.heartbeat_degraded_after_seconds)
    offline_before = now - timedelta(seconds=settings.heartbeat_offline_after_seconds)
    rows = (
        await session.execute(
            select(ServiceStatus, ServiceIdentity.service_id, ServiceIdentity.product_id)
            .join(ServiceIdentity, ServiceIdentity.id == ServiceStatus.service_identity_id)
            .where(ServiceStatus.status != "offline", ServiceStatus.last_heartbeat_at < degraded_before)
        )
    ).all()
    changes: list[tuple[str, str, str]] = []
    products_touched: set[uuid.UUID] = set()
    for status_row, service_id, product_id in rows:
        new = (
            "offline"
            if status_row.last_heartbeat_at < offline_before
            else ("degraded" if status_row.status == "online" else status_row.status)
        )
        if new == status_row.status:
            continue
        res = await session.execute(
            update(ServiceStatus)
            .where(
                ServiceStatus.service_identity_id == status_row.service_identity_id,
                ServiceStatus.last_heartbeat_at == status_row.last_heartbeat_at,
            )
            .values(status=new, changed_at=now)
        )
        if not getattr(res, "rowcount", 0):
            continue  # a heartbeat arrived meanwhile
        changes.append((service_id, status_row.status, new))
        products_touched.add(product_id)
        await audit.record(
            session,
            actor_type="system",
            actor_id="heartbeat-sweeper",
            action="SERVICE_STATUS_CHANGED",
            target_type="service",
            target_id=service_id,
            metadata={"from": status_row.status, "to": new},
        )
    session.expire_all()
    for product_id in products_touched:
        await recompute_product_status(session, product_id)
    return changes


async def set_product_maintenance(
    session: AsyncSession, product: Product, on: bool, *, actor_type: audit.ActorType, actor_id: str
) -> Product:
    """Admin maintenance switch for a product (falls back to the heartbeat-based status when it ends)."""
    return await products.set_maintenance(
        session,
        product,
        on,
        computed=await computed_product_status(session, product.id),
        actor_type=actor_type,
        actor_id=actor_id,
    )
