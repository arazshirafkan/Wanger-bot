"""Seed the catalog, plans and example features (idempotent). Usage: python -m scripts.seed"""

from __future__ import annotations

from app.seed import seed
from scripts._common import run

if __name__ == "__main__":
    report = run(seed)
    print(f"seed: +{report.products} products, +{report.plans} plans, +{report.features} features, ", end="")
    print(f"+{report.plan_values} plan values")
