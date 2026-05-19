"""
In-app notifications for the bell dropdown.

GET   /v1/notifications              List own (paginated, optionally unread-only)
GET   /v1/notifications/unread-count Quick count for the bell badge
PATCH /v1/notifications/mark-read    Bulk mark-as-read (all or selected ids)
PATCH /v1/notifications/{id}/read    Mark a single notification as read
"""
import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import desc, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import get_current_node
from models.node_registry import NodeRegistry
from models.notification import Notification
from schemas.common import ApiResponse

router = APIRouter(prefix="/notifications", tags=["Notifications"])
logger = logging.getLogger(__name__)


class MarkReadRequest(BaseModel):
    ids: list[str] | None = None  # None or [] → mark ALL unread for this user as read


@router.get("", summary="List own notifications (newest first)")
async def list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Notification).where(Notification.node_id == node.node_id)
    if unread_only:
        stmt = stmt.where(Notification.is_read.is_(False))
    stmt = stmt.order_by(desc(Notification.created_at)).limit(limit).offset(offset)

    rows = (await db.execute(stmt)).scalars().all()

    total = (await db.execute(
        select(func.count()).select_from(Notification)
        .where(Notification.node_id == node.node_id)
    )).scalar_one()

    unread = (await db.execute(
        select(func.count()).select_from(Notification)
        .where(Notification.node_id == node.node_id, Notification.is_read.is_(False))
    )).scalar_one()

    items = [
        {
            "notification_id": r.notification_id,
            "kind": r.kind.value,
            "title": r.title,
            "body": r.body,
            "link": r.link,
            "is_read": r.is_read,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
    return ApiResponse.ok({
        "items": items,
        "total": int(total),
        "unread": int(unread),
    })


@router.get("/unread-count", summary="Count of unread notifications for the bell badge")
async def unread_count(
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    n = (await db.execute(
        select(func.count()).select_from(Notification)
        .where(Notification.node_id == node.node_id, Notification.is_read.is_(False))
    )).scalar_one()
    return ApiResponse.ok({"unread": int(n)})


@router.patch("/mark-read", summary="Mark notifications as read (all or by id list)")
async def mark_read(
    body: MarkReadRequest,
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        update(Notification)
        .where(Notification.node_id == node.node_id, Notification.is_read.is_(False))
        .values(is_read=True)
    )
    if body.ids:
        stmt = stmt.where(Notification.notification_id.in_(body.ids))
    result = await db.execute(stmt)
    await db.commit()
    return ApiResponse.ok({"marked": result.rowcount or 0})


@router.patch("/{notification_id}/read", summary="Mark a single notification as read")
async def mark_one_read(
    notification_id: str,
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    n = (await db.execute(
        select(Notification).where(
            Notification.notification_id == notification_id,
            Notification.node_id == node.node_id,
        )
    )).scalar_one_or_none()
    if not n:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "Notification not found"},
        )
    if not n.is_read:
        n.is_read = True
        await db.commit()
    return ApiResponse.ok({
        "notification_id": n.notification_id,
        "is_read": n.is_read,
    })
