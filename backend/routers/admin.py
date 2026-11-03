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
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import asc, case, desc, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from core.database import get_db
from core.deps import require_roles
from models.batch_registry import BatchRegistry
from models.customer_sale import CustomerSale
from models.enums import (
    DestructionStatusEnum,
    DocVerificationStatusEnum,
    LicenseRenewalStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    NotificationKindEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from models.license_renewal import LicenseRenewalRequest
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_destruction import StockDestruction
from models.stock_ledger import StockLedger
from models.suspicious_movement_alert import SuspiciousMovementAlert
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse
from schemas.admin_inspectors import (
    AdminCreateInspectorRequest,
    AdminCreateInspectorResponse,
    AdminInspectorDistrictsResponse,
    AdminInspectorItem,
    AdminInspectorListResponse,
    AdminReassignInspectorRequest,
    AdminSetInspectorDistrictsRequest,
    AdminUpdateInspectorRequest,
    InspectorDistrictBrief,
)
from schemas.firms import InspectorUpdateFirmRequest
from schemas.inspector import FirmListItem, RejectRequest
from schemas.license_renewal import (
    LicenseRenewalListResponse,
    LicenseRenewalResponse,
    LicenseRenewalReviewRequest,
)
from services.cognito_service import get_cognito_service
from services.inspector_service import InspectorService
from services.inventory_service import InventoryService
from services.notification_service import notify

router = APIRouter(prefix="/admin", tags=["Admin"])
logger = logging.getLogger(__name__)

_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))

EXPIRY_DAYS_WARNING = 30
LICENSE_EXPIRY_WARN_DAYS = 30
IST = ZoneInfo("Asia/Kolkata")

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
    # Enrolled counts — firms only (ADMIN / INSPECTOR are not "firms").
    _FIRM_TYPES = [NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER]

    by_type_rows = (await db.execute(
        select(NodeRegistry.node_type, func.count().label("cnt"))
        .where(NodeRegistry.node_type.in_(_FIRM_TYPES))
        .group_by(NodeRegistry.node_type)
    )).all()
    by_type = {r.node_type.value: r.cnt for r in by_type_rows}

    by_status_rows = (await db.execute(
        select(NodeRegistry.status, func.count().label("cnt"))
        .where(NodeRegistry.node_type.in_(_FIRM_TYPES))
        .group_by(NodeRegistry.status)
    )).all()
    by_status = {r.status.value: r.cnt for r in by_status_rows}

    total_enrolled = sum(by_type.values())

    # Onboarding ratio per role: APPROVED out of total ever registered.
    onboarding_rows = (await db.execute(
        select(NodeRegistry.node_type, NodeRegistry.status, func.count().label("cnt"))
        .where(NodeRegistry.node_type.in_(_FIRM_TYPES))
        .group_by(NodeRegistry.node_type, NodeRegistry.status)
    )).all()
    onboarding: dict[str, dict[str, int]] = {
        t.value: {"approved": 0, "pending": 0, "rejected": 0, "suspended": 0, "total": 0}
        for t in _FIRM_TYPES
    }
    for r in onboarding_rows:
        bucket = onboarding[r.node_type.value]
        bucket[r.status.value.lower()] = bucket.get(r.status.value.lower(), 0) + r.cnt
        bucket["total"] += r.cnt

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

    # Stock aggregated by molecule (generic_name on product_master) — across all nodes.
    # Thresholds come straight from product_master so the dashboard chart shows
    # the live values the formulation master is configured with.
    stock_by_molecule_rows = (await db.execute(
        select(
            ProductMaster.generic_name,
            ProductMaster.low_stock_threshold,
            ProductMaster.high_stock_threshold,
            func.sum(StockLedger.qty_in_hand).label("qty"),
        )
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .join(ProductMaster, ProductMaster.drug_code == BatchRegistry.drug_code)
        .group_by(
            ProductMaster.generic_name,
            ProductMaster.low_stock_threshold,
            ProductMaster.high_stock_threshold,
        )
        .having(func.sum(StockLedger.qty_in_hand) > 0)
        .order_by(desc("qty"))
    )).all()
    stock_by_molecule = [
        {
            "name": r.generic_name,
            "qty": int(r.qty or 0),
            "low_threshold": int(r.low_stock_threshold) if r.low_stock_threshold is not None else None,
            "high_threshold": int(r.high_stock_threshold) if r.high_stock_threshold is not None else None,
        }
        for r in stock_by_molecule_rows
    ]

    # ── Geography: Punjab vs out-of-Punjab, split by node_type ─────────────────
    geo_rows = (await db.execute(
        select(
            NodeRegistry.node_type,
            func.sum(case((NodeRegistry.state == "Punjab", 1), else_=0)).label("punjab"),
            func.sum(case((NodeRegistry.state != "Punjab", 1), else_=0)).label("other"),
        )
        .where(NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER]))
        .group_by(NodeRegistry.node_type)
    )).all()
    geo_by_type: dict[str, dict[str, int]] = {
        t.value: {"punjab": 0, "other": 0} for t in _FIRM_TYPES
    }
    for r in geo_rows:
        geo_by_type[r.node_type.value] = {
            "punjab": int(r.punjab or 0),
            "other": int(r.other or 0),
        }

    # Transactions
    total_txn = (await db.execute(
        select(func.count()).select_from(TransactionLog)
    )).scalar_one()

    txn_30d = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(TransactionLog.logged_at >= datetime.now(UTC) - timedelta(days=30))
    )).scalar_one()

    # Alerts
    pending_approvals = (await db.execute(
        select(func.count()).select_from(NodeRegistry)
        .where(
            NodeRegistry.status == NodeStatusEnum.PENDING,
            NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER]),
        )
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

    # ── Action-center alerts ───────────────────────────────────────────────────
    licenses_expiring_30d = (await db.execute(
        select(func.count()).select_from(NodeRegistry)
        .where(
            NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER]),
            NodeRegistry.license_validity >= today,
            NodeRegistry.license_validity <= today + timedelta(days=LICENSE_EXPIRY_WARN_DAYS),
        )
    )).scalar_one()

    now = datetime.now(UTC)
    suspicious_movements_24h = (await db.execute(
        select(func.count()).select_from(SuspiciousMovementAlert)
        .where(
            SuspiciousMovementAlert.detected_at >= now - timedelta(hours=24),
        )
    )).scalar_one()

    expired_stock_not_destroyed = (await db.execute(
        select(func.count()).select_from(StockLedger)
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .where(
            StockLedger.qty_in_hand > 0,
            BatchRegistry.expiry_date < today,
        )
    )).scalar_one()

    firms_with_bad_docs = (await db.execute(
        select(func.count()).select_from(NodeRegistry)
        .where(
            NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER]),
            (NodeRegistry.drug_license_verification_status == DocVerificationStatusEnum.MISMATCH)
            | (NodeRegistry.gst_cert_verification_status == DocVerificationStatusEnum.MISMATCH),
        )
    )).scalar_one()

    pending_license_renewals = (await db.execute(
        select(func.count()).select_from(LicenseRenewalRequest)
        .where(LicenseRenewalRequest.status == LicenseRenewalStatusEnum.PENDING)
    )).scalar_one()

    # ── Pulse: txn counts last 24h vs prev 24h + hourly sparkline ──────────────
    pulse_window_start = now - timedelta(hours=24)
    pulse_prev_start = now - timedelta(hours=48)

    txns_24h = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(TransactionLog.logged_at >= pulse_window_start)
    )).scalar_one()

    txns_24h_prev = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.logged_at >= pulse_prev_start,
            TransactionLog.logged_at < pulse_window_start,
        )
    )).scalar_one()

    # 24 hourly buckets aligned to IST hour boundaries. We anchor on the
    # current IST hour and walk back 23 hours. Generated server-side so empty
    # hours appear as zero rather than being absent from the series.
    ist_now = now.astimezone(IST)
    current_ist_hour = ist_now.replace(minute=0, second=0, microsecond=0)
    window_start_ist = current_ist_hour - timedelta(hours=23)

    bucket_rows = (await db.execute(
        select(
            func.date_trunc(
                "hour",
                func.timezone("Asia/Kolkata", TransactionLog.logged_at),
            ).label("hr"),
            func.count().label("cnt"),
        )
        .where(TransactionLog.logged_at >= window_start_ist.astimezone(UTC))
        .group_by("hr")
    )).all()
    # date_trunc(... timezone(IST, ts)) returns a naive timestamp representing
    # IST wall-clock at the hour boundary. Attach IST tzinfo to compare.
    bucket_map = {r.hr.replace(tzinfo=IST): int(r.cnt) for r in bucket_rows}
    hourly: list[dict] = []
    for offset in range(23, -1, -1):
        h = current_ist_hour - timedelta(hours=offset)
        hourly.append({"hour": h.isoformat(), "count": bucket_map.get(h, 0)})

    return ApiResponse.ok({
        "enrolled": {
            "total": total_enrolled,
            "by_type": by_type,
            "by_status": by_status,
            "onboarding": onboarding,
        },
        "stock": {
            "total_qty_in_hand": int(total_stock),
            "by_manufacturer": stock_by_manufacturer,
            "by_molecule": stock_by_molecule,
        },
        "geo": {
            "manufacturers_by_punjab": geo_by_type[NodeTypeEnum.MANUFACTURER.value],
            "cf_agents_by_punjab": geo_by_type[NodeTypeEnum.CF_AGENT.value],
        },
        "transactions": {
            "total": total_txn,
            "last_30_days": txn_30d,
        },
        "alerts": {
            "pending_approvals": pending_approvals,
            "expiring_soon_batches": expiring_soon_count,
            "pending_destructions": pending_destructions,
            "licenses_expiring_30d": licenses_expiring_30d,
            "suspicious_movements_24h": suspicious_movements_24h,
            "expired_stock_not_destroyed": expired_stock_not_destroyed,
            "firms_with_bad_docs": firms_with_bad_docs,
            "pending_license_renewals": pending_license_renewals,
        },
        "pulse": {
            "txns_24h": int(txns_24h),
            "txns_24h_prev": int(txns_24h_prev),
            "hourly": hourly,
        },
    })


