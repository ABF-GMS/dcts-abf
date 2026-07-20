from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict


class AuditLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    log_id: str
    node_id: str | None
    actor_email: str | None
    actor_role: str | None
    actor_name: str | None
    action: str
    category: str
    result: str
    summary: str | None
    entity_type: str
    entity_id: str
    old_value: dict[str, Any] | None
    new_value: dict[str, Any] | None
    route: str | None
    http_method: str | None
    request_id: str | None
    user_agent: str | None
    event_metadata: dict[str, Any] | None
    logged_at: datetime


class AuditLogListResponse(BaseModel):
    items: list[AuditLogItem]
    total: int
    page: int
    page_size: int
