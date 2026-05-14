"""
Admin endpoints — all require node_type = ADMIN.

GET    /v1/admin/dashboard          Aggregate stats for the admin dashboard
GET    /v1/admin/nodes              All registered nodes (any type/status), paginated
PUT    /v1/admin/nodes/{node_id}    Edit any node's profile
DELETE /v1/admin/nodes/{node_id}    Delete a node (hard delete, Cognito + DB)
PATCH  /v1/admin/nodes/{node_id}/suspend   Suspend a node
PATCH  /v1/admin/nodes/{node_id}/approve   Approve a node
PATCH  /v1/admin/nodes/{node_id}/reject    Reject a node with a reason
"""
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import asc, desc, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from core.database import get_db
from core.deps import require_roles
from models.batch_registry import BatchRegistry
from models.enums import (
    DestructionStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
)
from models.node_registry import NodeRegistry
from models.stock_destruction import StockDestruction
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse
from schemas.firms import InspectorUpdateFirmRequest
from schemas.inspector import FirmListItem, RejectRequest
from services.cognito_service import get_cognito_service
from services.inspector_service import InspectorService

router = APIRouter(prefix="/admin", tags=["Admin"])
logger = logging.getLogger(__name__)

_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))

LOW_STOCK_THRESHOLD = 100
EXPIRY_DAYS_WARNING = 90

SORT_COLUMNS = {
    "trade_name": NodeRegistry.trade_name,
    "node_type": NodeRegistry.node_type,
    "license_no": NodeRegistry.license_no,
    "gstin": NodeRegistry.gstin,
    "district": NodeRegistry.district,
    "ufid": NodeRegistry.ufid,
    "status": NodeRegistry.status,
    "created_at": NodeRegistry.created_at,
}


# ── Dashboard ─────────────────────────────────────────────────────────────────

@router.get("/dashboard", summary="Aggregate stats for admin dashboard")
async def get_dashboard(
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    # Enrolled counts
    by_type_rows = (await db.execute(
        select(NodeRegistry.node_type, func.count().label("cnt"))
        .group_by(NodeRegistry.node_type)
    )).all()
    by_type = {r.node_type.value: r.cnt for r in by_type_rows}

    by_status_rows = (await db.execute(
        select(NodeRegistry.status, func.count().label("cnt"))
        .where(NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT]))
        .group_by(NodeRegistry.status)
    )).all()
    by_status = {r.status.value: r.cnt for r in by_status_rows}

    total_enrolled = sum(by_type.values())

    # Stock
    total_stock = (await db.execute(
        select(func.coalesce(func.sum(StockLedger.qty_in_hand), 0))
    )).scalar_one()

    stock_by_mfr_rows = (await db.execute(
        select(NodeRegistry.trade_name, func.sum(StockLedger.qty_in_hand).label("qty"))
        .join(StockLedger, StockLedger.node_id == NodeRegistry.node_id)
        .where(NodeRegistry.node_type == NodeTypeEnum.MANUFACTURER)
        .group_by(NodeRegistry.node_id, NodeRegistry.trade_name)
        .order_by(desc("qty"))
        .limit(10)
    )).all()
    stock_by_manufacturer = [
        {"name": r.trade_name, "qty": int(r.qty or 0)} for r in stock_by_mfr_rows
    ]

    # Transactions
    total_txn = (await db.execute(
        select(func.count()).select_from(TransactionLog)
    )).scalar_one()

    txn_30d = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(TransactionLog.logged_at >= datetime.now(UTC) - timedelta(days=30))
    )).scalar_one()

    txn_by_status_rows = (await db.execute(
        select(TransactionLog.status, func.count().label("cnt"))
        .group_by(TransactionLog.status)
    )).all()
    txn_by_status = {r.status.value: r.cnt for r in txn_by_status_rows}

    # Alerts
    pending_approvals = (await db.execute(
        select(func.count()).select_from(NodeRegistry)
        .where(
            NodeRegistry.status == NodeStatusEnum.PENDING,
            NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT]),
        )
    )).scalar_one()

    low_stock_count = (await db.execute(
        select(func.count()).select_from(StockLedger)
        .where(StockLedger.qty_in_hand > 0, StockLedger.qty_in_hand < LOW_STOCK_THRESHOLD)
    )).scalar_one()

    today = datetime.now(UTC).date()
    expiring_soon_count = (await db.execute(
        select(func.count()).select_from(BatchRegistry)
        .where(
            BatchRegistry.expiry_date >= today,
            BatchRegistry.expiry_date <= today + timedelta(days=EXPIRY_DAYS_WARNING),
        )
    )).scalar_one()

    pending_destructions = (await db.execute(
        select(func.count()).select_from(StockDestruction)
        .where(StockDestruction.status == DestructionStatusEnum.PENDING)
    )).scalar_one()

    return ApiResponse.ok({
        "enrolled": {
            "total": total_enrolled,
            "by_type": by_type,
            "by_status": by_status,
        },
        "stock": {
            "total_qty_in_hand": int(total_stock),
            "by_manufacturer": stock_by_manufacturer,
        },
        "transactions": {
            "total": total_txn,
            "last_30_days": txn_30d,
            "by_status": txn_by_status,
        },
        "alerts": {
            "pending_approvals": pending_approvals,
            "low_stock_batches": low_stock_count,
            "expiring_soon_batches": expiring_soon_count,
            "pending_destructions": pending_destructions,
        },
    })