# ── Recent transactions (filterable) ──────────────────────────────────────────

@router.get(
    "/recent-transactions",
    summary="Recent transactions across the whole system, with optional filters",
)
async def admin_recent_transactions(
    status_filter: list[TxnStatusEnum] | None = Query(
        default=None, alias="status",
        description="Filter by one or more statuses. Pass repeated (?status=A&status=B) for multi-select (e.g. anomalies = REJECTED + CANCELLED).",
    ),
    since_days: int | None = Query(
        default=None, ge=1, le=365,
        description="Limit to txns from the last N days. Omit for all-time.",
    ),
    limit: int = Query(default=5, ge=1, le=50),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    FromNode = aliased(NodeRegistry)
    ToNode = aliased(NodeRegistry)
    q = (
        select(
            TransactionLog.txn_id,
            TransactionLog.txn_type,
            TransactionLog.status,
            TransactionLog.qty,
            TransactionLog.logged_at,
            FromNode.trade_name.label("from_trade_name"),
            FromNode.ufid.label("from_ufid"),
            ToNode.trade_name.label("to_trade_name"),
            ToNode.ufid.label("to_ufid"),
            ProductMaster.generic_name.label("drug_generic_name"),
        )
        .join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
        .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .order_by(desc(TransactionLog.logged_at))
        .limit(limit)
    )
    if status_filter:
        q = q.where(TransactionLog.status.in_(status_filter))
    if since_days is not None:
        q = q.where(TransactionLog.logged_at >= datetime.now(UTC) - timedelta(days=since_days))

    rows = (await db.execute(q)).all()
    items = [
        {
            "txn_id": r.txn_id,
            "txn_type": r.txn_type.value,
            "status": r.status.value,
            "qty": int(r.qty),
            "logged_at": r.logged_at.isoformat(),
            "from_trade_name": r.from_trade_name,
            "from_ufid": r.from_ufid,
            "to_trade_name": r.to_trade_name,
            "to_ufid": r.to_ufid,
            "drug_generic_name": r.drug_generic_name,
        }
        for r in rows
    ]
    return ApiResponse.ok({"items": items})


# ── All transactions (filterable, paginated) ──────────────────────────────────

@router.get(
    "/transactions",
    summary="All system transactions with drug / district / firm / status filters",
)
async def admin_transactions(
    drug_code: str | None = Query(default=None, description="Filter by molecule (product_master.drug_code)."),
    batch_no: str | None = Query(default=None, description="Filter by manufacturer batch number (partial match)."),
    batch_id: str | None = Query(default=None, description="Filter by batch_registry.batch_id."),
    district: str | None = Query(default=None, description="Match txns where sender OR receiver is in this district."),
    firm_node_id: str | None = Query(default=None, description="Match txns where this firm is sender OR receiver."),
    txn_type: str | None = Query(default=None, description="Movement type, or DISPENSING for patient dispensing."),
    status_filter: list[TxnStatusEnum] | None = Query(default=None, alias="status"),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    FromNode = aliased(NodeRegistry)
    ToNode = aliased(NodeRegistry)

    base = (
        select(TransactionLog, FromNode, ToNode, ProductMaster.generic_name, BatchRegistry.batch_no)
        .join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
        .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .join(BatchRegistry, BatchRegistry.batch_id == TransactionLog.batch_id)
    )

    filters = []
    if drug_code:
        filters.append(TransactionLog.drug_code == drug_code)
    if batch_no:
        filters.append(BatchRegistry.batch_no.ilike(f"%{batch_no}%"))
    if batch_id:
        filters.append(TransactionLog.batch_id == batch_id)
    if district:
        filters.append(or_(FromNode.district == district, ToNode.district == district))
    if firm_node_id:
        filters.append(or_(
            TransactionLog.from_node_id == firm_node_id,
            TransactionLog.to_node_id == firm_node_id,
        ))
    movement_type: TxnTypeEnum | None = None
    include_movements = txn_type != "DISPENSING"
    include_dispensing = txn_type in (None, "DISPENSING")
    if txn_type and txn_type != "DISPENSING":
        try:
            movement_type = TxnTypeEnum(txn_type)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                                detail={"code": "INVALID_TRANSACTION_TYPE", "message": "Unknown transaction type"}) from exc
        filters.append(TransactionLog.txn_type == movement_type)
    if status_filter:
        filters.append(TransactionLog.status.in_(status_filter))
    if date_from:
        filters.append(TransactionLog.logged_at >= datetime.combine(date_from, datetime.min.time(), tzinfo=UTC))
    if date_to:
        filters.append(TransactionLog.logged_at <= datetime.combine(date_to, datetime.max.time(), tzinfo=UTC))

    if filters:
        base = base.where(*filters)

    rows = (await db.execute(base.order_by(desc(TransactionLog.logged_at)))).all() if include_movements else []

    items = [
        {
            "txn_id": t.txn_id,
            "txn_type": t.txn_type.value,
            "status": t.status.value,
            "qty": int(t.qty),
            "logged_at": t.logged_at.isoformat(),
            "drug_code": t.drug_code,
            "drug_generic_name": generic_name,
            "batch_no": batch_no,
            "vehicle_no": t.vehicle_no,
            "logistics_partner": t.logistics_partner,
            "logistics_phone": t.logistics_phone,
            "payment_mode": t.payment_mode,
            "payment_reference": t.payment_reference,
            "cheque_no": t.cheque_no,
            "from_trade_name": fn.trade_name,
            "from_ufid": fn.ufid,
            "from_district": fn.district,
            "from_node_type": fn.node_type.value,
            "to_trade_name": tn.trade_name,
            "to_ufid": tn.ufid,
            "to_district": tn.district,
            "to_node_type": tn.node_type.value,
        }
        for (t, fn, tn, generic_name, batch_no) in rows
    ]
    if include_dispensing and (not status_filter or TxnStatusEnum.CONFIRMED in status_filter):
        dispensing = (
            select(CustomerSale, NodeRegistry, ProductMaster.generic_name, BatchRegistry.batch_no)
            .join(NodeRegistry, NodeRegistry.node_id == CustomerSale.retailer_node_id)
            .join(ProductMaster, ProductMaster.drug_code == CustomerSale.drug_code)
            .join(BatchRegistry, BatchRegistry.batch_id == CustomerSale.batch_id)
        )
        sale_filters = []
        if drug_code:
            sale_filters.append(CustomerSale.drug_code == drug_code)
        if batch_no:
            sale_filters.append(BatchRegistry.batch_no.ilike(f"%{batch_no}%"))
        if batch_id:
            sale_filters.append(CustomerSale.batch_id == batch_id)
        if district:
            sale_filters.append(NodeRegistry.district == district)
        if firm_node_id:
            sale_filters.append(CustomerSale.retailer_node_id == firm_node_id)
        if date_from:
            sale_filters.append(CustomerSale.sold_at >= datetime.combine(date_from, datetime.min.time(), tzinfo=UTC))
        if date_to:
            sale_filters.append(CustomerSale.sold_at <= datetime.combine(date_to, datetime.max.time(), tzinfo=UTC))
        if sale_filters:
            dispensing = dispensing.where(*sale_filters)
        sale_rows = (await db.execute(dispensing.order_by(desc(CustomerSale.sold_at)))).all()
        items.extend({
            "txn_id": sale.sale_id,
            "txn_type": "DISPENSING",
            "status": "CONFIRMED",
            "qty": int(sale.qty),
            "logged_at": sale.sold_at.isoformat(),
            "drug_code": sale.drug_code,
            "drug_generic_name": generic_name,
            "batch_no": sale_batch_no,
            "vehicle_no": None,
            "logistics_partner": None,
            "logistics_phone": None,
            "from_trade_name": seller.trade_name,
            "from_ufid": seller.ufid,
            "from_district": seller.district,
            "from_node_type": seller.node_type.value,
            "to_trade_name": "Patient",
            "to_ufid": None,
            "to_district": seller.district,
            "to_node_type": "PATIENT",
        } for sale, seller, generic_name, sale_batch_no in sale_rows)

    items.sort(key=lambda item: item["logged_at"], reverse=True)
    total = len(items)
    items = items[(page - 1) * page_size: page * page_size]
    return ApiResponse.ok({
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
    })


@router.get(
    "/transactions/{txn_id}",
    summary="Full movement and transport details for one transaction",
)
async def admin_transaction_detail(
    txn_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    try:
        transaction = await InventoryService(db)._fetch_txn_response(txn_id)
    except Exception as exc:
        # The service query is a scalar-one lookup; expose a normal API 404
        # instead of leaking its database exception.
        from sqlalchemy.exc import NoResultFound
        if isinstance(exc, NoResultFound):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                detail={"code": "TRANSACTION_NOT_FOUND", "message": "Transaction not found"}) from exc
        raise
    return ApiResponse.ok(transaction)


# ── Global search ─────────────────────────────────────────────────────────────

@router.get(
    "/batches/{batch_no}/trace",
    summary="Trace all transactions for one batch number",
)
async def admin_batch_trace(
    batch_no: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    FromNode = aliased(NodeRegistry)
    ToNode = aliased(NodeRegistry)
    rows = (await db.execute(
        select(TransactionLog, FromNode, ToNode, ProductMaster.generic_name, BatchRegistry.batch_no)
        .join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
        .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .join(BatchRegistry, BatchRegistry.batch_id == TransactionLog.batch_id)
        .where(BatchRegistry.batch_no.ilike(batch_no))
        .order_by(TransactionLog.logged_at.asc())
    )).all()

    items = [
        {
            "txn_id": t.txn_id,
            "txn_type": t.txn_type.value,
            "status": t.status.value,
            "qty": int(t.qty),
            "logged_at": t.logged_at.isoformat(),
            "drug_code": t.drug_code,
            "drug_generic_name": generic_name,
            "batch_no": row_batch_no,
            "vehicle_no": t.vehicle_no,
            "logistics_partner": t.logistics_partner,
            "logistics_phone": t.logistics_phone,
            "payment_mode": t.payment_mode,
            "payment_reference": t.payment_reference,
            "cheque_no": t.cheque_no,
            "from_trade_name": fn.trade_name,
            "from_ufid": fn.ufid,
            "from_district": fn.district,
            "from_node_type": fn.node_type.value,
            "to_trade_name": tn.trade_name,
            "to_ufid": tn.ufid,
            "to_district": tn.district,
            "to_node_type": tn.node_type.value,
        }
        for (t, fn, tn, generic_name, row_batch_no) in rows
    ]
    return ApiResponse.ok({
        "items": items,
        "total": len(items),
        "batch_no": batch_no,
    })


@router.get(
    "/search",
    summary="Search firms (name / UFID / license / GSTIN) and transactions (by id prefix)",
)
async def admin_search(
    q: str = Query(..., min_length=2, max_length=100),
    limit: int = Query(default=5, ge=1, le=20),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    needle = q.strip()
    if not needle:
        return ApiResponse.ok({"firms": [], "transactions": []})
    like = f"%{needle}%"

    firm_rows = (await db.execute(
        select(
            NodeRegistry.node_id,
            NodeRegistry.ufid,
            NodeRegistry.trade_name,
            NodeRegistry.legal_name,
            NodeRegistry.node_type,
            NodeRegistry.status,
            NodeRegistry.license_no,
            NodeRegistry.gstin,
            NodeRegistry.district,
            NodeRegistry.state,
        )
        .where(
            NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER]),
            (NodeRegistry.trade_name.ilike(like))
            | (NodeRegistry.legal_name.ilike(like))
            | (NodeRegistry.ufid.ilike(like))
            | (NodeRegistry.license_no.ilike(like))
            | (NodeRegistry.gstin.ilike(like)),
        )
        .order_by(NodeRegistry.trade_name.asc())
        .limit(limit)
    )).all()
    firms = [
        {
            "node_id": r.node_id,
            "ufid": r.ufid,
            "trade_name": r.trade_name,
            "legal_name": r.legal_name,
            "node_type": r.node_type.value,
            "status": r.status.value,
            "license_no": r.license_no,
            "gstin": r.gstin,
            "district": r.district,
            "state": r.state,
        }
        for r in firm_rows
    ]

    # Transactions: match on txn_id prefix or invoice_no
    FromNode = aliased(NodeRegistry)
    ToNode = aliased(NodeRegistry)
    txn_rows = (await db.execute(
        select(
            TransactionLog.txn_id,
            TransactionLog.txn_type,
            TransactionLog.status,
            TransactionLog.qty,
            TransactionLog.invoice_no,
            TransactionLog.logged_at,
            FromNode.trade_name.label("from_trade_name"),
            ToNode.trade_name.label("to_trade_name"),
            ProductMaster.generic_name.label("drug_generic_name"),
        )
        .join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
        .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .where(
            (TransactionLog.txn_id.ilike(f"{needle}%"))
            | (TransactionLog.invoice_no.ilike(like)),
        )
        .order_by(desc(TransactionLog.logged_at))
        .limit(limit)
    )).all()
    transactions = [
        {
            "txn_id": r.txn_id,
            "txn_type": r.txn_type.value,
            "status": r.status.value,
            "qty": int(r.qty),
            "invoice_no": r.invoice_no,
            "logged_at": r.logged_at.isoformat(),
            "from_trade_name": r.from_trade_name,
            "to_trade_name": r.to_trade_name,
            "drug_generic_name": r.drug_generic_name,
        }
        for r in txn_rows
    ]

    return ApiResponse.ok({"firms": firms, "transactions": transactions})


# ── Nodes list ────────────────────────────────────────────────────────────────

@router.get("/nodes", summary="List all registered nodes (any type/status)")
async def list_nodes(
    status_filter: NodeStatusEnum | None = Query(default=None, alias="status"),
    type_filter: NodeTypeEnum | None = Query(default=None, alias="node_type"),
    region: Literal["punjab", "other"] | None = Query(
        default=None,
        description="Geographic split: 'punjab' = state=Punjab; 'other' = everything else.",
    ),
    expiring_within_days: int | None = Query(
        default=None, ge=1, le=365,
        description="Show only firms whose license_validity falls within the next N days (inclusive of today).",
    ),
    docs: Literal["bad"] | None = Query(
        default=None,
        description="'bad' = drug-license or GST-cert verification status is MISMATCH.",
    ),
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
    # "Firms" excludes ADMIN / INSPECTOR — those are platform users, not firms.
    q = select(NodeRegistry).where(
        NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER])
    )
    if status_filter:
        q = q.where(NodeRegistry.status == status_filter)
    if type_filter and type_filter in (NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER):
        q = q.where(NodeRegistry.node_type == type_filter)
    if region == "punjab":
        q = q.where(NodeRegistry.state == "Punjab")
    elif region == "other":
        q = q.where(NodeRegistry.state != "Punjab")
    if expiring_within_days is not None:
        today_ist = datetime.now(IST).date()
        q = q.where(
            NodeRegistry.license_validity >= today_ist,
            NodeRegistry.license_validity <= today_ist + timedelta(days=expiring_within_days),
        )
    if docs == "bad":
        q = q.where(
            (NodeRegistry.drug_license_verification_status == DocVerificationStatusEnum.MISMATCH)
            | (NodeRegistry.gst_cert_verification_status == DocVerificationStatusEnum.MISMATCH)
        )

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
    from services.firm_service import resolve_district as _resolve_district
    _gd = await _resolve_district(db, body.district_id)
    node.district = _gd.name
    node.district_id = _gd.district_id
    node.state = body.state
    node.pincode = body.pincode
    node.police_station = body.police_station
    node.contact_name = body.contact_name
    node.contact_phone = body.contact_phone
    node.drug_license_doc = body.drug_license_doc
    node.gst_cert_doc = body.gst_cert_doc
    node.cin_doc_s3_key = body.cin_doc_s3_key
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

    db.add(AuditLog(
        log_id=str(__import__("ulid").new()),
        node_id=admin.node_id,
        action=AuditActionEnum.UPDATE,
        entity_type="node_registry",
        entity_id=node_id,
        old_value=None,
        new_value={"action": "admin_edit"},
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


@router.patch("/nodes/{node_id}/reinstate", summary="Reinstate a suspended node (SUSPENDED → APPROVED)")
async def reinstate_node(
    node_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    node = await _get_any_node(node_id, db)
    if node.status != NodeStatusEnum.SUSPENDED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NOT_SUSPENDED",
                    "message": f"Node is in status {node.status.value}; only SUSPENDED nodes can be reinstated"},
        )
    node.status = NodeStatusEnum.APPROVED
    db.add(node)
    await db.commit()
    logger.info("Admin reinstated node: node_id=%s by=%s", node_id, admin.node_id)
    return ApiResponse.ok({"node_id": node_id, "status": "APPROVED"})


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
    await notify(
        db, node_id=node.node_id,
        kind=NotificationKindEnum.FIRM_APPROVED,
        title="Your firm has been approved",
        body=f"You can now start operations. Your UFID is {node.ufid}.",
        link="/dashboard",
    )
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
    await notify(
        db, node_id=node.node_id,
        kind=NotificationKindEnum.FIRM_REJECTED,
        title="Your firm registration was rejected",
        body=f"Reason: {body.reason}. Update your details and re-apply.",
        link="/dashboard/reapply",
    )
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


# ── Per-firm activity (used by the Review drawer) ─────────────────────────────


@router.get(
    "/nodes/{node_id}/activity",
    response_model=ApiResponse[dict],
    summary="Stock holdings + recent transactions for a single firm",
)
async def admin_node_activity(
    node_id: str,
    txn_limit: int = Query(default=8, ge=1, le=50),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    """
    Returns a compact activity summary used by the firm Review drawer:
      * stock holdings — qty_in_hand per drug, rolled across batches
      * recent_transactions — last N rows from transaction_log where this firm
        is the sender OR receiver
    """
    await _get_any_node(node_id, db)

    # Holdings — sum qty_in_hand across batches per drug.
    holdings_q = (
        select(
            ProductMaster.drug_code,
            ProductMaster.generic_name,
            ProductMaster.schedule_class,
            func.sum(StockLedger.qty_in_hand).label("qty"),
            func.count(StockLedger.batch_id).label("batches"),
        )
        .select_from(StockLedger)
        .join(ProductMaster, ProductMaster.drug_code == StockLedger.drug_code)
        .where(StockLedger.node_id == node_id)
        .where(StockLedger.qty_in_hand > 0)
        .group_by(ProductMaster.drug_code, ProductMaster.generic_name, ProductMaster.schedule_class)
        .order_by(func.sum(StockLedger.qty_in_hand).desc())
    )
    holdings = [
        {
            "drug_code": r.drug_code,
            "generic_name": r.generic_name,
            "schedule_class": r.schedule_class.value,
            "qty": int(r.qty or 0),
            "batches": int(r.batches or 0),
        }
        for r in (await db.execute(holdings_q)).all()
    ]

    # Recent transactions — last N where this node is sender or receiver.
    from_node = aliased(NodeRegistry)
    to_node = aliased(NodeRegistry)
    txn_q = (
        select(
            TransactionLog,
            ProductMaster.generic_name.label("drug_name"),
            from_node.trade_name.label("from_name"),
            to_node.trade_name.label("to_name"),
        )
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .join(from_node, from_node.node_id == TransactionLog.from_node_id)
        .join(to_node, to_node.node_id == TransactionLog.to_node_id)
        .where(
            (TransactionLog.from_node_id == node_id)
            | (TransactionLog.to_node_id == node_id)
        )
        .order_by(TransactionLog.logged_at.desc())
        .limit(txn_limit)
    )
    txns = []
    for txn, drug_name, from_name, to_name in (await db.execute(txn_q)).all():
        txns.append({
            "txn_id": txn.txn_id,
            "txn_type": txn.txn_type.value,
            "status": txn.status.value,
            "qty": txn.qty,
            "drug_generic_name": drug_name,
            "drug_code": txn.drug_code,
            "from_trade_name": from_name,
            "to_trade_name": to_name,
            "from_is_self": txn.from_node_id == node_id,
            "invoice_no": txn.invoice_no,
            "logged_at": txn.logged_at.isoformat(),
        })

    return ApiResponse.ok({
        "node_id": node_id,
        "holdings": holdings,
        "recent_transactions": txns,
    })


# ── Document viewing ──────────────────────────────────────────────────────────


@router.get(
    "/documents/view",
    response_model=ApiResponse[dict],
    summary="Admin: short-lived CloudFront URL for any document key",
)
async def admin_document_view_url(
    key: str,
    request: Request,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    """
    Mirror of `/v1/inspector/documents/view`. Demo-stub keys
    (written by `scripts/seed_demo.py`) are short-circuited to a public
    placeholder PDF inside the S3 service.
    """
    from services.s3_service import get_s3_service
    s3 = get_s3_service()
    try:
        view_url = s3.generate_cloudfront_view_url(key)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIEW_URL_ERROR", "message": str(exc)},
        ) from exc
    from services.audit_service import add_audit_log
    add_audit_log(
        db, action="DOCUMENT_VIEW", category="DOCUMENT_ACCESS",
        entity_type="document", entity_id=key, actor=admin,
        summary="Admin viewed a firm document", request=request,
    )
    return ApiResponse.ok({"url": view_url, "expires_in": 300})


# ── License renewal review (admin) ────────────────────────────────────────────

from fastapi import BackgroundTasks
from services.verification_runner import run_verifications


def _renewal_to_response(
    renewal: LicenseRenewalRequest,
    node: NodeRegistry | None,
) -> LicenseRenewalResponse:
    base = LicenseRenewalResponse.model_validate(renewal)
    if node is not None:
        base.trade_name = node.trade_name
        base.ufid = node.ufid
    return base


@router.get(
    "/license-renewals",
    response_model=ApiResponse[LicenseRenewalListResponse],
    summary="List license renewals (optionally filtered by status)",
)
async def admin_list_license_renewals(
    status_filter: LicenseRenewalStatusEnum | None = Query(default=None, alias="status"),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(LicenseRenewalRequest, NodeRegistry)
        .join(NodeRegistry, NodeRegistry.node_id == LicenseRenewalRequest.node_id)
        .order_by(desc(LicenseRenewalRequest.submitted_at))
    )
    if status_filter:
        stmt = stmt.where(LicenseRenewalRequest.status == status_filter)
    rows = (await db.execute(stmt)).all()
    items = [_renewal_to_response(renewal, node) for renewal, node in rows]
    return ApiResponse.ok(LicenseRenewalListResponse(items=items, total=len(items)))


@router.patch(
    "/license-renewals/{renewal_id}/approve",
    response_model=ApiResponse[LicenseRenewalResponse],
    summary="Approve a license renewal — updates the firm's license fields",
)
async def admin_approve_license_renewal(
    renewal_id: str,
    body: LicenseRenewalReviewRequest,
    background: BackgroundTasks,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    renewal = (await db.execute(
        select(LicenseRenewalRequest).where(LicenseRenewalRequest.renewal_id == renewal_id)
    )).scalar_one_or_none()
    if not renewal:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Renewal not found"})
    if renewal.status != LicenseRenewalStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NOT_PENDING", "message": f"Renewal already {renewal.status.value}."},
        )

    node = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == renewal.node_id)
    )).scalar_one()

    # Apply renewal to the node
    node.license_no = renewal.new_license_no
    node.license_authority = renewal.new_license_authority
    node.license_validity = renewal.new_license_validity
    node.drug_license_doc = renewal.new_doc_s3_key
    node.drug_license_verification_status = DocVerificationStatusEnum.PENDING
    node.drug_license_verification_notes = None

    renewal.status = LicenseRenewalStatusEnum.APPROVED
    renewal.reviewed_by = admin.node_id
    renewal.reviewed_at = datetime.now(UTC)
    renewal.review_notes = body.notes

    await notify(
        db, node_id=node.node_id,
        kind=NotificationKindEnum.RENEWAL_APPROVED,
        title="License renewal approved",
        body=f"Your drug-licence renewal to {renewal.new_license_no} (valid till {renewal.new_license_validity.isoformat()}) was approved.",
        link="/dashboard",
    )

    await db.commit()
    await db.refresh(renewal)
    await db.refresh(node)

    # Kick off doc/GSTIN re-verification in the background.
    background.add_task(run_verifications, node.node_id)

    return ApiResponse.ok(_renewal_to_response(renewal, node))


