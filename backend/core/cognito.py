"""
Cognito JWT verification.

On first call, fetches the JWKS from Cognito and caches it in-process.
The cached keys are reused for all subsequent requests.
If a token arrives with a kid that isn't in the cache, the cache is
refreshed once (Cognito rotates keys on a long cycle, but this handles
edge cases gracefully).
"""
import json
import logging
from functools import lru_cache

import httpx
from jose import JWTError, jwk, jwt
from jose.utils import base64url_decode

from core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()


class CognitoJWTVerifier:
    """Verifies Cognito-issued JWTs."""

    def __init__(self) -> None:
        self._jwks: dict[str, dict] = {}   # kid → public key dict

    async def _load_jwks(self) -> None:
        """Fetch JWKS from Cognito and populate the kid → key map."""
        async with httpx.AsyncClient() as client:
            resp = await client.get(settings.cognito_jwks_uri, timeout=5.0)
            resp.raise_for_status()
        keys = resp.json().get("keys", [])
        self._jwks = {k["kid"]: k for k in keys}
        logger.info("Loaded %d Cognito JWKS keys", len(self._jwks))

    async def verify(self, token: str) -> dict:
        """
        Verify a Cognito JWT and return the decoded claims.

        Raises ValueError with a user-facing message on any failure.
        """
        # 1. Decode header to get kid (no verification yet)
        try:
            headers = jwt.get_unverified_headers(token)
        except JWTError as exc:
            raise ValueError("Invalid token format") from exc

        kid = headers.get("kid")
        if not kid:
            raise ValueError("Token missing kid header")

        # 2. Load JWKS if needed (or refresh if kid is unknown)
        if kid not in self._jwks:
            await self._load_jwks()
        if kid not in self._jwks:
            raise ValueError("Token signed with unknown key")

        # 3. Verify signature + standard claims
        key = self._jwks[kid]
        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                audience=settings.cognito_client_id,
                issuer=settings.cognito_issuer,
            )
        except JWTError as exc:
            raise ValueError(f"Token verification failed: {exc}") from exc

        # 4. Cognito-specific: token_use must be "access" or "id"
        token_use = claims.get("token_use")
        if token_use not in ("access", "id"):
            raise ValueError(f"Unexpected token_use: {token_use}")

        return claims


@lru_cache(maxsize=1)
def get_verifier() -> CognitoJWTVerifier:
    """Singleton verifier shared across all requests."""
    return CognitoJWTVerifier()