# ── Nodes list ────────────────────────────────────────────────────────────────

@router.get("/nodes", summary="List all registered nodes (any type/status)")
async def list_nodes(
    status_filter: NodeStatusEnum | None = Query(default=None, alias="status"),
    type_filter: NodeTypeEnum | None = Query(default=None, alias="node_type"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    sort_by: Literal[
        "trade_name", "node_type", "license_no", "gstin",
        "district", "ufid", "status", "created_at",
    ] = Query(default="created_at"),
    sort_dir: Literal["asc", "desc"] = Query(default="desc"),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    q = select(NodeRegistry)
    if status_filter:
        q = q.where(NodeRegistry.status == status_filter)
    if type_filter:
        q = q.where(NodeRegistry.node_type == type_filter)

    total = (await db.execute(
        select(func.count()).select_from(q.subquery())
    )).scalar_one()

    sort_col = SORT_COLUMNS.get(sort_by, NodeRegistry.created_at)
    sort_expr = desc(sort_col) if sort_dir == "desc" else asc(sort_col)

    q = (
        q.options(
            selectinload(NodeRegistry.additional_licenses),
            selectinload(NodeRegistry.premise_photos),
        )
        .order_by(sort_expr, NodeRegistry.node_id.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    rows = (await db.execute(q)).scalars().all()

    return ApiResponse.ok({
        "items": [FirmListItem.model_validate(r) for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    })


# ── Edit node ─────────────────────────────────────────────────────────────────

@router.put("/nodes/{node_id}", response_model=ApiResponse[FirmListItem], summary="Edit any node's profile")
async def update_node(
    node_id: str,
    body: InspectorUpdateFirmRequest,
    request: Request,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    from models.audit_log import AuditLog
    from models.firm_license import FirmLicense
    from models.firm_premise_photo import FirmPremisePhoto
    from models.enums import AuditActionEnum
    from services.firm_service import _new_license_rows
    from services.inspector_service import _new_premise_photo_rows

    result = await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == node_id)
        .options(
            selectinload(NodeRegistry.additional_licenses),
            selectinload(NodeRegistry.premise_photos),
        )
    )
    node = result.scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NODE_NOT_FOUND", "message": f"No node with id {node_id}"})

    if str(body.contact_email).lower() != node.contact_email.lower():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "NODE_UPDATE_CONFLICT",
                                    "message": "Login email cannot be changed via direct edit"})

    node.node_type = body.node_type
    node.trade_name = body.trade_name
    node.legal_name = body.legal_name
    node.license_no = body.license_no
    node.license_authority = body.license_authority
    node.license_validity = body.license_validity
    node.cin = body.cin
    node.gstin = body.gstin
    node.address = body.address
    node.district = body.district
    node.pincode = body.pincode
    node.police_station = body.police_station
    node.contact_name = body.contact_name
    node.contact_phone = body.contact_phone
    node.drug_license_doc = body.drug_license_doc
    node.gst_cert_doc = body.gst_cert_doc
    db.add(node)

    for row in node.additional_licenses:
        await db.delete(row)
    for row in node.premise_photos:
        await db.delete(row)
    await db.flush()
    for row in _new_license_rows(node_id, body.additional_licenses):
        db.add(row)
    for row in _new_premise_photo_rows(node_id, body.premise_photos):
        db.add(row)
    await db.flush()

    ip = request.client.host if request.client else "unknown"
    db.add(AuditLog(
        log_id=str(__import__("ulid").new()),
        node_id=admin.node_id,
        action=AuditActionEnum.UPDATE,
        entity_type="node_registry",
        entity_id=node_id,
        old_value=None,
        new_value={"action": "admin_edit"},
        ip_address=ip,
        logged_at=datetime.now(UTC),
    ))
    await db.commit()

    result2 = await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == node_id)
        .options(
            selectinload(NodeRegistry.additional_licenses),
            selectinload(NodeRegistry.premise_photos),
        )
    )
    updated = result2.scalar_one()
    return ApiResponse.ok(FirmListItem.model_validate(updated))