@router.patch(
    "/license-renewals/{renewal_id}/reject",
    response_model=ApiResponse[LicenseRenewalResponse],
    summary="Reject a license renewal",
)
async def admin_reject_license_renewal(
    renewal_id: str,
    body: LicenseRenewalReviewRequest,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    renewal = (await db.execute(
        select(LicenseRenewalRequest).where(LicenseRenewalRequest.renewal_id == renewal_id)
    )).scalar_one_or_none()
    if not renewal:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Renewal not found"})
    if renewal.status != LicenseRenewalStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NOT_PENDING", "message": f"Renewal already {renewal.status.value}."},
        )

    renewal.status = LicenseRenewalStatusEnum.REJECTED
    renewal.reviewed_by = admin.node_id
    renewal.reviewed_at = datetime.now(UTC)
    renewal.review_notes = body.notes

    await notify(
        db, node_id=renewal.node_id,
        kind=NotificationKindEnum.RENEWAL_REJECTED,
        title="License renewal rejected",
        body=(
            f"Your renewal request for licence {renewal.new_license_no} was rejected."
            + (f" Notes: {body.notes}" if body.notes else "")
            + " You may submit a new request."
        ),
        link="/dashboard",
    )

    await db.commit()
    await db.refresh(renewal)

    node = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == renewal.node_id)
    )).scalar_one_or_none()
    return ApiResponse.ok(_renewal_to_response(renewal, node))


