"""
Admin-only analytical endpoints over the stock + transaction data.

All endpoints require node_type = ADMIN.

GET /v1/admin/stock/by-district     District-ranked stock-in-hand summary
GET /v1/admin/stock/alerts          Firm × drug rows triggering LOW / HIGH / STOCKOUT
GET /v1/admin/trends                Time-series for a chosen metric + filters
GET /v1/admin/flow                  Source-district → destination-district matrix
"""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import and_, case, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import require_roles
from models.batch_registry import BatchRegistry
from models.enums import (
    DestructionStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    ScheduleClassEnum,
    TxnStatusEnum,
)
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_destruction import StockDestruction
from models.stock_ledger import StockLedger
from models.transaction_acknowledgement import TransactionAcknowledgement
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse

router = APIRouter(prefix="/admin", tags=["Admin · Stocks"])
_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))


# ─── Schemas ─────────────────────────────────────────────────────────────────


class EntityHolding(BaseModel):
    node_id: str
    trade_name: str
    node_type: NodeTypeEnum
    qty: int


class DistrictStockRow(BaseModel):
    district: str
    total_qty: int
    distinct_batches: int
    firm_count: int
    schedule_split: dict[str, int]   # {"H": 12000, "H1": 4000, "X": 800}
    entities: list[EntityHolding]


class DistrictStockResponse(BaseModel):
    items: list[DistrictStockRow]
    filters: dict[str, str | None]


class ManufacturerStockRow(BaseModel):
    node_id: str
    trade_name: str
    district: str
    total_qty: int
    distinct_batches: int
    distinct_drugs: int
    schedule_split: dict[str, int]


class ManufacturerStockResponse(BaseModel):
    items: list[ManufacturerStockRow]
    filters: dict[str, str | None]


class StockAlertRow(BaseModel):
    node_id: str
    ufid: str | None
    trade_name: str
    district: str
    node_type: NodeTypeEnum
    drug_code: str
    generic_name: str
    schedule_class: ScheduleClassEnum
    qty_in_hand: int
    low_threshold: int | None
    high_threshold: int | None
    bucket: Literal["STOCKOUT", "LOW", "HIGH"]


class StockAlertsResponse(BaseModel):
    items: list[StockAlertRow]
    counts: dict[str, int]   # {"STOCKOUT": 3, "LOW": 12, "HIGH": 5}


class TrendPoint(BaseModel):
    bucket: date
    value: int


class TrendResponse(BaseModel):
    metric: str
    interval: Literal["day", "week"]
    filters: dict[str, str | None]
    series: list[TrendPoint]


class FlowCell(BaseModel):
    from_district: str
    to_district: str
    qty: int


class FlowResponse(BaseModel):
    districts: list[str]
    cells: list[FlowCell]
    filters: dict[str, str | None]


# ─── Helpers ─────────────────────────────────────────────────────────────────


METRICS = {
    "dispatched_qty",
    "accepted_qty",
    "destroyed_qty",
    "anomaly_rate",
    "schedule_x_share",
}


def _resolve_range(
    since: int | None,
    from_: date | None,
    to: date | None,
) -> tuple[datetime, datetime]:
    """Return [start, end) bounds in UTC. Defaults to last 90 days."""
    now = datetime.now(UTC)
    if from_ is not None:
        start = datetime(from_.year, from_.month, from_.day, tzinfo=UTC)
        end = now if to is None else datetime(to.year, to.month, to.day, tzinfo=UTC) + timedelta(days=1)
    else:
        days = since if since is not None else 90
        if days <= 0 or days > 730:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="since_days must be in 1..730")
        start = now - timedelta(days=days)
        end = now
    if start >= end:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="from must be before to")
    return start, end


def _interval_for(start: datetime, end: datetime, requested: str | None) -> str:
    if requested in ("day", "week"):
        return requested
    span_days = (end - start).days
    return "day" if span_days <= 90 else "week"


# ─── 1. District-wise stocks ──────────────────────────────────────────────────


