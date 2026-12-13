"""Create a service identity for a product. The token is printed ONCE — store it in the product's secrets.
Usage:
  python -m scripts.create_service --service-id wanger-music --product music \
      --scopes entitlements:check,usage:write,heartbeat:write,users:sync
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
    parser.add_argument("--service-id", required=True)
    parser.add_argument("--product", required=True, help="product slug")
    parser.add_argument("--scopes", required=True, help="comma-separated: " + ",".join(sorted(services.SCOPES)))
    args = parser.parse_args()

    async def job(session: AsyncSession) -> str:
        product = await products.get_by_slug(session, args.product)
        if product is None:
            sys.exit(f"unknown product {args.product}")
        scopes = [s.strip() for s in args.scopes.split(",") if s.strip()]
        try:
            _identity, token = await services.create_identity(
                session,
                args.service_id,
                product,
                scopes,
                actor_type="system",
                actor_id="script:create_service",
            )
        except services.InvalidServiceConfig as exc:
            sys.exit(str(exc))
        return token

    token = run(job)
    print(f"service {args.service_id} created. Token (shown once, store it as a secret):\n{token}")


if __name__ == "__main__":
    main()