@router.get(
    "/license-renewals/{renewal_id}/doc-url",
    summary="Admin: short-lived CloudFront URL for a renewal doc (new or old)",
)
async def admin_renewal_doc_url(
    renewal_id: str,
    which: Literal["new", "old"] = Query(default="new"),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    renewal = (await db.execute(
        select(LicenseRenewalRequest).where(LicenseRenewalRequest.renewal_id == renewal_id)
    )).scalar_one_or_none()
    if not renewal:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Renewal not found"})

    key = renewal.new_doc_s3_key if which == "new" else renewal.old_doc_s3_key
    if not key:
        raise HTTPException(status_code=404, detail={"code": "NO_DOC", "message": f"No {which} doc on this renewal"})

    from services.s3_service import get_s3_service
    s3 = get_s3_service()
    try:
        view_url = s3.generate_cloudfront_view_url(key)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIEW_URL_ERROR", "message": str(exc)},
        ) from exc
    return ApiResponse.ok({"url": view_url, "expires_in": 300})


# ── Inspector accounts (admin manages) ────────────────────────────────────────

@router.get(
    "/inspectors",
    response_model=ApiResponse[AdminInspectorListResponse],
    summary="List all inspector accounts (joined with their district)",
)
async def admin_list_inspectors(
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    from models.geography_district import GeographyDistrict
    from models.inspector_district import InspectorDistrict

    rows = (await db.execute(
        select(NodeRegistry)
        .where(NodeRegistry.node_type == NodeTypeEnum.INSPECTOR)
        .order_by(NodeRegistry.district.asc(), NodeRegistry.created_at.desc())
    )).scalars().all()

    # Hydrate the full set of districts each inspector covers.
    primary_by_inspector = {r.node_id: r.district_id for r in rows}
    by_inspector: dict[str, list[InspectorDistrictBrief]] = {}
    if rows:
        join_rows = (await db.execute(
            select(
                InspectorDistrict.inspector_node_id,
                InspectorDistrict.district_id,
                GeographyDistrict.name,
            )
            .join(
                GeographyDistrict,
                GeographyDistrict.district_id == InspectorDistrict.district_id,
            )
            .where(
                InspectorDistrict.inspector_node_id.in_({r.node_id for r in rows})
            )
            .order_by(GeographyDistrict.name.asc())
        )).all()
        for inspector_id, district_id, name in join_rows:
            by_inspector.setdefault(inspector_id, []).append(
                InspectorDistrictBrief(
                    district_id=district_id, name=name,
                    is_primary=district_id == primary_by_inspector.get(inspector_id),
                )
            )

    items = [
        AdminInspectorItem(
            node_id=r.node_id,
            ufid=r.ufid,
            status=r.status,
            trade_name=r.trade_name,
            legal_name=r.legal_name,
            contact_name=r.contact_name,
            contact_email=r.contact_email,
            contact_phone=r.contact_phone,
            district=r.district,
            district_id=r.district_id,
            state=r.state,
            districts=by_inspector.get(r.node_id, []),
            created_at=r.created_at,
            approved_at=r.approved_at,
        )
        for r in rows
    ]
    return ApiResponse.ok(AdminInspectorListResponse(items=items, total=len(items)))


@router.post(
    "/inspectors",
    response_model=ApiResponse[AdminCreateInspectorResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Create an inspector account tied to a district (one per district)",
)
async def admin_create_inspector(
    body: AdminCreateInspectorRequest,
    request: Request,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    import ulid as _ulid
    from models.audit_log import AuditLog
    from models.enums import AuditActionEnum
    from services.firm_service import (
        generate_temp_password,
        generate_ufid,
        resolve_district,
    )

    if (await db.execute(
        select(NodeRegistry).where(NodeRegistry.contact_email == str(body.contact_email))
    )).scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_EXISTS", "message": "An account with this email already exists"},
        )

    try:
        district = await resolve_district(db, body.district_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail={"code": "INVALID_DISTRICT", "message": str(exc)}) from exc

    if (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
            NodeRegistry.district_id == district.district_id,
        )
    )).scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "DISTRICT_HAS_INSPECTOR",
                "message": f"{district.name} already has an inspector. Reassign or delete the existing one first.",
            },
        )

    node_id = str(_ulid.new())
    ufid = generate_ufid(NodeTypeEnum.INSPECTOR)
    now = datetime.now(UTC)

    node = NodeRegistry(
        node_id=node_id,
        ufid=ufid,
        node_type=NodeTypeEnum.INSPECTOR,
        status=NodeStatusEnum.APPROVED,
        cognito_sub=None,
        # Inspectors don't carry a drug licence themselves — these columns are
        # NOT NULL so we drop in deterministic placeholders.
        license_no=f"INSP-{ufid}",
        license_authority="Punjab State Drug Controller",
        license_validity=now.date().replace(year=now.year + 50),
        gstin="00AAAAA0000A1Z0",
        trade_name=body.trade_name,
        legal_name=body.legal_name,
        address=f"Office of the Inspector — {district.name}",
        district=district.name,
        district_id=district.district_id,
        state=body.state,
        pincode="000000",
        contact_name=body.contact_name,
        contact_phone=body.contact_phone,
        contact_email=str(body.contact_email),
        approved_by=admin.node_id,
        approved_at=now,
    )
    db.add(node)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "DISTRICT_HAS_INSPECTOR",
                    "message": f"{district.name} already has an inspector."},
        ) from exc

    # Record the assignment in the join table — the source of truth for
    # multi-district scoping. The legacy node_registry.district_id stays as
    # the inspector's primary / home district.
    from services.inspector_districts import add_inspector_district
    try:
        await add_inspector_district(
            db,
            inspector_node_id=node_id,
            district_id=district.district_id,
            assigned_by_node_id=admin.node_id,
        )
        await db.flush()
    except ValueError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "DISTRICT_HAS_INSPECTOR", "message": str(exc)},
        ) from exc

    cognito = get_cognito_service()
    temp = generate_temp_password()
    cognito_sub = cognito.admin_create_user(
        email=str(body.contact_email),
        node_id=node_id,
        node_type=NodeTypeEnum.INSPECTOR.value,
        temp_password=temp,
    )
    cognito.admin_set_permanent_password(
        email=str(body.contact_email),
        password=body.initial_password,
    )
    node.cognito_sub = cognito_sub
    db.add(node)

    db.add(AuditLog(
        log_id=str(_ulid.new()),
        node_id=admin.node_id,
        action=AuditActionEnum.CREATE,
        entity_type="node_registry",
        entity_id=node_id,
        old_value=None,
        new_value={
            "node_id": node_id,
            "ufid": ufid,
            "node_type": NodeTypeEnum.INSPECTOR.value,
            "district_id": district.district_id,
            "district": district.name,
            "created_by": "admin",
        },
        logged_at=now,
    ))
    await db.commit()

    logger.info("Admin created inspector: node_id=%s district=%s", node_id, district.name)
    return ApiResponse.ok(AdminCreateInspectorResponse(
        node_id=node_id,
        ufid=ufid,
        status=NodeStatusEnum.APPROVED,
        cognito_username=str(body.contact_email),
        initial_password=body.initial_password,
    ))