@router.get(
    "/stock/by-district",
    response_model=ApiResponse[DistrictStockResponse],
    summary="District-ranked stock-in-hand summary",
)
async def stock_by_district(
    drug_code: str | None = Query(None),
    schedule_class: ScheduleClassEnum | None = Query(None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    stock_node_types = [NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT]
    base = (
        select(
            NodeRegistry.district.label("district"),
            func.sum(StockLedger.qty_in_hand).label("total_qty"),
            func.count(func.distinct(StockLedger.batch_id)).label("distinct_batches"),
            func.count(func.distinct(StockLedger.node_id)).label("firm_count"),
        )
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .where(NodeRegistry.state == "Punjab")
        .where(NodeRegistry.status == NodeStatusEnum.APPROVED)
        .where(NodeRegistry.node_type.in_(stock_node_types))
        .where(StockLedger.qty_in_hand > 0)
        .group_by(NodeRegistry.district)
    )
    if drug_code:
        base = base.where(StockLedger.drug_code == drug_code)
    if schedule_class:
        base = base.where(ProductMaster.schedule_class == schedule_class)

    rows = (await db.execute(base)).all()

    # Schedule-class split per district (one extra query, three districts)
    split_q = (
        select(
            NodeRegistry.district,
            ProductMaster.schedule_class,
            func.sum(StockLedger.qty_in_hand).label("qty"),
        )
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .where(NodeRegistry.state == "Punjab")
        .where(NodeRegistry.status == NodeStatusEnum.APPROVED)
        .where(NodeRegistry.node_type.in_(stock_node_types))
        .where(StockLedger.qty_in_hand > 0)
        .group_by(NodeRegistry.district, ProductMaster.schedule_class)
    )
    if drug_code:
        split_q = split_q.where(StockLedger.drug_code == drug_code)
    splits: dict[str, dict[str, int]] = {}
    for d, sc, qty in (await db.execute(split_q)).all():
        splits.setdefault(d, {})[sc.value] = int(qty or 0)

    # Per-district entity breakdown: every MFR / C&F firm holding stock,
    # ordered by qty desc within each district.
    ent_q = (
        select(
            NodeRegistry.district,
            NodeRegistry.node_id,
            NodeRegistry.trade_name,
            NodeRegistry.node_type,
            func.sum(StockLedger.qty_in_hand).label("qty"),
        )
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .where(NodeRegistry.state == "Punjab")
        .where(NodeRegistry.status == NodeStatusEnum.APPROVED)
        .where(NodeRegistry.node_type.in_(
            [NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT]
        ))
        .where(StockLedger.qty_in_hand > 0)
        .group_by(
            NodeRegistry.district, NodeRegistry.node_id,
            NodeRegistry.trade_name, NodeRegistry.node_type,
        )
        .having(func.sum(StockLedger.qty_in_hand) > 0)
        .order_by(NodeRegistry.district, func.sum(StockLedger.qty_in_hand).desc())
    )
    if drug_code:
        ent_q = ent_q.where(StockLedger.drug_code == drug_code)
    if schedule_class:
        ent_q = ent_q.where(ProductMaster.schedule_class == schedule_class)
    entities: dict[str, list[EntityHolding]] = {}
    for d, nid, name, ntype, qty in (await db.execute(ent_q)).all():
        entities.setdefault(d, []).append(EntityHolding(
            node_id=nid, trade_name=name, node_type=ntype, qty=int(qty or 0),
        ))

    items = [
        DistrictStockRow(
            district=r.district,
            total_qty=int(r.total_qty or 0),
            distinct_batches=int(r.distinct_batches or 0),
            firm_count=int(r.firm_count or 0),
            schedule_split=splits.get(r.district, {}),
            entities=entities.get(r.district, []),
        )
        for r in rows
    ]
    items.sort(key=lambda r: r.total_qty, reverse=True)
    return ApiResponse.ok(DistrictStockResponse(
        items=items,
        filters={
            "drug_code": drug_code,
            "schedule_class": schedule_class.value if schedule_class else None,
        },
    ))


# ─── 1b. Manufacturer-wise stocks ────────────────────────────────────────────


@router.get(
    "/stock/by-manufacturer",
    response_model=ApiResponse[ManufacturerStockResponse],
    summary="Manufacturer-ranked stock-in-hand summary",
)
async def stock_by_manufacturer(
    drug_code: str | None = Query(None),
    schedule_class: ScheduleClassEnum | None = Query(None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    base = (
        select(
            NodeRegistry.node_id.label("node_id"),
            NodeRegistry.trade_name.label("trade_name"),
            NodeRegistry.district.label("district"),
            func.sum(StockLedger.qty_in_hand).label("total_qty"),
            func.count(func.distinct(StockLedger.batch_id)).label("distinct_batches"),
            func.count(func.distinct(StockLedger.drug_code)).label("distinct_drugs"),
        )
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .where(NodeRegistry.state == "Punjab")
        .where(NodeRegistry.status == NodeStatusEnum.APPROVED)
        .where(NodeRegistry.node_type == NodeTypeEnum.MANUFACTURER)
        .where(StockLedger.qty_in_hand > 0)
        .group_by(NodeRegistry.node_id, NodeRegistry.trade_name, NodeRegistry.district)
    )
    if drug_code:
        base = base.where(StockLedger.drug_code == drug_code)
    if schedule_class:
        base = base.where(ProductMaster.schedule_class == schedule_class)

    rows = (await db.execute(base)).all()

    split_q = (
        select(
            NodeRegistry.node_id,
            ProductMaster.schedule_class,
            func.sum(StockLedger.qty_in_hand).label("qty"),
        )
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .where(NodeRegistry.state == "Punjab")
        .where(NodeRegistry.status == NodeStatusEnum.APPROVED)
        .where(NodeRegistry.node_type == NodeTypeEnum.MANUFACTURER)
        .where(StockLedger.qty_in_hand > 0)
        .group_by(NodeRegistry.node_id, ProductMaster.schedule_class)
    )
    if drug_code:
        split_q = split_q.where(StockLedger.drug_code == drug_code)
    splits: dict[str, dict[str, int]] = {}
    for nid, sc, qty in (await db.execute(split_q)).all():
        splits.setdefault(nid, {})[sc.value] = int(qty or 0)

    items = [
        ManufacturerStockRow(
            node_id=r.node_id,
            trade_name=r.trade_name,
            district=r.district,
            total_qty=int(r.total_qty or 0),
            distinct_batches=int(r.distinct_batches or 0),
            distinct_drugs=int(r.distinct_drugs or 0),
            schedule_split=splits.get(r.node_id, {}),
        )
        for r in rows
    ]
    items.sort(key=lambda r: r.total_qty, reverse=True)
    return ApiResponse.ok(ManufacturerStockResponse(
        items=items,
        filters={
            "drug_code": drug_code,
            "schedule_class": schedule_class.value if schedule_class else None,
        },
    ))


# ─── 2. Stock alerts ─────────────────────────────────────────────────────────


@router.get(
    "/stock/alerts",
    response_model=ApiResponse[StockAlertsResponse],
    summary="Firm × drug rows that trip LOW / HIGH / STOCKOUT thresholds",
)
async def stock_alerts(
    bucket: Literal["all", "LOW", "HIGH", "STOCKOUT"] = Query("all"),
    district: str | None = Query(None),
    schedule_class: ScheduleClassEnum | None = Query(None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    # Aggregate qty_in_hand per (node, drug). One firm can hold multiple batches
    # of the same molecule across different production runs — we judge alerts
    # against their total holding of the drug, not per-batch.
    holdings_subq = (
        select(
            StockLedger.node_id.label("node_id"),
            StockLedger.drug_code.label("drug_code"),
            func.sum(StockLedger.qty_in_hand).label("qty_in_hand"),
        )
        .group_by(StockLedger.node_id, StockLedger.drug_code)
        .subquery()
    )

    q = (
        select(
            NodeRegistry.node_id,
            NodeRegistry.ufid,
            NodeRegistry.trade_name,
            NodeRegistry.district,
            NodeRegistry.node_type,
            ProductMaster.drug_code,
            ProductMaster.generic_name,
            ProductMaster.schedule_class,
            ProductMaster.low_stock_threshold,
            ProductMaster.high_stock_threshold,
            holdings_subq.c.qty_in_hand,
        )
        .select_from(holdings_subq)
        .join(NodeRegistry, NodeRegistry.node_id == holdings_subq.c.node_id)
        .join(ProductMaster, ProductMaster.drug_code == holdings_subq.c.drug_code)
        .where(NodeRegistry.state == "Punjab")
        .where(NodeRegistry.status == NodeStatusEnum.APPROVED)
        # A drug with no thresholds set generates no alerts.
        .where(
            ProductMaster.low_stock_threshold.is_not(None)
            | ProductMaster.high_stock_threshold.is_not(None)
        )
    )
    if district:
        q = q.where(NodeRegistry.district == district)
    if schedule_class:
        q = q.where(ProductMaster.schedule_class == schedule_class)

    rows = (await db.execute(q)).all()

    items: list[StockAlertRow] = []
    counts = {"STOCKOUT": 0, "LOW": 0, "HIGH": 0}
    for r in rows:
        qty = int(r.qty_in_hand or 0)
        lo = r.low_stock_threshold
        hi = r.high_stock_threshold
        # A zero holding is only flagged as STOCKOUT when a LOW threshold
        # is configured — otherwise an empty holding for a drug with only
        # a HIGH threshold (diversion ceiling) isn't an anomaly.
        if lo is not None and qty == 0:
            b = "STOCKOUT"
        elif lo is not None and 0 < qty < lo:
            b = "LOW"
        elif hi is not None and qty > hi:
            b = "HIGH"
        else:
            continue
        counts[b] += 1
        if bucket != "all" and bucket != b:
            continue
        items.append(StockAlertRow(
            node_id=r.node_id,
            ufid=r.ufid,
            trade_name=r.trade_name,
            district=r.district,
            node_type=r.node_type,
            drug_code=r.drug_code,
            generic_name=r.generic_name,
            schedule_class=r.schedule_class,
            qty_in_hand=qty,
            low_threshold=lo,
            high_threshold=hi,
            bucket=b,
        ))
    # Severity sort: STOCKOUT first, then HIGH (diversion risk), then LOW.
    severity = {"STOCKOUT": 0, "HIGH": 1, "LOW": 2}
    items.sort(key=lambda r: (severity[r.bucket], -r.qty_in_hand))
    return ApiResponse.ok(StockAlertsResponse(items=items, counts=counts))


# ─── 3. Trends ───────────────────────────────────────────────────────────────


@router.get(
    "/trends",
    response_model=ApiResponse[TrendResponse],
    summary="Time-series of a movement metric across the chosen filters",
)
async def trends(
    metric: str = Query("dispatched_qty"),
    drug_code: str | None = Query(None),
    district: str | None = Query(None, description="Sender district (where stock came from)"),
    dest_district: str | None = Query(None, description="Receiver district (where stock went)"),
    schedule_class: ScheduleClassEnum | None = Query(None),
    since_days: int | None = Query(None),
    from_: date | None = Query(None, alias="from"),
    to: date | None = Query(None),
    interval: Literal["day", "week"] | None = Query(None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    if metric not in METRICS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST,
                            detail=f"metric must be one of {sorted(METRICS)}")
    start, end = _resolve_range(since_days, from_, to)
    bucket_size = _interval_for(start, end, interval)
    trunc_fn = "week" if bucket_size == "week" else "day"

    # ── Build per-metric query ────────────────────────────────────────────
    if metric in ("dispatched_qty", "anomaly_rate", "schedule_x_share"):
        from_node = aliased(NodeRegistry)
        to_node = aliased(NodeRegistry)
        # Anchor on transaction_log.logged_at
        bucket_expr = func.date_trunc(trunc_fn, TransactionLog.logged_at).label("bucket")
        q = (
            select(bucket_expr)
            .select_from(TransactionLog)
            .join(from_node, from_node.node_id == TransactionLog.from_node_id)
            .join(to_node, to_node.node_id == TransactionLog.to_node_id)
            .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
            .where(TransactionLog.logged_at >= start)
            .where(TransactionLog.logged_at < end)
        )
        if drug_code:
            q = q.where(TransactionLog.drug_code == drug_code)
        if district:
            q = q.where(from_node.district == district)
        if dest_district:
            q = q.where(to_node.district == dest_district)
        if schedule_class:
            q = q.where(ProductMaster.schedule_class == schedule_class)

        if metric == "dispatched_qty":
            q = q.add_columns(func.sum(TransactionLog.qty).label("value"))
        elif metric == "anomaly_rate":
            # Percent points (0-100), rounded to nearest int.
            anom = func.sum(case(
                (TransactionLog.status.in_(
                    [TxnStatusEnum.REJECTED, TxnStatusEnum.CANCELLED]
                ), 1), else_=0
            ))
            total = func.count(TransactionLog.txn_id)
            q = q.add_columns(
                (func.round(100.0 * anom / func.greatest(total, literal(1)))).label("value")
            )
        else:  # schedule_x_share — qty share of Schedule-X
            x_qty = func.sum(case(
                (ProductMaster.schedule_class == ScheduleClassEnum.X, TransactionLog.qty),
                else_=0,
            ))
            total_qty = func.sum(TransactionLog.qty)
            q = q.add_columns(
                (func.round(100.0 * x_qty / func.greatest(total_qty, literal(1)))).label("value")
            )
        q = q.group_by(bucket_expr).order_by(bucket_expr)

    elif metric == "accepted_qty":
        from_node = aliased(NodeRegistry)
        to_node = aliased(NodeRegistry)
        bucket_expr = func.date_trunc(trunc_fn, TransactionAcknowledgement.acted_at).label("bucket")
        q = (
            select(bucket_expr, func.sum(TransactionLog.qty).label("value"))
            .select_from(TransactionAcknowledgement)
            .join(TransactionLog, TransactionLog.txn_id == TransactionAcknowledgement.txn_id)
            .join(from_node, from_node.node_id == TransactionLog.from_node_id)
            .join(to_node, to_node.node_id == TransactionLog.to_node_id)
            .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
            .where(TransactionAcknowledgement.new_status == TxnStatusEnum.CONFIRMED)
            .where(TransactionAcknowledgement.acted_at >= start)
            .where(TransactionAcknowledgement.acted_at < end)
        )
        if drug_code:
            q = q.where(TransactionLog.drug_code == drug_code)
        if district:
            q = q.where(from_node.district == district)
        if dest_district:
            q = q.where(to_node.district == dest_district)
        if schedule_class:
            q = q.where(ProductMaster.schedule_class == schedule_class)
        q = q.group_by(bucket_expr).order_by(bucket_expr)

    else:  # destroyed_qty
        bucket_expr = func.date_trunc(trunc_fn, StockDestruction.phase2_reviewed_at).label("bucket")
        q = (
            select(bucket_expr, func.sum(StockDestruction.qty_to_destroy).label("value"))
            .select_from(StockDestruction)
            .join(BatchRegistry, BatchRegistry.batch_id == StockDestruction.batch_id)
            .join(NodeRegistry, NodeRegistry.node_id == StockDestruction.node_id)
            .join(ProductMaster, ProductMaster.drug_code == BatchRegistry.drug_code)
            .where(StockDestruction.status == DestructionStatusEnum.COMPLETED)
            .where(StockDestruction.phase2_reviewed_at >= start)
            .where(StockDestruction.phase2_reviewed_at < end)
        )
        if drug_code:
            q = q.where(BatchRegistry.drug_code == drug_code)
        if district:
            q = q.where(NodeRegistry.district == district)
        if schedule_class:
            q = q.where(ProductMaster.schedule_class == schedule_class)
        q = q.group_by(bucket_expr).order_by(bucket_expr)

    rows = (await db.execute(q)).all()
    series = [
        TrendPoint(bucket=r.bucket.date() if hasattr(r.bucket, "date") else r.bucket,
                   value=int(r.value or 0))
        for r in rows
    ]
    return ApiResponse.ok(TrendResponse(
        metric=metric,
        interval=bucket_size,
        filters={
            "drug_code": drug_code,
            "district": district,
            "schedule_class": schedule_class.value if schedule_class else None,
            "from": start.date().isoformat(),
            "to": end.date().isoformat(),
        },
        series=series,
    ))


# ─── 4. District flow matrix ─────────────────────────────────────────────────


@router.get(
    "/flow",
    response_model=ApiResponse[FlowResponse],
    summary="Source-district → destination-district movement matrix for a molecule",
)
async def district_flow(
    drug_code: str | None = Query(None),
    schedule_class: ScheduleClassEnum | None = Query(None),
    since_days: int | None = Query(None),
    from_: date | None = Query(None, alias="from"),
    to: date | None = Query(None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    start, end = _resolve_range(since_days, from_, to)
    src = aliased(NodeRegistry)
    dst = aliased(NodeRegistry)
    q = (
        select(
            src.district.label("from_district"),
            dst.district.label("to_district"),
            func.sum(TransactionLog.qty).label("qty"),
        )
        .select_from(TransactionLog)
        .join(src, src.node_id == TransactionLog.from_node_id)
        .join(dst, dst.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        # Confirmed deliveries only — gross "dispatched" overstates flow
        # because rejections and cancellations boomerang the goods back.
        .where(TransactionLog.status == TxnStatusEnum.CONFIRMED)
        .where(TransactionLog.logged_at >= start)
        .where(TransactionLog.logged_at < end)
        .where(src.state == "Punjab")
        .where(dst.state == "Punjab")
        .group_by(src.district, dst.district)
    )
    if drug_code:
        q = q.where(TransactionLog.drug_code == drug_code)
    if schedule_class:
        q = q.where(ProductMaster.schedule_class == schedule_class)

    cells = [
        FlowCell(from_district=r.from_district, to_district=r.to_district, qty=int(r.qty or 0))
        for r in (await db.execute(q)).all()
    ]
    districts = sorted({c.from_district for c in cells} | {c.to_district for c in cells})
    return ApiResponse.ok(FlowResponse(
        districts=districts,
        cells=cells,
        filters={
            "drug_code": drug_code,
            "schedule_class": schedule_class.value if schedule_class else None,
            "from": start.date().isoformat(),
            "to": end.date().isoformat(),
        },
    ))
