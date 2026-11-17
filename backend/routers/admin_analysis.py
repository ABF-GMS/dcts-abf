"""
Admin monitoring — the two analysis views that sit beside Insights.

GET /v1/admin/flowchart   Batch-tracking tree: manufacturer → C&F → retail tier
GET /v1/admin/heatmap     District heat map with period-over-period comparison

Both are ADMIN-only and read-only.
"""
from __future__ import annotations

import calendar
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import require_roles
from models.batch_registry import BatchRegistry
from models.customer_sale import CustomerSale
from models.enums import NodeTypeEnum, ScheduleClassEnum, TxnStatusEnum
from models.geography_district import GeographyDistrict
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse

router = APIRouter(prefix="/admin", tags=["Admin · Analysis"])
_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))

# Deepest chain the tracking tree will walk: MFR → C&F → Wholesaler →
# Retailer → Hospital / De-addiction centre is five tiers, so six is one
# level of slack without risking a runaway on a cyclic return edge.
_MAX_DEPTH = 6


# ─── Flowchart ───────────────────────────────────────────────────────────────


class FlowNode(BaseModel):
    """One entity in the tracking tree, with what reached it."""
    node_id: str
    ufid: str | None
    trade_name: str
    node_type: NodeTypeEnum
    district: str
    state: str
    # Units that arrived here from the parent. 0 on a root (the manufacturer
    # is the origin — nothing was dispatched *to* it).
    dispatched_qty: int
    in_transit_qty: int
    children: list["FlowNode"] = []


FlowNode.model_rebuild()


class FlowchartResponse(BaseModel):
    roots: list[FlowNode]
    filters: dict[str, str | None]
    total_dispatched_qty: int
    entity_count: int
    # How many registered batches carry the number searched for, ignoring the
    # date window. It separates "no such batch" from "that batch did not move
    # in these dates", which otherwise both render as an empty chart. Zero
    # when no batch number was given.
    matching_batches: int = 0