async def _inspector_item(db: AsyncSession, node: NodeRegistry) -> AdminInspectorItem:
    """Serialise one inspector, including every district they cover."""
    from models.geography_district import GeographyDistrict
    from models.inspector_district import InspectorDistrict

    rows = (await db.execute(
        select(InspectorDistrict.district_id, GeographyDistrict.name)
        .join(GeographyDistrict, GeographyDistrict.district_id == InspectorDistrict.district_id)
        .where(InspectorDistrict.inspector_node_id == node.node_id)
        .order_by(GeographyDistrict.name.asc())
    )).all()
    return AdminInspectorItem(
        node_id=node.node_id, ufid=node.ufid, status=node.status,
        trade_name=node.trade_name, legal_name=node.legal_name,
        contact_name=node.contact_name, contact_email=node.contact_email,
        contact_phone=node.contact_phone, district=node.district,
        district_id=node.district_id, state=node.state,
        districts=[
            InspectorDistrictBrief(
                district_id=d_id, name=name, is_primary=d_id == node.district_id,
            )
            for d_id, name in rows
        ],
        created_at=node.created_at, approved_at=node.approved_at,
    )


@router.patch(
    "/inspectors/{node_id}/reassign",
    response_model=ApiResponse[AdminInspectorItem],
    summary="Move an inspector to a different district",
)
async def admin_reassign_inspector(
    node_id: str,
    body: AdminReassignInspectorRequest,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    from services.firm_service import resolve_district

    node = (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_id == node_id,
            NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
        )
    )).scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "INSPECTOR_NOT_FOUND", "message": f"No inspector with id {node_id}"})

    try:
        district = await resolve_district(db, body.district_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail={"code": "INVALID_DISTRICT", "message": str(exc)}) from exc

    if district.district_id != node.district_id:
        # Sync the join table: swap the old primary's row for the new district.
        # Other districts the inspector covers (via the multi-district endpoint)
        # are preserved untouched.
        from sqlalchemy import delete as sa_delete

        from models.inspector_district import InspectorDistrict
        from services.inspector_districts import add_inspector_district

        try:
            await add_inspector_district(
                db,
                inspector_node_id=node_id,
                district_id=district.district_id,
                assigned_by_node_id=admin.node_id,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "DISTRICT_HAS_INSPECTOR", "message": str(exc)},
            ) from exc

        await db.execute(
            sa_delete(InspectorDistrict).where(
                InspectorDistrict.inspector_node_id == node_id,
                InspectorDistrict.district_id == node.district_id,
            )
        )

        node.district = district.name
        node.district_id = district.district_id
        node.address = f"Office of the Inspector — {district.name}"
        db.add(node)
        await db.commit()
        await db.refresh(node)

    return ApiResponse.ok(AdminInspectorItem(
        node_id=node.node_id, ufid=node.ufid, status=node.status,
        trade_name=node.trade_name, legal_name=node.legal_name,
        contact_name=node.contact_name, contact_email=node.contact_email,
        contact_phone=node.contact_phone, district=node.district,
        district_id=node.district_id, state=node.state,
        created_at=node.created_at, approved_at=node.approved_at,
    ))


