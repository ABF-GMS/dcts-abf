"""Admin-only audit trail listing, detail, and CSV export."""
import csv
import io
import json
from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import require_roles
from models.audit_log import AuditLog
from models.enums import NodeTypeEnum
from models.node_registry import NodeRegistry
from schemas.audit import AuditLogItem, AuditLogListResponse
from schemas.common import ApiResponse
from services.audit_service import add_audit_log

router = APIRouter(prefix="/admin/audit-trail", tags=["Admin Audit Trail"])
_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))


def _filters(
    actor: str | None, role: str | None, action: str | None,
    category: str | None, result: str | None, entity_type: str | None,
    entity_id: str | None, search: str | None,
    date_from: date | None, date_to: date | None,
) -> list:
    values = []
    if actor:
        pattern = f"%{actor}%"
        values.append(or_(
            AuditLog.node_id.ilike(pattern), AuditLog.actor_email.ilike(pattern),
            AuditLog.actor_name.ilike(pattern),
        ))
    if role:
        values.append(AuditLog.actor_role == role)
    if action:
        values.append(AuditLog.action == action)
    if category:
        values.append(AuditLog.category == category)
    if result:
        values.append(AuditLog.result == result)
    if entity_type:
        values.append(AuditLog.entity_type == entity_type)
    if entity_id:
        values.append(AuditLog.entity_id.ilike(f"%{entity_id}%"))
    if search:
        pattern = f"%{search}%"
        values.append(or_(
            AuditLog.summary.ilike(pattern), AuditLog.entity_id.ilike(pattern),
            AuditLog.route.ilike(pattern), AuditLog.request_id.ilike(pattern),
        ))
    if date_from:
        values.append(AuditLog.logged_at >= datetime.combine(date_from, datetime.min.time(), tzinfo=UTC))
    if date_to:
        values.append(AuditLog.logged_at <= datetime.combine(date_to, datetime.max.time(), tzinfo=UTC))
    return values


def _query_args(
    actor: str | None, role: str | None, action: str | None,
    category: str | None, result_filter: str | None, entity_type: str | None,
    entity_id: str | None, search: str | None,
    date_from: date | None, date_to: date | None,
) -> dict:
    return dict(
        actor=actor, role=role, action=action, category=category,
        result=result_filter, entity_type=entity_type, entity_id=entity_id,
        search=search, date_from=date_from, date_to=date_to,
    )


@router.get("", response_model=ApiResponse[AuditLogListResponse], summary="List audit events")
async def list_audit_events(
    actor: str | None = Query(default=None), role: str | None = Query(default=None),
    action: str | None = Query(default=None), category: str | None = Query(default=None),
    result_filter: str | None = Query(default=None, alias="result"),
    entity_type: str | None = Query(default=None), entity_id: str | None = Query(default=None),
    search: str | None = Query(default=None),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1), page_size: int = Query(default=50, ge=1, le=200),
    admin: NodeRegistry = _admin_dep, db: AsyncSession = Depends(get_db),
):
    filters = _filters(**_query_args(
        actor, role, action, category, result_filter, entity_type,
        entity_id, search, date_from, date_to,
    ))
    query = select(AuditLog)
    count_query = select(func.count()).select_from(AuditLog)
    if filters:
        query = query.where(*filters)
        count_query = count_query.where(*filters)
    total = (await db.execute(count_query)).scalar_one()
    rows = (await db.execute(
        query.order_by(desc(AuditLog.logged_at), desc(AuditLog.log_id))
        .limit(page_size).offset((page - 1) * page_size)
    )).scalars().all()
    return ApiResponse.ok(AuditLogListResponse(
        items=[AuditLogItem.model_validate(row) for row in rows],
        total=total, page=page, page_size=page_size,
    ))


@router.get("/export", summary="Export filtered audit events as CSV")
async def export_audit_events(
    request: Request,
    actor: str | None = Query(default=None), role: str | None = Query(default=None),
    action: str | None = Query(default=None), category: str | None = Query(default=None),
    result_filter: str | None = Query(default=None, alias="result"),
    entity_type: str | None = Query(default=None), entity_id: str | None = Query(default=None),
    search: str | None = Query(default=None),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    admin: NodeRegistry = _admin_dep, db: AsyncSession = Depends(get_db),
):
    args = _query_args(
        actor, role, action, category, result_filter, entity_type,
        entity_id, search, date_from, date_to,
    )
    filters = _filters(**args)
    query = select(AuditLog)
    count_query = select(func.count()).select_from(AuditLog)
    if filters:
        query = query.where(*filters)
        count_query = count_query.where(*filters)
    query = query.order_by(desc(AuditLog.logged_at), desc(AuditLog.log_id))
    total = (await db.execute(count_query)).scalar_one()

    add_audit_log(
        db, action="EXPORT", category="SECURITY", entity_type="audit_log",
        entity_id="csv_export", actor=admin,
        summary=f"Exported {total} audit trail rows as CSV",
        event_metadata={"filters": args, "row_count": total}, request=request,
    )
    await db.commit()

    def safe(value) -> str:
        text = "" if value is None else str(value)
        return f"'{text}" if text.startswith(("=", "+", "-", "@")) else text

    async def generate():
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow([
            "Timestamp", "Actor", "Email", "Role", "Action", "Category", "Result",
            "Summary", "Entity type", "Entity ID", "Route", "Method", "Request ID",
            "Old value", "New value", "Metadata", "User agent",
        ])
        yield buffer.getvalue()
        buffer.seek(0)
        buffer.truncate(0)
        stream = await db.stream_scalars(query)
        async for row in stream:
            writer.writerow([safe(value) for value in (
                row.logged_at.isoformat(), row.actor_name, row.actor_email, row.actor_role,
                row.action, row.category, row.result, row.summary, row.entity_type,
                row.entity_id, row.route, row.http_method, row.request_id,
                json.dumps(row.old_value, default=str) if row.old_value else "",
                json.dumps(row.new_value, default=str) if row.new_value else "",
                json.dumps(row.event_metadata, default=str) if row.event_metadata else "",
                row.user_agent,
            )])
            yield buffer.getvalue()
            buffer.seek(0)
            buffer.truncate(0)

    filename = f"audit-trail-{datetime.now(UTC).date().isoformat()}.csv"
    return StreamingResponse(
        generate(), media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{log_id}", response_model=ApiResponse[AuditLogItem], summary="Get one audit event")
async def get_audit_event(
    log_id: str, admin: NodeRegistry = _admin_dep, db: AsyncSession = Depends(get_db),
):
    row = await db.get(AuditLog, log_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "AUDIT_LOG_NOT_FOUND", "message": "Audit event not found"},
        )
    return ApiResponse.ok(AuditLogItem.model_validate(row))
