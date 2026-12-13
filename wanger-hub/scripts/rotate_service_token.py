"""Rotate (or revoke) a service token. The new token is printed ONCE; the old one keeps working for the overlap.
Usage:
  python -m scripts.rotate_service_token --service-id wanger-music [--overlap-seconds 3600]
  python -m scripts.rotate_service_token --service-id wanger-music --revoke
"""

from __future__ import annotations

import argparse
import sys

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.services import service as services
from scripts._common import run


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--service-id", required=True)
    parser.add_argument("--overlap-seconds", type=int, default=3600)
    parser.add_argument("--revoke", action="store_true", help="disable the service identity instead")
    args = parser.parse_args()

    async def job(session: AsyncSession) -> str | None:
        identity = await services.get_identity(session, args.service_id)
        if identity is None:
            sys.exit(f"unknown service {args.service_id}")
        if args.revoke:
            await services.revoke(session, identity, actor_type="system", actor_id="script:rotate_service_token")
            return None
        return await services.rotate(
            session,
            identity,
            overlap_seconds=args.overlap_seconds,
            actor_type="system",
            actor_id="script:rotate_service_token",
        )

    token = run(job)
    if token is None:
        print(f"service {args.service_id} revoked")
    else:
        print(f"new token for {args.service_id} (shown once; the old one works {args.overlap_seconds}s more):")
        print(token)


if __name__ == "__main__":
    main()
