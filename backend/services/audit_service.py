"""Shared, append-only audit trail helpers."""
import logging
import uuid
from datetime import UTC, date, datetime
from enum import Enum
from typing import Any

import ulid
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import AsyncSessionLocal
from models.audit_log import AuditLog
from models.node_registry import NodeRegistry

logger = logging.getLogger(__name__)

_SENSITIVE_PARTS = (
    "password", "token", "secret", "authorization", "cookie", "private_key",
    "signed_url", "upload_url", "view_url",
)


def redact_audit_value(value: Any, key: str = "") -> Any:
    """Return a JSON-safe value with credentials and signed URLs removed."""
    lowered = key.lower()
    if any(part in lowered for part in _SENSITIVE_PARTS):
        return "[REDACTED]"
    if isinstance(value, dict):
        return {str(k): redact_audit_value(v, str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [redact_audit_value(item) for item in value]
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def actor_snapshot(actor: NodeRegistry | None) -> dict[str, str | None]:
    if actor is None:
        return {"node_id": None, "actor_email": None, "actor_role": None, "actor_name": None}
    role = actor.node_type.value if hasattr(actor.node_type, "value") else str(actor.node_type)
    return {
        "node_id": actor.node_id,
        "actor_email": actor.contact_email,
        "actor_role": role,
        "actor_name": actor.trade_name,
    }


def request_context(request: Request | None) -> dict[str, str | None]:
    if request is None:
        return {"route": None, "http_method": None, "request_id": None, "user_agent": None}
    route = request.scope.get("route")
    route_path = getattr(route, "path", None) or request.url.path
    return {
        "route": route_path,
        "http_method": request.method,
        "request_id": getattr(request.state, "request_id", None),
        "user_agent": request.headers.get("user-agent"),
    }


def add_audit_log(
    db: AsyncSession,
    *,
    action: str,
    entity_type: str,
    entity_id: str,
    actor: NodeRegistry | None = None,
    actor_email: str | None = None,
    category: str = "BUSINESS",
    result: str = "SUCCESS",
    summary: str | None = None,
    old_value: dict | None = None,
    new_value: dict | None = None,
    event_metadata: dict | None = None,
    request: Request | None = None,
) -> AuditLog:
    actor_fields = actor_snapshot(actor)
    if actor_email and not actor_fields["actor_email"]:
        actor_fields["actor_email"] = actor_email.strip().lower()
    row = AuditLog(
        log_id=str(ulid.new()),
        action=action.value if isinstance(action, Enum) else str(action),
        category=category,
        result=result,
        summary=summary,
        entity_type=entity_type[:50],
        entity_id=entity_id[:100],
        old_value=redact_audit_value(old_value),
        new_value=redact_audit_value(new_value),
        event_metadata=redact_audit_value(event_metadata),
        logged_at=datetime.now(UTC),
        **actor_fields,
        **request_context(request),
    )
    db.add(row)
    return row


async def write_audit_log(**kwargs: Any) -> None:
    """Write an audit event independently after a request has completed."""
    try:
        async with AsyncSessionLocal() as db:
            add_audit_log(db, **kwargs)
            await db.commit()
    except Exception:
        # Request-level logging must not replace the original API response.
        logger.exception("Could not persist audit event")


def request_action(method: str, path: str) -> str:
    lowered = path.lower()
    for fragment, action in (
        ("/auth/token", "LOGIN"), ("/auth/refresh", "TOKEN_REFRESH"),
        ("forgot-password", "PASSWORD_RESET_REQUEST"),
        ("approve", "APPROVE"), ("reject", "REJECT"),
        ("suspend", "SUSPEND"), ("cancel", "CANCEL"),
        ("reapply", "REAPPLY"), ("reupload", "DOCUMENT_REPLACE"),
        ("upload", "DOCUMENT_UPLOAD"), ("logout", "LOGOUT"),
        ("change-password", "CHANGE_PASSWORD"), ("reset-password", "RESET_PASSWORD"),
    ):
        if fragment in lowered:
            return action
    return {"POST": "CREATE", "PUT": "UPDATE", "PATCH": "UPDATE", "DELETE": "DELETE"}.get(method, method)


async def audit_request(request: Request, status_code: int) -> None:
    """Persist a coarse event for every state-changing API request."""
    route = request.scope.get("route")
    route_path = getattr(route, "path", None) or request.url.path
    actor = getattr(request.state, "node", None)
    actor_email = getattr(request.state, "audit_actor_email", None)
    path_values = request.path_params or {}
    entity_id = ", ".join(f"{key}={value}" for key, value in path_values.items()) or route_path
    await write_audit_log(
        action=request_action(request.method, route_path),
        category="SECURITY" if "/auth/" in route_path else "BUSINESS",
        result="SUCCESS" if status_code < 400 else "FAILURE",
        summary=f"{request.method} {route_path}",
        entity_type="api_request",
        entity_id=entity_id,
        actor=actor,
        actor_email=actor_email,
        event_metadata={"status_code": status_code},
        request=request,
    )
