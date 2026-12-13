"""products service: the catalog. The operational status column is written only through
`set_operational_status` (by the services module, from heartbeats) and `set_maintenance` (admins)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import uuid7
from app.modules.audit import service as audit
from app.modules.products.models import LIFECYCLE, OPERATIONAL, Product


@dataclass(frozen=True)
class ProductSeed:
    slug: str
    name_fa: str
    name_en: str
    category: str
    sort_order: int
    description_fa: str = ""
    description_en: str = ""
    lifecycle_status: str = "planned"


async def get(session: AsyncSession, product_id: uuid.UUID) -> Product | None:
    return await session.get(Product, product_id)


async def get_by_slug(session: AsyncSession, slug: str) -> Product | None:
    return await session.scalar(select(Product).where(Product.slug == slug))


async def list_products(session: AsyncSession, *, include_hidden: bool = False) -> list[Product]:
    stmt = select(Product).order_by(Product.sort_order, Product.slug)
    if not include_hidden:
        stmt = stmt.where(Product.is_public.is_(True))
    return list((await session.scalars(stmt)).all())


async def insert_if_missing(session: AsyncSession, seed: ProductSeed) -> bool:
    """Seed helper: creates the product unless the slug exists (an existing row is never overwritten)."""
    if seed.lifecycle_status not in LIFECYCLE:
        raise ValueError(f"unknown lifecycle status {seed.lifecycle_status}")
    stmt = (
        insert(Product)
        .values(
            id=uuid7(),
            slug=seed.slug,
            name_fa=seed.name_fa,
            name_en=seed.name_en,
            category=seed.category,
            sort_order=seed.sort_order,
            description_fa=seed.description_fa,
            description_en=seed.description_en,
            lifecycle_status=seed.lifecycle_status,
        )
        .on_conflict_do_nothing(index_elements=[Product.slug])
        .returning(Product.id)
    )
    return (await session.scalar(stmt)) is not None


def is_available(product: Product) -> bool:
    """A retired product answers no entitlement checks."""
    return product.lifecycle_status != "retired"


async def set_operational_status(session: AsyncSession, product: Product, computed: str) -> str | None:
    """Stores the status computed from heartbeats (maintenance mode wins). Returns the old status if it changed."""
    if computed not in OPERATIONAL:
        raise ValueError(f"unknown operational status {computed}")
    effective = "maintenance" if product.maintenance_mode else computed
    if effective == product.operational_status:
        return None
    before = product.operational_status
    product.operational_status = effective
    await session.flush()
    await audit.record(
        session,
        actor_type="system",
        actor_id="heartbeat",
        action="PRODUCT_STATUS_CHANGED",
        target_type="product",
        target_id=str(product.id),
        metadata={"slug": product.slug, "from": before, "to": effective},
    )
    return before


async def set_maintenance(
    session: AsyncSession,
    product: Product,
    on: bool,
    *,
    computed: str,
    actor_type: audit.ActorType,
    actor_id: str,
) -> Product:
    """Admins switch maintenance mode; `computed` is the heartbeat-based status to fall back to when it ends."""
    product.maintenance_mode = on
    product.operational_status = "maintenance" if on else computed
    await session.flush()
    await audit.record(
        session,
        actor_type=actor_type,
        actor_id=actor_id,
        action="ADMIN_SET_MAINTENANCE",
        target_type="product",
        target_id=str(product.id),
        metadata={"slug": product.slug, "maintenance": on},
    )
    return product