@router.patch(
    "/inspectors/{node_id}",
    response_model=ApiResponse[AdminInspectorItem],
    summary="Edit an inspector's contact details",
)
async def admin_update_inspector(
    node_id: str,
    body: AdminUpdateInspectorRequest,
    request: Request,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    """Name and phone only. The login email lives in Cognito and district
    assignment has its own endpoints."""
    node = (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_id == node_id,
            NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
        )
    )).scalar_one_or_none()
    if not node:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "INSPECTOR_NOT_FOUND", "message": f"No inspector with id {node_id}"},
        )

    from models.enums import AuditActionEnum
    from services.audit_service import add_audit_log

    before = {
        "trade_name": node.trade_name, "legal_name": node.legal_name,
        "contact_name": node.contact_name, "contact_phone": node.contact_phone,
    }
    node.trade_name = body.trade_name.strip()
    node.legal_name = body.legal_name.strip()
    node.contact_name = body.contact_name.strip()
    node.contact_phone = body.contact_phone.strip()

    add_audit_log(
        db, action=AuditActionEnum.UPDATE, entity_type="node_registry",
        entity_id=node_id, actor=admin, summary="Admin edited an inspector profile",
        old_value=before,
        new_value={
            "trade_name": node.trade_name, "legal_name": node.legal_name,
            "contact_name": node.contact_name, "contact_phone": node.contact_phone,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(node)
    return ApiResponse.ok(await _inspector_item(db, node))


# ── Inspector district assignments (multi) ────────────────────────────────────

@router.get(
    "/inspectors/{node_id}/districts",
    response_model=ApiResponse[AdminInspectorDistrictsResponse],
    summary="List the districts an inspector covers",
)
async def admin_get_inspector_districts(
    node_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    from models.geography_district import GeographyDistrict
    from models.inspector_district import InspectorDistrict

    if not (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_id == node_id,
            NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
        )
    )).scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "INSPECTOR_NOT_FOUND", "message": f"No inspector with id {node_id}"},
        )

    rows = (await db.execute(
        select(InspectorDistrict.district_id, GeographyDistrict.name)
        .join(GeographyDistrict, GeographyDistrict.district_id == InspectorDistrict.district_id)
        .where(InspectorDistrict.inspector_node_id == node_id)
        .order_by(GeographyDistrict.name.asc())
    )).all()
    return ApiResponse.ok(AdminInspectorDistrictsResponse(
        node_id=node_id,
        districts=[InspectorDistrictBrief(district_id=d, name=n) for d, n in rows],
    ))