@router.get(
    "/flowchart",
    response_model=ApiResponse[FlowchartResponse],
    summary="Batch-tracking tree: manufacturer → C&F → retail tier",
)
async def flowchart(
    from_date: date = Query(description="Start of the dispatch window (inclusive)"),
    to_date: date = Query(description="End of the dispatch window (inclusive)"),
    manufacturer_id: str | None = Query(
        default=None,
        description="Restrict to batches owned by this manufacturer. For stock a "
                    "C&F booked on behalf of an out-of-state principal, this is "
                    "the principal's node_id.",
    ),
    drug_code: str | None = Query(default=None),
    batch_no: str | None = Query(
        default=None,
        description="Restrict to one manufacturer's batch number. Matched "
                    "exactly, ignoring case. Batch numbers are the "
                    "manufacturer's own reference and are only unique per "
                    "manufacturer, so a number may match more than one batch.",
    ),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    """Walk the dispatch edges in the window and nest them into a tree.

    Edges come from transaction_log joined to batch_registry, so filtering by
    manufacturer follows batch ownership rather than who shipped — which is
    what makes an on-behalf batch trace back to its real principal.

    `dispatched_qty` counts CONFIRMED movement (goods actually delivered);
    `in_transit_qty` counts INITIATED ones still in escrow.
    """
    lo = datetime.combine(from_date, time.min, tzinfo=UTC)
    hi = datetime.combine(to_date, time.max, tzinfo=UTC)

    edge_rows = (await db.execute(
        _edge_query(lo, hi, manufacturer_id, drug_code, batch_no)
    )).all()

    # Asked without the window, so an empty chart can tell the operator
    # whether the batch number is wrong or the dates are.
    matching_batches = 0
    if batch_no:
        matching_batches = int((await db.execute(
            select(func.count())
            .select_from(BatchRegistry)
            .where(BatchRegistry.batch_no.ilike(batch_no))
        )).scalar_one())

    # Entities referenced by any edge, hydrated once.
    node_ids: set[str] = set()
    for frm, to, _c, _t in edge_rows:
        node_ids.add(frm)
        node_ids.add(to)
    nodes: dict[str, NodeRegistry] = {}
    if node_ids:
        for n in (await db.execute(
            select(NodeRegistry).where(NodeRegistry.node_id.in_(node_ids))
        )).scalars().all():
            nodes[n.node_id] = n

    children_of: dict[str, list[tuple[str, int, int]]] = {}
    has_parent: set[str] = set()
    for frm, to, confirmed, in_transit in edge_rows:
        children_of.setdefault(frm, []).append((to, int(confirmed), int(in_transit)))
        has_parent.add(to)

    # Roots are the manufacturers in play. A C&F that received nothing in the
    # window but shipped onward would otherwise vanish, so anything that has
    # children and no parent is a root too.
    root_ids = [
        nid for nid in children_of
        if nid not in has_parent or nodes[nid].node_type == NodeTypeEnum.MANUFACTURER
    ]
    root_ids = sorted(set(root_ids), key=lambda nid: nodes[nid].trade_name)

    def build(nid: str, qty: int, transit: int, seen: frozenset[str], depth: int) -> FlowNode:
        n = nodes[nid]
        kids: list[FlowNode] = []
        if depth < _MAX_DEPTH:
            for child_id, c_qty, c_transit in sorted(
                children_of.get(nid, []),
                key=lambda e: nodes[e[0]].trade_name,
            ):
                # A return edge can point back up the chain; a per-path visited
                # set keeps that from looping while still allowing the same
                # firm to appear under two different parents.
                if child_id in seen:
                    continue
                kids.append(build(
                    child_id, c_qty, c_transit, seen | {child_id}, depth + 1,
                ))
        return FlowNode(
            node_id=n.node_id,
            ufid=n.ufid,
            trade_name=n.trade_name,
            node_type=n.node_type,
            district=n.district,
            state=n.state,
            dispatched_qty=qty,
            in_transit_qty=transit,
            children=kids,
        )

    roots = [build(nid, 0, 0, frozenset({nid}), 0) for nid in root_ids]
    total = sum(int(c) for _f, _t, c, _i in edge_rows)

    return ApiResponse.ok(FlowchartResponse(
        roots=roots,
        filters={
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "manufacturer_id": manufacturer_id,
            "drug_code": drug_code,
            "batch_no": batch_no,
        },
        total_dispatched_qty=total,
        entity_count=len(nodes),
        matching_batches=matching_batches,
    ))


def _edge_query(
    lo: datetime,
    hi: datetime,
    manufacturer_id: str | None,
    drug_code: str | None,
    batch_no: str | None = None,
) -> Select:
    """from_node → to_node edges with confirmed and in-transit quantities."""
    confirmed = func.coalesce(
        func.sum(TransactionLog.qty).filter(
            TransactionLog.status == TxnStatusEnum.CONFIRMED
        ),
        0,
    )
    in_transit = func.coalesce(
        func.sum(TransactionLog.qty).filter(
            TransactionLog.status == TxnStatusEnum.INITIATED
        ),
        0,
    )
    q = (
        select(
            TransactionLog.from_node_id,
            TransactionLog.to_node_id,
            confirmed,
            in_transit,
        )
        .join(BatchRegistry, BatchRegistry.batch_id == TransactionLog.batch_id)
        .where(
            TransactionLog.logged_at.between(lo, hi),
            TransactionLog.status.in_(
                (TxnStatusEnum.CONFIRMED, TxnStatusEnum.INITIATED)
            ),
        )
        .group_by(TransactionLog.from_node_id, TransactionLog.to_node_id)
    )
    if manufacturer_id:
        q = q.where(BatchRegistry.manufacturer_id == manufacturer_id)
    if drug_code:
        q = q.where(TransactionLog.drug_code == drug_code)
    if batch_no:
        # Exact, case-insensitive. A partial match would quietly fold several
        # batches into one tree, and a chart that claims to follow one batch
        # while actually showing three is worse than no chart.
        q = q.where(BatchRegistry.batch_no.ilike(batch_no))
    return q


# ─── Heat map ────────────────────────────────────────────────────────────────

HeatMetric = Literal["sale", "stock"]
HeatPeriod = Literal[
    "today", "yesterday", "last_7", "last_30",
    "this_month", "last_month", "custom",
]


def _minus_months(d: date, months: int) -> date:
    """Same day-of-month `months` earlier, clamped to the shorter month."""
    total = (d.year * 12 + (d.month - 1)) - months
    year, month = divmod(total, 12)
    month += 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def _preceding(start: date, end: date) -> tuple[date, date]:
    """The window of equal length ending the day before `start`."""
    span = (end - start).days
    prev_end = start - timedelta(days=1)
    return prev_end - timedelta(days=span), prev_end


def _period_bounds(
    period: str,
    as_of: date,
    custom: tuple[date, date, date, date] | None = None,
) -> tuple[date, date, date, date]:
    """(current_start, current_end, previous_start, previous_end).

    Every preset compares against the window of the same length immediately
    before it, so the percentage change is meaningful. The month presets are
    the one place that needs care: "this month" is month-to-date, so it is
    compared against the same number of days at the start of last month rather
    than against a full month, which would always read as a fall.

    `custom` carries the four dates the caller chose and is used as given; the
    two windows may then be any length and in any relation to each other.
    """
    if period == "custom":
        if custom is None:
            raise ValueError("custom period requires four dates")
        return custom
    if period == "today":
        return as_of, as_of, as_of - timedelta(days=1), as_of - timedelta(days=1)
    if period == "yesterday":
        day = as_of - timedelta(days=1)
        before = day - timedelta(days=1)
        return day, day, before, before
    if period in ("last_7", "last_30"):
        span = 7 if period == "last_7" else 30
        cur_start = as_of - timedelta(days=span - 1)
        return cur_start, as_of, *_preceding(cur_start, as_of)
    if period == "this_month":
        cur_start = as_of.replace(day=1)
        # Same elapsed span, anchored to the first of the previous month.
        prev_start = _minus_months(cur_start, 1)
        days_in = (as_of - cur_start).days
        prev_end = min(
            prev_start + timedelta(days=days_in),
            date(prev_start.year, prev_start.month,
                 calendar.monthrange(prev_start.year, prev_start.month)[1]),
        )
        return cur_start, as_of, prev_start, prev_end
    if period == "last_month":
        cur_end = as_of.replace(day=1) - timedelta(days=1)
        cur_start = cur_end.replace(day=1)
        prev_start = _minus_months(cur_start, 1)
        prev_end = date(prev_start.year, prev_start.month,
                        calendar.monthrange(prev_start.year, prev_start.month)[1])
        return cur_start, cur_end, prev_start, prev_end
    raise ValueError(f"unknown period {period!r}")


def _validate_custom(
    period: str,
    current_from: date | None,
    current_to: date | None,
    compare_from: date | None,
    compare_to: date | None,
) -> tuple[date, date, date, date] | None:
    """Check the four custom dates, or confirm none were needed.

    The two windows are allowed to differ in length and to overlap: the
    operator picked them deliberately, and refusing an overlap would block a
    legitimate comparison such as a month against the same month last year.
    Only an inverted range is rejected, because that is always a mistake.
    """
    supplied = [current_from, current_to, compare_from, compare_to]
    if period != "custom":
        if any(d is not None for d in supplied):
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                detail="current_from/current_to/compare_from/compare_to apply "
                       "only when period=custom",
            )
        return None
    if any(d is None for d in supplied):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="period=custom needs current_from, current_to, compare_from "
                   "and compare_to",
        )
    if current_from > current_to:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="current_from must not be after current_to",
        )
    if compare_from > compare_to:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="compare_from must not be after compare_to",
        )
    return current_from, current_to, compare_from, compare_to


