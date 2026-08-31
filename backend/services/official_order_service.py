"""Official-order submission, review, expiry, and transaction gate."""
from __future__ import annotations

from datetime import UTC, date, datetime

import ulid
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from models.enums import MfrFormulationStatusEnum, NodeTypeEnum, NotificationKindEnum
from models.node_registry import NodeRegistry
from models.official_order import OfficialOrder, OfficialOrderDrug
from models.product_master import ProductMaster
from schemas.official_orders import (
    OfficialOrderCreateRequest, OfficialOrderDrugResponse, OfficialOrderListResponse,
    OfficialOrderResponse,
)
from services.firm_service import reviewer_node_ids
from services.notification_service import notify

GATED_TYPES = {
    NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER, NodeTypeEnum.RETAILER,
    NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER,
}


def _response(order: OfficialOrder, firm: NodeRegistry | None = None) -> OfficialOrderResponse:
    return OfficialOrderResponse(
        order_id=order.order_id, node_id=order.node_id,
        trade_name=firm.trade_name if firm else None,
        order_no=order.order_no, issuing_authority=order.issuing_authority,
        expires_at=order.expires_at, doc_s3_key=order.doc_s3_key, status=order.status,
        drugs=[OfficialOrderDrugResponse(
            drug_code=item.drug_code,
            generic_name=item.drug.generic_name if item.drug else None,
            schedule_class=item.drug.schedule_class if item.drug else None,
        ) for item in order.drugs],
        reviewed_by=order.reviewed_by, reviewed_at=order.reviewed_at,
        review_notes=order.review_notes, created_at=order.created_at,
    )


async def _get(db: AsyncSession, order_id: str) -> OfficialOrder | None:
    return (await db.execute(
        select(OfficialOrder).options(
            selectinload(OfficialOrder.drugs).selectinload(OfficialOrderDrug.drug),
        ).where(OfficialOrder.order_id == order_id)
    )).scalar_one_or_none()


async def create(db: AsyncSession, firm: NodeRegistry, payload: OfficialOrderCreateRequest) -> OfficialOrderResponse:
    if firm.node_type not in GATED_TYPES:
        raise PermissionError("Only firms that carry drug authorizations can submit official orders.")
    if payload.expires_at <= date.today():
        raise ValueError("Official order expiry must be in the future.")
    known = set((await db.execute(
        select(ProductMaster.drug_code).where(ProductMaster.drug_code.in_(payload.drug_codes))
    )).scalars())
    missing = set(payload.drug_codes) - known
    if missing:
        raise LookupError(f"Unknown drug_code(s): {', '.join(sorted(missing))}")
    order = OfficialOrder(
        order_id=str(ulid.new()), node_id=firm.node_id,
        order_no=payload.order_no.strip(), issuing_authority=payload.issuing_authority.strip(),
        expires_at=payload.expires_at, doc_s3_key=payload.doc_s3_key,
        status=MfrFormulationStatusEnum.PENDING,
        drugs=[OfficialOrderDrug(order_drug_id=str(ulid.new()), drug_code=code) for code in payload.drug_codes],
    )
    db.add(order)
    await db.flush()
    reviewers = await reviewer_node_ids(db, state=firm.state, district_id=firm.district_id)
    for reviewer_id in reviewers:
        await notify(db, node_id=reviewer_id, kind=NotificationKindEnum.FIRM_REGISTERED,
                     title=f"Official order submitted · {firm.trade_name}",
                     body=f"Order {order.order_no} is awaiting review.",
                     link="/admin/official-orders")
    loaded = await _get(db, order.order_id)
    assert loaded is not None
    return _response(loaded, firm)


async def list_for_firm(db: AsyncSession, firm: NodeRegistry) -> OfficialOrderListResponse:
    rows = (await db.execute(
        select(OfficialOrder).options(
            selectinload(OfficialOrder.drugs).selectinload(OfficialOrderDrug.drug),
        ).where(OfficialOrder.node_id == firm.node_id).order_by(OfficialOrder.created_at.desc())
    )).scalars().all()
    return OfficialOrderListResponse(items=[_response(row, firm) for row in rows], total=len(rows))


