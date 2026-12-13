"""Idempotent seed: the product catalog, plans, example features and their plan values.

Only missing rows are created; existing rows are never overwritten, so running it again (or after admins edited
values) changes nothing. All values here are initial data for the owner to adjust, not business rules.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.plans import service as plans
from app.modules.plans.service import FeatureSeed, PlanSeed
from app.modules.products import service as products
from app.modules.products.service import ProductSeed

PRODUCTS = [
    ProductSeed(
        "security",
        "امنیت Wanger",
        "Wanger Security",
        "security",
        10,
        "مدیریت و امنیت گروه و کانال",
        "Group and channel security",
    ),
    ProductSeed("meme", "میم Wanger", "Wanger Meme", "entertainment", 20, "میم و گیف در هر چت", "Memes in any chat"),
    ProductSeed(
        "najva",
        "نجوای Wanger",
        "Wanger Najva",
        "messaging",
        30,
        "نجوا و پیام ناشناس",
        "Whispers and anonymous messages",
    ),
    ProductSeed("game", "بازی Wanger", "Wanger Game", "entertainment", 40, "بازی‌های گروهی", "Games with friends"),
    ProductSeed(
        "music",
        "موزیک Wanger",
        "Wanger Music",
        "media",
        50,
        "جستجو و پخش موسیقی",
        "Music search and playback",
    ),
    ProductSeed(
        "file_utility",
        "ابزار فایل Wanger",
        "Wanger File Utility",
        "tools",
        60,
        "تبدیل و کار با فایل",
        "File conversion and tools",
    ),
    ProductSeed("sticker", "استیکر Wanger", "Wanger Sticker", "tools", 70, "ساخت و مدیریت استیکر", "Sticker tools"),
    ProductSeed("trading", "ترید Wanger", "Wanger Trading", "finance", 80, "ابزارهای معامله‌گری", "Trading tools"),
    ProductSeed(
        "architecture",
        "معماری Wanger",
        "Wanger Architecture",
        "engineering",
        90,
        "ابزارهای معماری",
        "Architecture tools",
    ),
    ProductSeed(
        "civil_engineering",
        "مهندسی عمران Wanger",
        "Wanger Civil Engineering",
        "engineering",
        100,
        "ابزارهای مهندسی عمران",
        "Civil engineering tools",
    ),
    ProductSeed("clothing", "پوشاک Wanger", "Wanger Clothing", "commerce", 110, "فروشگاه پوشاک", "Clothing store"),
]

PLANS = [
    PlanSeed("FREE", "رایگان", "Free", 0),
    PlanSeed("PLUS", "پلاس", "Plus", 10),
    PlanSeed("PRO", "حرفه‌ای", "Pro", 20),
    PlanSeed("BUSINESS", "تجاری", "Business", 30, is_active=False),
]


@dataclass(frozen=True)
class FeatureWithValues:
    seed: FeatureSeed
    values: dict[str, Any] = field(default_factory=dict)  # plan code → value


FEATURES = [
    FeatureWithValues(
        FeatureSeed(
            "security.max_groups",
            "security",
            "int",
            1,
            "Groups a user can protect",
            grace_period_seconds=86_400,
        ),
        {"FREE": 1, "PLUS": 5, "PRO": 20, "BUSINESS": -1},
    ),
    FeatureWithValues(
        FeatureSeed(
            "security.advanced_antispam",
            "security",
            "bool",
            False,
            "Advanced anti-spam",
            grace_period_seconds=86_400,
        ),
        {"FREE": False, "PLUS": True, "PRO": True, "BUSINESS": True},
    ),
    FeatureWithValues(
        FeatureSeed(
            "music.daily_plays",
            "music",
            "int",
            20,
            "Plays per day",
            reset_period="daily",
            grace_period_seconds=600,
        ),
        {"FREE": 20, "PLUS": 200, "PRO": -1, "BUSINESS": -1},
    ),
    FeatureWithValues(
        FeatureSeed(
            "music.audio_quality",
            "music",
            "enum",
            "128",
            "Audio quality (kbps)",
            allowed_values=["128", "192", "320"],
            grace_period_seconds=3_600,
        ),
        {"FREE": "128", "PLUS": "320", "PRO": "320", "BUSINESS": "320"},
    ),
    FeatureWithValues(
        FeatureSeed(
            "files.max_file_size_mb",
            "file_utility",
            "int",
            20,
            "Largest file (MB)",
            grace_period_seconds=3_600,
        ),
        {"FREE": 20, "PLUS": 200, "PRO": 2000, "BUSINESS": 2000},
    ),
    FeatureWithValues(
        FeatureSeed(
            "files.monthly_conversions",
            "file_utility",
            "int",
            30,
            "Conversions per month",
            reset_period="monthly",
        ),
        {"FREE": 30, "PLUS": 300, "PRO": -1, "BUSINESS": -1},
    ),
    FeatureWithValues(
        FeatureSeed("games.premium_modes", "game", "bool", False, "Premium game modes", grace_period_seconds=3_600),
        {"FREE": False, "PLUS": True, "PRO": True, "BUSINESS": True},
    ),
]


@dataclass
class SeedReport:
    products: int = 0
    plans: int = 0
    features: int = 0
    plan_values: int = 0


async def seed(session: AsyncSession) -> SeedReport:
    report = SeedReport()
    for p in PRODUCTS:
        report.products += await products.insert_if_missing(session, p)
    for plan in PLANS:
        report.plans += await plans.insert_plan_if_missing(session, plan)
    for item in FEATURES:
        product = await products.get_by_slug(session, item.seed.product_slug)
        if product is None:
            raise RuntimeError(f"feature {item.seed.key}: product {item.seed.product_slug} is missing")
        report.features += await plans.insert_feature_if_missing(session, item.seed, product.id)
        feature = await plans.get_feature(session, item.seed.key)
        assert feature is not None
        for code, value in item.values.items():
            plan_row = await plans.get_plan(session, code)
            assert plan_row is not None
            report.plan_values += await plans.insert_plan_value_if_missing(session, plan_row, feature, value)
    return report