@router.put(
    "/inspectors/{node_id}/districts",
    response_model=ApiResponse[AdminInspectorDistrictsResponse],
    summary="Replace the set of districts an inspector covers (each district may be held by only one inspector)",
)
async def admin_set_inspector_districts(
    node_id: str,
    body: AdminSetInspectorDistrictsRequest,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    from models.geography_district import GeographyDistrict
    from services.inspector_districts import set_inspector_districts

    node = (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_id == node_id,
            NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
        )
    )).scalar_one_or_none()
    if not node:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "INSPECTOR_NOT_FOUND", "message": f"No inspector with id {node_id}"},
        )

    # Validate that every requested district actually exists.
    requested = set(body.district_ids)
    valid_rows = (await db.execute(
        select(GeographyDistrict.district_id, GeographyDistrict.name)
        .where(GeographyDistrict.district_id.in_(requested))
    )).all()
    valid_ids = {d for d, _ in valid_rows}
    missing = requested - valid_ids
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "INVALID_DISTRICT",
                    "message": f"Unknown district id(s): {', '.join(sorted(missing))}"},
        )

    # The primary district on node_registry must remain in the set so the
    # office address stays consistent.
    if node.district_id not in requested:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "PRIMARY_DISTRICT_REQUIRED",
                    "message": "The inspector's primary district must be included. "
                               "Use reassign to change the primary first."},
        )

    try:
        await set_inspector_districts(
            db,
            inspector_node_id=node_id,
            district_ids=requested,
            assigned_by_node_id=admin.node_id,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "DISTRICT_HAS_INSPECTOR", "message": str(exc)},
        ) from exc

    await db.commit()

    rows = sorted(valid_rows, key=lambda r: r[1])
    return ApiResponse.ok(AdminInspectorDistrictsResponse(
        node_id=node_id,
        districts=[InspectorDistrictBrief(district_id=d, name=n) for d, n in rows],
    ))


@router.delete(
    "/inspectors/{node_id}",
    summary="Delete an inspector account (Cognito + DB)",
)
async def admin_delete_inspector(
    node_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    node = (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_id == node_id,
            NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
        )
    )).scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "INSPECTOR_NOT_FOUND", "message": f"No inspector with id {node_id}"})

    cognito_sub = node.cognito_sub
    email = node.contact_email

    try:
        await db.delete(node)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "INSPECTOR_HAS_REFS",
                    "message": "Inspector is referenced by audit / approval rows and cannot be hard-deleted."},
        )

    if cognito_sub:
        try:
            get_cognito_service().admin_delete_user(email=email)
        except Exception:
            logger.warning("Could not delete Cognito user for inspector %s", node_id)

    return ApiResponse.ok({"deleted": node_id})
