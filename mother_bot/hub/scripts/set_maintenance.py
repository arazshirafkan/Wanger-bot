"""Switch a product's maintenance mode (overrides the heartbeat-based status). Usage:
python -m scripts.set_maintenance --product music --on
python -m scripts.set_maintenance --product music --off
"""

from __future__ import annotations

import argparse
import sys

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.products import service as products
from app.modules.services import service as services
from scripts._common import run


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--product", required=True)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--on", action="store_true")
    group.add_argument("--off", action="store_true")
    args = parser.parse_args()

    async def job(session: AsyncSession) -> str:
        product = await products.get_by_slug(session, args.product)
        if product is None:
            sys.exit(f"unknown product {args.product}")
        await services.set_product_maintenance(
            session, product, args.on, actor_type="system", actor_id="script:set_maintenance"
        )
        return product.operational_status

    print(f"{args.product}: {run(job)}")


if __name__ == "__main__":
    main()
