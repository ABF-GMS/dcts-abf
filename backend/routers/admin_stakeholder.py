"""
Admin monitoring — the single-page stakeholder view.

GET /v1/admin/stakeholders/{node_id}

Everything about one firm on one page: who it actually trades with, twelve
months of movement, its live stock, and where that stock has been going.
Reached from the registry, so the admin picks a firm from the master and
lands here.
"""
from __future__ import annotations

from datetime import UTC, date, datetime, time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import require_roles
from models.customer_sale import CustomerSale
from models.enums import NodeTypeEnum, ScheduleClassEnum, TxnStatusEnum
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from routers.admin_analysis import _minus_months
from schemas.common import ApiResponse

router = APIRouter(prefix="/admin", tags=["Admin · Analysis"])
_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))

_HISTORY_MONTHS = 12


class StakeholderListItem(BaseModel):
    node_id: str
    ufid: str | None
    trade_name: str
    node_type: NodeTypeEnum
    district: str
    state: str
    is_external_manufacturer: bool


class StakeholderListResponse(BaseModel):
    items: list[StakeholderListItem]
    total: int


@router.get(
    "/stakeholders",
    response_model=ApiResponse[StakeholderListResponse],
    summary="Every firm that can be opened as a stakeholder page",
)
async def list_stakeholders(
    node_type: NodeTypeEnum | None = Query(default=None),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    """Picker source for the stakeholder and flowchart views.

    Unlike /admin/nodes this covers the whole trade chain, retail tier
    included, and is not paginated — the dropdowns need every firm at once.
    Platform users (admin, inspector) are not stakeholders and are excluded.
    """
    q = (
        select(NodeRegistry)
        .where(NodeRegistry.node_type.notin_(
            (NodeTypeEnum.ADMIN, NodeTypeEnum.INSPECTOR)
        ))
        .order_by(NodeRegistry.trade_name.asc())
    )
    if node_type:
        q = q.where(NodeRegistry.node_type == node_type)
    rows = (await db.execute(q)).scalars().all()
    items = [
        StakeholderListItem(
            node_id=n.node_id,
            ufid=n.ufid,
            trade_name=n.trade_name,
            node_type=n.node_type,
            district=n.district,
            state=n.state,
            is_external_manufacturer=n.is_external_manufacturer,
        )
        for n in rows
    ]
    return ApiResponse.ok(StakeholderListResponse(items=items, total=len(items)))


class StakeholderPartner(BaseModel):
    node_id: str
    ufid: str | None
    trade_name: str
    node_type: NodeTypeEnum
    district: str
    direction: Literal["upstream", "downstream"]
    txn_count: int
    qty: int


class StakeholderMonth(BaseModel):
    month: str  # YYYY-MM
    inbound_qty: int
    outbound_qty: int
    sold_qty: int


class StakeholderStockRow(BaseModel):
    drug_code: str
    generic_name: str
    schedule_class: ScheduleClassEnum
    qty: int


class StakeholderDistrictRow(BaseModel):
    district: str
    qty: int


class StakeholderResponse(BaseModel):
    node_id: str
    ufid: str | None
    trade_name: str
    legal_name: str
    node_type: NodeTypeEnum
    district: str
    state: str
    contact_name: str
    contact_phone: str
    contact_email: str
    license_no: str
    license_validity: date
    is_external_manufacturer: bool
    partners: list[StakeholderPartner]
    history: list[StakeholderMonth]
    stock: list[StakeholderStockRow]
    total_stock_qty: int
    district_footprint: list[StakeholderDistrictRow]
    filters: dict[str, str | None]


@router.get(
    "/stakeholders/{node_id}",
    response_model=ApiResponse[StakeholderResponse],
    summary="One stakeholder: linkages, 12-month history, stock, district spread",
)
async def stakeholder(
    node_id: str,
    drug_code: str | None = Query(
        default=None, description="Narrow history, partners and stock to one molecule",
    ),
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    node = await db.get(NodeRegistry, node_id)
    if node is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": f"No firm with id {node_id}"},
        )

    today = datetime.now(UTC).date()
    window_start = _minus_months(today, _HISTORY_MONTHS)
    lo = datetime.combine(window_start, time.min, tzinfo=UTC)
    hi = datetime.combine(today, time.max, tzinfo=UTC)

    stock, total = await _stock(db, node_id, drug_code)
    return ApiResponse.ok(StakeholderResponse(
        node_id=node.node_id,
        ufid=node.ufid,
        trade_name=node.trade_name,
        legal_name=node.legal_name,
        node_type=node.node_type,
        district=node.district,
        state=node.state,
        contact_name=node.contact_name,
        contact_phone=node.contact_phone,
        contact_email=node.contact_email,
        license_no=node.license_no,
        license_validity=node.license_validity,
        is_external_manufacturer=node.is_external_manufacturer,
        partners=await _partners(db, node_id, lo, hi, drug_code),
        history=await _history(db, node_id, lo, hi, drug_code),
        stock=stock,
        total_stock_qty=total,
        district_footprint=await _district_footprint(db, node_id, lo, hi, drug_code),
        filters={
            "drug_code": drug_code,
            "from": window_start.isoformat(),
            "to": today.isoformat(),
        },
    ))


def _drug(q: Select, drug_code: str | None, col) -> Select:
    return q.where(col == drug_code) if drug_code else q


async def _partners(
    db: AsyncSession, node_id: str, lo: datetime, hi: datetime,
    drug_code: str | None,
) -> list[StakeholderPartner]:
    """Counterparties it actually traded with, ranked by volume.

    Split by direction so "who supplies this firm" and "who it supplies" read
    as two lists rather than one mixed one.
    """
    out: list[StakeholderPartner] = []
    for direction, own_col, other_col in (
        ("upstream", TransactionLog.to_node_id, TransactionLog.from_node_id),
        ("downstream", TransactionLog.from_node_id, TransactionLog.to_node_id),
    ):
        q = (
            select(
                NodeRegistry.node_id,
                NodeRegistry.ufid,
                NodeRegistry.trade_name,
                NodeRegistry.node_type,
                NodeRegistry.district,
                func.count(TransactionLog.txn_id),
                func.coalesce(func.sum(TransactionLog.qty), 0),
            )
            .join(NodeRegistry, NodeRegistry.node_id == other_col)
            .where(
                own_col == node_id,
                TransactionLog.status == TxnStatusEnum.CONFIRMED,
                TransactionLog.logged_at.between(lo, hi),
            )
            .group_by(
                NodeRegistry.node_id, NodeRegistry.ufid, NodeRegistry.trade_name,
                NodeRegistry.node_type, NodeRegistry.district,
            )
            .order_by(func.sum(TransactionLog.qty).desc())
        )
        q = _drug(q, drug_code, TransactionLog.drug_code)
        for pid, ufid, name, ntype, district, count, qty in (await db.execute(q)).all():
            out.append(StakeholderPartner(
                node_id=pid, ufid=ufid, trade_name=name, node_type=ntype,
                district=district, direction=direction,
                txn_count=int(count), qty=int(qty),
            ))
    return out


async def _history(
    db: AsyncSession, node_id: str, lo: datetime, hi: datetime,
    drug_code: str | None,
) -> list[StakeholderMonth]:
    months: dict[str, StakeholderMonth] = {}

    def row(m: str) -> StakeholderMonth:
        return months.setdefault(
            m, StakeholderMonth(month=m, inbound_qty=0, outbound_qty=0, sold_qty=0),
        )

    bucket = func.to_char(TransactionLog.logged_at, "YYYY-MM")
    for field, col in (
        ("inbound_qty", TransactionLog.to_node_id),
        ("outbound_qty", TransactionLog.from_node_id),
    ):
        q = (
            select(bucket, func.coalesce(func.sum(TransactionLog.qty), 0))
            .where(
                col == node_id,
                TransactionLog.status == TxnStatusEnum.CONFIRMED,
                TransactionLog.logged_at.between(lo, hi),
            )
            .group_by(bucket)
        )
        q = _drug(q, drug_code, TransactionLog.drug_code)
        for m, qty in (await db.execute(q)).all():
            setattr(row(m), field, int(qty))

    sale_bucket = func.to_char(CustomerSale.sold_at, "YYYY-MM")
    sq = (
        select(sale_bucket, func.coalesce(func.sum(CustomerSale.qty), 0))
        .where(
            CustomerSale.retailer_node_id == node_id,
            CustomerSale.sold_at.between(lo, hi),
        )
        .group_by(sale_bucket)
    )
    sq = _drug(sq, drug_code, CustomerSale.drug_code)
    for m, qty in (await db.execute(sq)).all():
        row(m).sold_qty = int(qty)

    return [months[m] for m in sorted(months)]


async def _stock(
    db: AsyncSession, node_id: str, drug_code: str | None,
) -> tuple[list[StakeholderStockRow], int]:
    q = (
        select(
            ProductMaster.drug_code,
            ProductMaster.generic_name,
            ProductMaster.schedule_class,
            func.coalesce(func.sum(StockLedger.qty_in_hand), 0),
        )
        .join(ProductMaster, ProductMaster.drug_code == StockLedger.drug_code)
        .where(StockLedger.node_id == node_id, StockLedger.qty_in_hand > 0)
        .group_by(
            ProductMaster.drug_code, ProductMaster.generic_name,
            ProductMaster.schedule_class,
        )
        .order_by(func.sum(StockLedger.qty_in_hand).desc())
    )
    q = _drug(q, drug_code, StockLedger.drug_code)
    rows = [
        StakeholderStockRow(
            drug_code=code, generic_name=name, schedule_class=sched, qty=int(qty),
        )
        for code, name, sched, qty in (await db.execute(q)).all()
    ]
    return rows, sum(r.qty for r in rows)


async def _district_footprint(
    db: AsyncSession, node_id: str, lo: datetime, hi: datetime,
    drug_code: str | None,
) -> list[StakeholderDistrictRow]:
    """Where this firm's stock went — confirmed outbound by receiver district."""
    Receiver = aliased(NodeRegistry)
    q = (
        select(Receiver.district, func.coalesce(func.sum(TransactionLog.qty), 0))
        .join(Receiver, Receiver.node_id == TransactionLog.to_node_id)
        .where(
            TransactionLog.from_node_id == node_id,
            TransactionLog.status == TxnStatusEnum.CONFIRMED,
            TransactionLog.logged_at.between(lo, hi),
        )
        .group_by(Receiver.district)
        .order_by(func.sum(TransactionLog.qty).desc())
    )
    q = _drug(q, drug_code, TransactionLog.drug_code)
    return [
        StakeholderDistrictRow(district=d, qty=int(v))
        for d, v in (await db.execute(q)).all()
    ]
