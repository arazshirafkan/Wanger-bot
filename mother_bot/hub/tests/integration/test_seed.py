from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.plans import service as plans
from app.modules.plans.models import Feature, Plan, PlanFeature
from app.modules.products import service as products
from app.modules.products.models import Product
from app.seed import seed

SLUGS = [
    "security",
    "meme",
    "najva",
    "game",
    "music",
    "file_utility",
    "sticker",
    "trading",
    "architecture",
    "civil_engineering",
    "clothing",
]


async def _counts(session: AsyncSession) -> tuple[int, ...]:
    out = []
    for model in (Product, Plan, Feature, PlanFeature):
        out.append(await session.scalar(select(func.count()).select_from(model)))
    return tuple(int(c or 0) for c in out)


async def test_seed_creates_the_catalog_once(session: AsyncSession) -> None:
    first = await seed(session)
    await session.commit()
    assert (first.products, first.plans, first.features, first.plan_values) == (11, 4, 7, 28)
    counts = await _counts(session)
    again = await seed(session)
    await session.commit()
    assert (again.products, again.plans, again.features, again.plan_values) == (0, 0, 0, 0)
    assert await _counts(session) == counts
    listed = [p.slug for p in await products.list_products(session)]
    assert listed == SLUGS
    music = await products.get_by_slug(session, "music")
    assert music is not None
    assert (music.lifecycle_status, music.operational_status) == ("planned", "unknown")


async def test_seed_never_overwrites_edits(session: AsyncSession) -> None:
    await seed(session)
    music = await products.get_by_slug(session, "music")
    assert music is not None
    music.name_en = "Edited"
    plan = await plans.get_plan(session, "FREE")
    feature = await plans.get_feature(session, "music.daily_plays")
    assert plan
    assert feature
    await plans.set_plan_value(session, plan, feature, 50, actor_type="system", actor_id="test")
    await session.commit()
    await seed(session)
    await session.commit()
    await session.refresh(music)
    assert music.name_en == "Edited"
    assert await plans.plan_value(session, plan, feature) == 50


async def test_business_plan_is_defined_but_inactive(session: AsyncSession) -> None:
    await seed(session)
    active = [p.code for p in await plans.active_plans(session)]
    assert active == ["FREE", "PLUS", "PRO"]
    business = await plans.get_plan(session, "BUSINESS")
    assert business is not None
    assert business.is_active is False
