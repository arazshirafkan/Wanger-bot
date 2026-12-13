"""Grant a role. Usage:
python -m scripts.create_admin --telegram-id 5557901897                      # SUPER_ADMIN
python -m scripts.create_admin --telegram-id 123 --role SUPPORT_AGENT --product music
"""

from __future__ import annotations

import argparse
import sys

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.admin import service as admin
from app.modules.identity import service as identity
from app.modules.products import service as products
from scripts._common import run


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--telegram-id", type=int, required=True)
    parser.add_argument(
        "--role",
        default=admin.SUPER_ADMIN,
        choices=[admin.SUPER_ADMIN, admin.PRODUCT_ADMIN, admin.SUPPORT_AGENT],
    )
    parser.add_argument("--product", help="product slug (required for PRODUCT_ADMIN and SUPPORT_AGENT)")
    args = parser.parse_args()

    async def job(session: AsyncSession) -> str:
        product_id = None
        if args.product:
            product = await products.get_by_slug(session, args.product)
            if product is None:
                sys.exit(f"unknown product {args.product}")
            product_id = product.id
        user = await identity.ensure_user(session, args.telegram_id)
        created = await admin.grant(
            session, user, args.role, product_id, actor_type="system", actor_id="script:create_admin"
        )
        return "granted" if created else "already had it"

    print(f"{args.role} for {args.telegram_id}: {run(job)}")


if __name__ == "__main__":
    main()
