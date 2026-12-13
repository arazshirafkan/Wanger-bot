"""Service tokens: `wgs_` + 43 url-safe characters (32 random bytes). Only the SHA-256 hex digest is stored
(the token is high-entropy, so a fast hash is enough); comparisons are constant-time. The 8 characters after
the prefix identify a token in logs and in the database without revealing it."""

from __future__ import annotations

import hashlib
import hmac
import secrets

TOKEN_PREFIX = "wgs_"  # noqa: S105 (a public prefix, not a secret)
_DUMMY_HASH = hashlib.sha256(b"wanger-hub-dummy").hexdigest()


def new_service_token() -> str:
    return TOKEN_PREFIX + secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def token_prefix(token: str) -> str:
    return token[len(TOKEN_PREFIX) : len(TOKEN_PREFIX) + 8]


def token_matches(token: str, stored_hash: str | None) -> bool:
    """Constant-time comparison; also spends the same work when there is no stored hash."""
    candidate = hash_token(token)
    return hmac.compare_digest(candidate, stored_hash or _DUMMY_HASH) and stored_hash is not None