async def _can_review(db: AsyncSession, reviewer: NodeRegistry, firm: NodeRegistry) -> bool:
    if reviewer.node_type == NodeTypeEnum.ADMIN:
        return True
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        return firm.district_id in await get_inspector_district_ids(db, reviewer.node_id)
    return False


async def reviewer_list(db: AsyncSession, reviewer: NodeRegistry, status: MfrFormulationStatusEnum | None = None) -> OfficialOrderListResponse:
    q = select(OfficialOrder, NodeRegistry).join(NodeRegistry, NodeRegistry.node_id == OfficialOrder.node_id).options(
        selectinload(OfficialOrder.drugs).selectinload(OfficialOrderDrug.drug),
    ).order_by(OfficialOrder.created_at.desc())
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        q = q.where(NodeRegistry.district_id.in_(await get_inspector_district_ids(db, reviewer.node_id) or {""}))
    if status:
        q = q.where(OfficialOrder.status == status)
    rows = (await db.execute(q)).all()
    return OfficialOrderListResponse(items=[_response(order, firm) for order, firm in rows], total=len(rows))


async def reviewer_action(db: AsyncSession, reviewer: NodeRegistry, order_id: str, action: str, notes: str | None) -> OfficialOrderResponse:
    order = await _get(db, order_id)
    if not order:
        raise LookupError("Official order not found.")
    firm = await db.get(NodeRegistry, order.node_id)
    assert firm is not None
    if not await _can_review(db, reviewer, firm):
        raise PermissionError("Out of district scope.")
    transitions = {
        "approve": (MfrFormulationStatusEnum.PENDING, MfrFormulationStatusEnum.ACTIVE),
        "reject": (MfrFormulationStatusEnum.PENDING, MfrFormulationStatusEnum.REJECTED),
        "suspend": (MfrFormulationStatusEnum.ACTIVE, MfrFormulationStatusEnum.SUSPENDED),
        "reinstate": (MfrFormulationStatusEnum.SUSPENDED, MfrFormulationStatusEnum.ACTIVE),
    }
    if action not in transitions:
        raise ValueError("Unsupported review action.")
    expected, new_status = transitions[action]
    if order.status != expected:
        raise ValueError(f"Only {expected.value} orders can be {action}d.")
    if action in {"approve", "reinstate"} and order.expires_at <= date.today():
        raise ValueError("Official order has expired.")
    order.status = new_status
    order.reviewed_by, order.reviewed_at, order.review_notes = reviewer.node_id, datetime.now(UTC), notes
    await db.flush()
    await notify(db, node_id=firm.node_id,
                 kind=NotificationKindEnum.FIRM_APPROVED if new_status == MfrFormulationStatusEnum.ACTIVE else NotificationKindEnum.FIRM_REJECTED,
                 title=f"Official order {new_status.value.lower()}",
                 body=f"Order {order.order_no} is now {new_status.value}.", link="/dashboard/official-orders")
    return _response(order, firm)


async def has_active_order_for_drug(db: AsyncSession, node_id: str, drug_code: str) -> bool:
    order_id = (await db.execute(
        select(OfficialOrderDrug.order_id).join(OfficialOrder).where(
            OfficialOrder.node_id == node_id, OfficialOrderDrug.drug_code == drug_code,
            OfficialOrder.status == MfrFormulationStatusEnum.ACTIVE,
            OfficialOrder.expires_at >= date.today(),
        )
    )).scalar_one_or_none()
    return order_id is not None


async def sweep_expired_official_orders(db: AsyncSession) -> int:
    rows = (await db.execute(select(OfficialOrder).where(
        OfficialOrder.status == MfrFormulationStatusEnum.ACTIVE,
        OfficialOrder.expires_at < date.today(),
    ))).scalars().all()
    for order in rows:
        order.status = MfrFormulationStatusEnum.EXPIRED
        await notify(db, node_id=order.node_id, kind=NotificationKindEnum.FIRM_REJECTED,
                     title="Official order expired", body=f"Order {order.order_no} can no longer authorize drug transactions.",
                     link="/dashboard/official-orders")
    return len(rows)
