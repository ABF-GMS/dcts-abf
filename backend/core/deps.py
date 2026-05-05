"""
FastAPI dependencies for auth and DB access.

Usage:
    @router.get("/me")
    async def me(node: NodeRegistry = Depends(get_current_node)):
        ...

    @router.post("/batches")
    async def create_batch(
        node: NodeRegistry = Depends(require_roles(NodeTypeEnum.MANUFACTURER))
    ):
        ...
"""
from collections.abc import Callable

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.cognito import get_verifier
from core.database import get_db
from models.enums import NodeStatusEnum, NodeTypeEnum
from models.node_registry import NodeRegistry

bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_node(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> NodeRegistry:
    """
    Resolve the calling firm/user from the Cognito JWT.

    1. Extract Bearer token from Authorization header.
    2. Verify it against Cognito JWKS.
    3. Look up the NodeRegistry row by cognito_sub.
    4. Return the NodeRegistry — callers can check .status / .node_type.
    """
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "MISSING_TOKEN", "message": "Authorization header required"},
        )

    verifier = get_verifier()
    try:
        claims = await verifier.verify(credentials.credentials)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_TOKEN", "message": str(exc)},
        ) from exc

    cognito_sub = claims.get("sub")
    if not cognito_sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_TOKEN", "message": "Token missing sub claim"},
        )

    result = await db.execute(
        select(NodeRegistry).where(NodeRegistry.cognito_sub == cognito_sub)
    )
    node = result.scalar_one_or_none()

    if node is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "UNREGISTERED_FIRM", "message": "No firm found for this token"},
        )

    # Store claims on request state for downstream use (e.g. audit logging)
    request.state.cognito_claims = claims
    request.state.node = node

    return node


def require_roles(*roles: NodeTypeEnum) -> Callable:
    """
    Dependency factory — ensure the calling node is one of the given roles.

    Usage: Depends(require_roles(NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT))
    """
    async def _check(
        node: NodeRegistry = Depends(get_current_node),
    ) -> NodeRegistry:
        if node.node_type not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "ROLE_FORBIDDEN",
                    "message": f"This endpoint requires one of: {[r.value for r in roles]}",
                },
            )
        return node

    return _check


def require_approved(node: NodeRegistry = Depends(get_current_node)) -> NodeRegistry:
    """
    Dependency — block any node that hasn't been approved yet.
    Used on all transaction endpoints.
    """
    if node.status != NodeStatusEnum.APPROVED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "FIRM_NOT_APPROVED",
                "message": "Your firm registration is pending approval. "
                           "You cannot perform transactions until approved.",
            },
        )
    return node