class RetailerStock(BaseModel):
    node_id: str
    ufid: str | None
    trade_name: str
    node_type: NodeTypeEnum
    qty: int


class HeatDistrict(BaseModel):
    district: str
    current_value: int
    previous_value: int
    # None when the previous period was zero — "up from nothing" has no
    # percentage, and rendering it as +100% would understate the jump.
    change_pct: float | None
    # Live stock on hand in the district right now, independent of the window.
    stock_in_hand: int
    retailers: list[RetailerStock]


class HeatLegendBucket(BaseModel):
    label: str
    min_value: int
    max_value: int


class HeatmapResponse(BaseModel):
    metric: HeatMetric
    period: HeatPeriod
    metric_label: str
    current_window: dict[str, str]
    previous_window: dict[str, str]
    districts: list[HeatDistrict]
    legend: list[HeatLegendBucket]
    filters: dict[str, str | None]


_METRIC_LABEL: dict[str, str] = {
    "sale": "Units sold to patients",
    "stock": "Units received into the district",
}


@router.get(
    "/heatmap",
    response_model=ApiResponse[HeatmapResponse],
    summary="District heat map with period-over-period comparison",
)
async def heatmap(
    metric: HeatMetric = Query(default="sale"),
    period: HeatPeriod = Query(default="last_30"),
    as_of: date | None = Query(
        default=None, description="End of the current window; defaults to today",
    ),
    current_from: date | None = Query(
        default=None, description="Custom period only: start of the current window",
    ),
    current_to: date | None = Query(
        default=None, description="Custom period only: end of the current window",
    ),
    compare_from: date | None = Query(
        default=None, description="Custom period only: start of the comparison window",
    ),
    compare_to: date | None = Query(
        default=None, description="Custom period only: end of the comparison window",
    ),
    drug_code: str | None = Query(default=None),
    schedule_class: ScheduleClassEnum | None = Query(default=None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    """Per-district quantities for the chosen window and the one before it.

    `sale` counts customer sales logged by retailers in the district.

    `stock` counts units *received into* the district — CONFIRMED inbound
    transactions plus batches booked by firms there. Stock on hand is a live
    snapshot with no history behind it, so it cannot be compared across two
    windows; `stock_in_hand` carries today's figure on every row regardless of
    the window, and the comparison is on receipts.
    """
    today = as_of or datetime.now(UTC).date()
    custom = _validate_custom(
        period, current_from, current_to, compare_from, compare_to,
    )
    cur_start, cur_end, prev_start, prev_end = _period_bounds(period, today, custom)

    districts = list((await db.execute(
        select(GeographyDistrict.name)
        .where(GeographyDistrict.is_active.is_(True))
        .order_by(GeographyDistrict.name.asc())
    )).scalars().all())

    if metric == "sale":
        cur = await _sales_by_district(db, cur_start, cur_end, drug_code, schedule_class)
        prev = await _sales_by_district(db, prev_start, prev_end, drug_code, schedule_class)
    else:
        cur = await _receipts_by_district(db, cur_start, cur_end, drug_code, schedule_class)
        prev = await _receipts_by_district(db, prev_start, prev_end, drug_code, schedule_class)

    on_hand = await _stock_on_hand_by_district(db, drug_code, schedule_class)
    retailers = await _retailer_stock_by_district(db, drug_code, schedule_class)

    # Districts that hold data but are missing from the master (a firm whose
    # district was later deactivated) still deserve a row.
    for name in set(cur) | set(prev) | set(on_hand):
        if name not in districts:
            districts.append(name)

    rows = [
        HeatDistrict(
            district=name,
            current_value=int(cur.get(name, 0)),
            previous_value=int(prev.get(name, 0)),
            change_pct=_pct(int(cur.get(name, 0)), int(prev.get(name, 0))),
            stock_in_hand=int(on_hand.get(name, 0)),
            retailers=retailers.get(name, []),
        )
        for name in districts
    ]

    return ApiResponse.ok(HeatmapResponse(
        metric=metric,
        period=period,
        metric_label=_METRIC_LABEL[metric],
        current_window={"from": cur_start.isoformat(), "to": cur_end.isoformat()},
        previous_window={"from": prev_start.isoformat(), "to": prev_end.isoformat()},
        districts=rows,
        legend=_legend([r.current_value for r in rows]),
        filters={
            "drug_code": drug_code,
            "schedule_class": schedule_class.value if schedule_class else None,
        },
    ))


def _pct(current: int, previous: int) -> float | None:
    if previous == 0:
        return None
    return round((current - previous) / previous * 100, 1)


def _legend(values: list[int]) -> list[HeatLegendBucket]:
    """Five equal-width quantum bands over the observed range.

    Equal width rather than quantiles: the legend has to be readable as
    "this many units", and a quantile band whose edges move with the data
    cannot be compared between two runs of the report.
    """
    top = max(values or [0])
    if top <= 0:
        return [HeatLegendBucket(label="No movement", min_value=0, max_value=0)]
    step = max(1, -(-top // 5))  # ceil
    out: list[HeatLegendBucket] = []
    lo = 0
    for _ in range(5):
        hi = min(top, lo + step - 1)
        out.append(HeatLegendBucket(
            label=f"{lo:,} – {hi:,}", min_value=lo, max_value=hi,
        ))
        if hi >= top:
            break
        lo = hi + 1
    return out


def _drug_filters(q: Select, drug_code: str | None,
                  schedule_class: ScheduleClassEnum | None, drug_col) -> Select:
    if drug_code:
        q = q.where(drug_col == drug_code)
    if schedule_class:
        q = q.join(ProductMaster, ProductMaster.drug_code == drug_col).where(
            ProductMaster.schedule_class == schedule_class
        )
    return q


async def _sales_by_district(
    db: AsyncSession, start: date, end: date,
    drug_code: str | None, schedule_class: ScheduleClassEnum | None,
) -> dict[str, int]:
    q = (
        select(NodeRegistry.district, func.coalesce(func.sum(CustomerSale.qty), 0))
        .join(NodeRegistry, NodeRegistry.node_id == CustomerSale.retailer_node_id)
        .where(CustomerSale.sold_at.between(
            datetime.combine(start, time.min, tzinfo=UTC),
            datetime.combine(end, time.max, tzinfo=UTC),
        ))
        .group_by(NodeRegistry.district)
    )
    q = _drug_filters(q, drug_code, schedule_class, CustomerSale.drug_code)
    return {d: int(v) for d, v in (await db.execute(q)).all()}


async def _receipts_by_district(
    db: AsyncSession, start: date, end: date,
    drug_code: str | None, schedule_class: ScheduleClassEnum | None,
) -> dict[str, int]:
    """CONFIRMED inbound transactions plus batches booked, by receiver district."""
    lo = datetime.combine(start, time.min, tzinfo=UTC)
    hi = datetime.combine(end, time.max, tzinfo=UTC)

    txn_q = (
        select(NodeRegistry.district, func.coalesce(func.sum(TransactionLog.qty), 0))
        .join(NodeRegistry, NodeRegistry.node_id == TransactionLog.to_node_id)
        .where(
            TransactionLog.status == TxnStatusEnum.CONFIRMED,
            TransactionLog.logged_at.between(lo, hi),
        )
        .group_by(NodeRegistry.district)
    )
    txn_q = _drug_filters(txn_q, drug_code, schedule_class, TransactionLog.drug_code)
    out = {d: int(v) for d, v in (await db.execute(txn_q)).all()}

    # A batch enters the chain where it is booked. The holder is whoever the
    # opening ledger row belongs to, which is the manufacturer for its own
    # production and the C&F for an on-behalf consignment.
    Holder = aliased(NodeRegistry)
    batch_q = (
        select(Holder.district, func.coalesce(func.sum(StockLedger.qty_in_hand), 0))
        .select_from(BatchRegistry)
        .join(StockLedger, StockLedger.batch_id == BatchRegistry.batch_id)
        .join(Holder, Holder.node_id == StockLedger.node_id)
        .where(BatchRegistry.created_at.between(lo, hi))
        .group_by(Holder.district)
    )
    batch_q = _drug_filters(batch_q, drug_code, schedule_class, BatchRegistry.drug_code)
    for d, v in (await db.execute(batch_q)).all():
        out[d] = out.get(d, 0) + int(v)
    return out


async def _stock_on_hand_by_district(
    db: AsyncSession, drug_code: str | None,
    schedule_class: ScheduleClassEnum | None,
) -> dict[str, int]:
    q = (
        select(NodeRegistry.district, func.coalesce(func.sum(StockLedger.qty_in_hand), 0))
        .join(NodeRegistry, NodeRegistry.node_id == StockLedger.node_id)
        .where(StockLedger.qty_in_hand > 0)
        .group_by(NodeRegistry.district)
    )
    q = _drug_filters(q, drug_code, schedule_class, StockLedger.drug_code)
    return {d: int(v) for d, v in (await db.execute(q)).all()}


async def _retailer_stock_by_district(
    db: AsyncSession, drug_code: str | None,
    schedule_class: ScheduleClassEnum | None,
) -> dict[str, list[RetailerStock]]:
    """Live stock per retail-tier firm, bucketed by district.

    Retail tier here is retailer, hospital and de-addiction centre — the
    points where stock leaves the tracked chain.
    """
    q = (
        select(
            NodeRegistry.district,
            NodeRegistry.node_id,
            NodeRegistry.ufid,
            NodeRegistry.trade_name,
            NodeRegistry.node_type,
            func.coalesce(func.sum(StockLedger.qty_in_hand), 0).label("qty"),
        )
        .join(NodeRegistry, NodeRegistry.node_id == StockLedger.node_id)
        .where(
            StockLedger.qty_in_hand > 0,
            NodeRegistry.node_type.in_((
                NodeTypeEnum.RETAILER,
                NodeTypeEnum.HOSPITAL,
                NodeTypeEnum.DE_ADDICTION_CENTER,
            )),
        )
        .group_by(
            NodeRegistry.district, NodeRegistry.node_id, NodeRegistry.ufid,
            NodeRegistry.trade_name, NodeRegistry.node_type,
        )
        .order_by(NodeRegistry.district.asc(), func.sum(StockLedger.qty_in_hand).desc())
    )
    q = _drug_filters(q, drug_code, schedule_class, StockLedger.drug_code)
    out: dict[str, list[RetailerStock]] = {}
    for district, node_id, ufid, trade_name, node_type, qty in (await db.execute(q)).all():
        out.setdefault(district, []).append(RetailerStock(
            node_id=node_id, ufid=ufid, trade_name=trade_name,
            node_type=node_type, qty=int(qty),
        ))
    return out