# ── Delete node ───────────────────────────────────────────────────────────────

@router.delete("/nodes/{node_id}", summary="Hard-delete a node (Cognito + DB)")
async def delete_node(
    node_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == node_id)
        .options(
            selectinload(NodeRegistry.additional_licenses),
            selectinload(NodeRegistry.premise_photos),
        )
    )
    node = result.scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NODE_NOT_FOUND", "message": f"No node with id {node_id}"})

    if node.node_id == admin.node_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail={"code": "CANNOT_DELETE_SELF", "message": "You cannot delete your own account"})

    cognito_sub = node.cognito_sub
    trade_name = node.trade_name

    try:
        await db.delete(node)
        await db.flush()
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "NODE_HAS_DATA",
                "message": (
                    f"'{trade_name}' has associated batches, transactions, or stock records "
                    "and cannot be hard-deleted. Suspend the firm instead."
                ),
            },
        )

    # Best-effort Cognito cleanup — non-fatal if user doesn't exist or Cognito is unreachable
    if cognito_sub:
        try:
            cognito = get_cognito_service()
            cognito.admin_delete_user(email=cognito_sub)
        except Exception:
            logger.warning("Could not delete Cognito user for node %s (cognito_sub=%s)", node_id, cognito_sub)

    logger.info("Admin deleted node: node_id=%s trade_name=%s by=%s", node_id, trade_name, admin.node_id)
    return ApiResponse.ok({"deleted": node_id, "trade_name": trade_name})


# ── Status management ─────────────────────────────────────────────────────────

@router.patch("/nodes/{node_id}/suspend", summary="Suspend a node")
async def suspend_node(
    node_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    node = await _get_any_node(node_id, db)
    if node.node_id == admin.node_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail={"code": "CANNOT_SUSPEND_SELF", "message": "You cannot suspend your own account"})
    node.status = NodeStatusEnum.SUSPENDED
    db.add(node)
    await db.commit()
    return ApiResponse.ok({"node_id": node_id, "status": "SUSPENDED"})


@router.patch("/nodes/{node_id}/approve", summary="Approve a node")
async def approve_node(
    node_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    from services.firm_service import generate_ufid
    node = await _get_any_node(node_id, db)
    if node.status == NodeStatusEnum.APPROVED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "ALREADY_APPROVED", "message": "Node is already approved"})
    if not node.ufid:
        node.ufid = generate_ufid(node.node_type)
    node.status = NodeStatusEnum.APPROVED
    node.approved_by = admin.node_id
    node.approved_at = datetime.now(UTC)
    node.rejection_reason = None
    db.add(node)
    await db.commit()
    return ApiResponse.ok({"node_id": node_id, "status": "APPROVED", "ufid": node.ufid})


@router.patch("/nodes/{node_id}/reject", summary="Reject a node")
async def reject_node(
    node_id: str,
    body: RejectRequest,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    node = await _get_any_node(node_id, db)
    node.status = NodeStatusEnum.REJECTED
    node.rejection_reason = body.reason
    db.add(node)
    await db.commit()
    return ApiResponse.ok({"node_id": node_id, "status": "REJECTED"})


# ── Helper ────────────────────────────────────────────────────────────────────

async def _get_any_node(node_id: str, db: AsyncSession) -> NodeRegistry:
    result = await db.execute(select(NodeRegistry).where(NodeRegistry.node_id == node_id))
    node = result.scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NODE_NOT_FOUND", "message": f"No node with id {node_id}"})
    return node
