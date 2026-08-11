"""Service for the wholesaler/retailer per-drug authorization workflow.

Firm self-service:
  * authorization_list / authorization_create / authorization_reupload /
    authorization_withdraw

Reviewer (inspector + admin), district-scoped:
  * reviewer_list / reviewer_approve / reviewer_reject
  * reviewer_suspend / reviewer_reinstate

Cron: sweep_expired_authorizations — flips ACTIVE → EXPIRED.

Gate: assert_drug_authorized — used by the inventory service to block a
wholesaler/retailer from receiving or dispatching a drug it isn't ACTIVE for.
Returns upstream are deliberately NOT gated.
"""
from __future__ import annotations

import logging
from datetime import UTC, date, datetime

import ulid
from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from models.enums import MfrFormulationStatusEnum, NodeTypeEnum, NotificationKindEnum
from models.firm_drug_authorization import FirmDrugAuthorization
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from schemas.firm_drug_authorizations import (
    DrugAuthorizationCreateRequest,
    DrugAuthorizationListResponse,
    DrugAuthorizationResponse,
    DrugAuthorizationReuploadRequest,
)
from services.firm_service import reviewer_node_ids
from services.notification_service import notify

logger = logging.getLogger(__name__)

# Only these firm types carry per-drug authorizations / are gated.
GATED_TYPES = {
    NodeTypeEnum.CF_AGENT,
    NodeTypeEnum.WHOLESALER,
    NodeTypeEnum.RETAILER,
    NodeTypeEnum.HOSPITAL,
    NodeTypeEnum.DE_ADDICTION_CENTER,
}


# ── Hydration ────────────────────────────────────────────────────────────────

def _hydrate(
    row: FirmDrugAuthorization,
    *,
    trade_name: str | None,
    node_type: str | None,
    generic_name: str | None,
    schedule_class,
) -> DrugAuthorizationResponse:
    return DrugAuthorizationResponse(
        authorization_id=row.authorization_id,
        node_id=row.node_id,
        trade_name=trade_name,
        node_type=node_type,
        drug_code=row.drug_code,
        generic_name=generic_name,
        schedule_class=schedule_class,
        doc_s3_key=row.doc_s3_key,
        doc_expires_at=row.doc_expires_at,
        license_group_id=row.license_group_id,
        license_no=row.license_no,
        license_authority=row.license_authority,
        status=row.status,
        reviewed_by=row.reviewed_by,
        reviewed_at=row.reviewed_at,
        review_notes=row.review_notes,
        created_at=row.created_at,
    )


async def _load_full(
    db: AsyncSession, authorization_id: str,
) -> tuple[FirmDrugAuthorization, NodeRegistry, ProductMaster] | None:
    res = (await db.execute(
        select(FirmDrugAuthorization, NodeRegistry, ProductMaster)
        .join(NodeRegistry, NodeRegistry.node_id == FirmDrugAuthorization.node_id)
        .join(ProductMaster, ProductMaster.drug_code == FirmDrugAuthorization.drug_code)
        .where(FirmDrugAuthorization.authorization_id == authorization_id)
    )).first()
    return res  # type: ignore[return-value]


# ── Firm self-service ────────────────────────────────────────────────────────

async def authorization_list(
    db: AsyncSession, firm: NodeRegistry,
) -> DrugAuthorizationListResponse:
    rows = (await db.execute(
        select(FirmDrugAuthorization, ProductMaster)
        .join(ProductMaster, ProductMaster.drug_code == FirmDrugAuthorization.drug_code)
        .where(FirmDrugAuthorization.node_id == firm.node_id)
        .order_by(FirmDrugAuthorization.created_at.desc())
    )).all()
    items = [
        _hydrate(row, trade_name=firm.trade_name, node_type=firm.node_type.value,
                 generic_name=drug.generic_name, schedule_class=drug.schedule_class)
        for row, drug in rows
    ]
    return DrugAuthorizationListResponse(items=items, total=len(items))


async def authorization_create(
    db: AsyncSession, firm: NodeRegistry, payload: DrugAuthorizationCreateRequest,
) -> DrugAuthorizationResponse:
    if firm.node_type not in GATED_TYPES:
        raise PermissionError(
            "Only C&F agents, wholesalers, retailers, hospitals, and de-addiction centres register drug authorizations."
        )
    drugs = (await db.execute(
        select(ProductMaster).where(ProductMaster.drug_code.in_(payload.drug_codes))
    )).scalars().all()
    found_codes = {drug.drug_code for drug in drugs}
    missing_codes = set(payload.drug_codes) - found_codes
    if missing_codes:
        raise LookupError(f"Unknown drug_code(s): {', '.join(sorted(missing_codes))}")
    if payload.doc_expires_at <= date.today():
        raise ValueError("Document expiry must be in the future.")
    if firm.node_type == NodeTypeEnum.CF_AGENT and (
        not (payload.license_no or "").strip()
        or not (payload.license_authority or "").strip()
    ):
        raise ValueError("C&F drug licence number and authority are required.")

    existing = (await db.execute(
        select(FirmDrugAuthorization.drug_code).where(
            FirmDrugAuthorization.node_id == firm.node_id,
            FirmDrugAuthorization.drug_code.in_(payload.drug_codes),
        )
    )).scalars().all()
    if existing:
        raise ValueError(
            "You already have an authorization for: " + ", ".join(sorted(existing)) + "."
        )

    group_id = str(ulid.new()) if firm.node_type == NodeTypeEnum.CF_AGENT else None
    rows = [
        FirmDrugAuthorization(
            authorization_id=str(ulid.new()), node_id=firm.node_id,
            drug_code=drug_code, doc_s3_key=payload.doc_s3_key,
            doc_expires_at=payload.doc_expires_at,
            license_group_id=group_id,
            license_no=(payload.license_no or "").strip() or None,
            license_authority=(payload.license_authority or "").strip() or None,
            status=MfrFormulationStatusEnum.PENDING,
        )
        for drug_code in payload.drug_codes
    ]
    db.add_all(rows)
    await db.flush()

    await _notify_reviewers(
        db, firm, title=f"New drug authorization · {firm.trade_name}",
        body=f"{len(rows)} drug(s) awaiting verification.",
    )

    bundle = await _load_full(db, rows[0].authorization_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate(row, trade_name=node.trade_name, node_type=node.node_type.value,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


async def authorization_reupload(
    db: AsyncSession, firm: NodeRegistry, authorization_id: str,
    payload: DrugAuthorizationReuploadRequest,
) -> DrugAuthorizationResponse:
    bundle = await _load_full(db, authorization_id)
    if bundle is None:
        raise LookupError(f"Authorization not found: {authorization_id}")
    row, node, drug = bundle
    if row.node_id != firm.node_id:
        raise PermissionError("Not your authorization.")
    if row.status not in {
        MfrFormulationStatusEnum.REJECTED,
        MfrFormulationStatusEnum.EXPIRED,
    }:
        raise ValueError(
            f"Only REJECTED or EXPIRED authorizations can be re-uploaded "
            f"(current status: {row.status.value})."
        )
    if payload.doc_expires_at <= date.today():
        raise ValueError("Document expiry must be in the future.")
    if firm.node_type == NodeTypeEnum.CF_AGENT:
        licence_no = payload.license_no.strip() if payload.license_no is not None else row.license_no
        authority = (payload.license_authority.strip()
                     if payload.license_authority is not None else row.license_authority)
        if not licence_no or not authority:
            raise ValueError("C&F drug licence number and authority are required.")

    rows = [row]
    if row.license_group_id:
        rows = (await db.execute(
            select(FirmDrugAuthorization).where(
                FirmDrugAuthorization.node_id == firm.node_id,
                FirmDrugAuthorization.license_group_id == row.license_group_id,
            )
        )).scalars().all()
    for linked in rows:
        linked.doc_s3_key = payload.doc_s3_key
        linked.doc_expires_at = payload.doc_expires_at
        if payload.license_no is not None:
            linked.license_no = payload.license_no.strip() or None
        if payload.license_authority is not None:
            linked.license_authority = payload.license_authority.strip() or None
        linked.status = MfrFormulationStatusEnum.PENDING
        linked.reviewed_by = None
        linked.reviewed_at = None
        linked.review_notes = None
        db.add(linked)
    await db.flush()

    await _notify_reviewers(
        db, firm, title=f"Drug authorization re-submitted · {firm.trade_name}",
        body=f"{drug.generic_name} — please re-review.",
    )

    bundle = await _load_full(db, authorization_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate(row, trade_name=node.trade_name, node_type=node.node_type.value,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


async def authorization_withdraw(
    db: AsyncSession, firm: NodeRegistry, authorization_id: str,
) -> None:
    row = await db.get(FirmDrugAuthorization, authorization_id)
    if row is None:
        raise LookupError(f"Authorization not found: {authorization_id}")
    if row.node_id != firm.node_id:
        raise PermissionError("Not your authorization.")
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError("Only PENDING authorizations can be withdrawn.")
    await db.delete(row)
    await db.flush()


async def authorization_withdraw_group(
    db: AsyncSession, firm: NodeRegistry, license_group_id: str,
) -> None:
    """Withdraw every pending authorization created by one C&F licence upload."""
    rows = (await db.execute(
        select(FirmDrugAuthorization).where(
            FirmDrugAuthorization.node_id == firm.node_id,
            FirmDrugAuthorization.license_group_id == license_group_id,
        )
    )).scalars().all()
    if not rows:
        raise LookupError(f"C&F drug licence group not found: {license_group_id}")
    if any(row.status != MfrFormulationStatusEnum.PENDING for row in rows):
        raise ValueError("Only a fully PENDING C&F drug licence can be withdrawn.")
    for row in rows:
        await db.delete(row)
    await db.flush()


# ── Reviewer (inspector + admin) ────────────────────────────────────────────

async def _reviewer_can_see(
    db: AsyncSession, reviewer: NodeRegistry, firm_district_id: str
) -> bool:
    if reviewer.node_type == NodeTypeEnum.ADMIN:
        return True
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, reviewer.node_id)
        return firm_district_id in covered
    return False


async def reviewer_list(
    db: AsyncSession, reviewer: NodeRegistry, *,
    status: MfrFormulationStatusEnum | None = None,
) -> DrugAuthorizationListResponse:
    q = (
        select(FirmDrugAuthorization, NodeRegistry, ProductMaster)
        .join(NodeRegistry, NodeRegistry.node_id == FirmDrugAuthorization.node_id)
        .join(ProductMaster, ProductMaster.drug_code == FirmDrugAuthorization.drug_code)
        .order_by(FirmDrugAuthorization.created_at.desc())
    )
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, reviewer.node_id)
        q = q.where(NodeRegistry.district_id.in_(covered or {""}))
    if status:
        q = q.where(FirmDrugAuthorization.status == status)
    rows = (await db.execute(q)).all()
    items = [
        _hydrate(row, trade_name=node.trade_name, node_type=node.node_type.value,
                 generic_name=drug.generic_name, schedule_class=drug.schedule_class)
        for row, node, drug in rows
    ]
    return DrugAuthorizationListResponse(items=items, total=len(items))


async def _transition(
    db: AsyncSession, reviewer: NodeRegistry, authorization_id: str,
    *, require_status: MfrFormulationStatusEnum, new_status: MfrFormulationStatusEnum,
    notes: str | None, check_expiry: bool,
    notif_kind: NotificationKindEnum | None, notif_title: str, notif_body: str,
) -> DrugAuthorizationResponse:
    bundle = await _load_full(db, authorization_id)
    if bundle is None:
        raise LookupError(f"Authorization not found: {authorization_id}")
    row, node, drug = bundle
    if not await _reviewer_can_see(db, reviewer, node.district_id):
        raise PermissionError("Out of district scope.")
    if row.status != require_status:
        raise ValueError(
            f"Only {require_status.value} authorizations allow this action "
            f"(current: {row.status.value})."
        )
    if check_expiry and row.doc_expires_at <= date.today():
        raise ValueError("Document is expired; require a re-upload first.")

    row.status = new_status
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    if notif_kind is not None:
        await notify(db, node_id=row.node_id, kind=notif_kind,
                     title=notif_title, body=notif_body,
                     link="/dashboard/drug-authorizations")

    bundle = await _load_full(db, authorization_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate(row, trade_name=node.trade_name, node_type=node.node_type.value,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


async def reviewer_approve(db, reviewer, authorization_id, notes):
    bundle = await _load_full(db, authorization_id)
    gen = bundle[2].generic_name if bundle else ""
    return await _transition(
        db, reviewer, authorization_id,
        require_status=MfrFormulationStatusEnum.PENDING,
        new_status=MfrFormulationStatusEnum.ACTIVE, notes=notes, check_expiry=True,
        notif_kind=NotificationKindEnum.FIRM_APPROVED,
        notif_title="Drug authorization approved",
        notif_body=f"{gen} is now ACTIVE — you can trade this drug.",
    )


async def reviewer_reject(db, reviewer, authorization_id, notes):
    bundle = await _load_full(db, authorization_id)
    gen = bundle[2].generic_name if bundle else ""
    return await _transition(
        db, reviewer, authorization_id,
        require_status=MfrFormulationStatusEnum.PENDING,
        new_status=MfrFormulationStatusEnum.REJECTED, notes=notes, check_expiry=False,
        notif_kind=NotificationKindEnum.FIRM_REJECTED,
        notif_title="Drug authorization rejected",
        notif_body=(f"{gen} was rejected."
                    + (f" Notes: {notes}" if notes else "")
                    + " You may re-upload to resubmit."),
    )


async def reviewer_suspend(db, reviewer, authorization_id, notes):
    return await _transition(
        db, reviewer, authorization_id,
        require_status=MfrFormulationStatusEnum.ACTIVE,
        new_status=MfrFormulationStatusEnum.SUSPENDED, notes=notes, check_expiry=False,
        notif_kind=NotificationKindEnum.FIRM_REJECTED,
        notif_title="Drug authorization suspended",
        notif_body="An authorization was suspended; trading this drug is blocked.",
    )


async def reviewer_reinstate(db, reviewer, authorization_id, notes):
    return await _transition(
        db, reviewer, authorization_id,
        require_status=MfrFormulationStatusEnum.SUSPENDED,
        new_status=MfrFormulationStatusEnum.ACTIVE, notes=notes, check_expiry=True,
        notif_kind=NotificationKindEnum.FIRM_APPROVED,
        notif_title="Drug authorization reinstated",
        notif_body="An authorization was reinstated; you can trade this drug again.",
    )


async def reviewer_group_action(
    db: AsyncSession,
    reviewer: NodeRegistry,
    license_group_id: str,
    action: str,
    notes: str | None,
) -> DrugAuthorizationListResponse:
    """Apply one review decision to every drug covered by a C&F licence."""
    rows = (await db.execute(
        select(FirmDrugAuthorization, NodeRegistry, ProductMaster)
        .join(NodeRegistry, NodeRegistry.node_id == FirmDrugAuthorization.node_id)
        .join(ProductMaster, ProductMaster.drug_code == FirmDrugAuthorization.drug_code)
        .where(FirmDrugAuthorization.license_group_id == license_group_id)
        .order_by(FirmDrugAuthorization.created_at, FirmDrugAuthorization.drug_code)
    )).all()
    if not rows:
        raise LookupError(f"C&F drug licence group not found: {license_group_id}")

    first_row, firm, _ = rows[0]
    if firm.node_type != NodeTypeEnum.CF_AGENT:
        raise ValueError("Only C&F drug licence groups can be reviewed together.")
    if not await _reviewer_can_see(db, reviewer, firm.district_id):
        raise PermissionError("Out of district scope.")

    handlers = {
        "approve": (reviewer_approve, MfrFormulationStatusEnum.PENDING),
        "reject": (reviewer_reject, MfrFormulationStatusEnum.PENDING),
        "suspend": (reviewer_suspend, MfrFormulationStatusEnum.ACTIVE),
        "reinstate": (reviewer_reinstate, MfrFormulationStatusEnum.SUSPENDED),
    }
    if action not in handlers:
        raise ValueError(f"Unsupported review action: {action}")
    handler, required_status = handlers[action]
    invalid = [row.drug_code for row, _, _ in rows if row.status != required_status]
    if invalid:
        raise ValueError(
            f"All drugs in this licence must be {required_status.value} before {action}."
        )
    if action in {"approve", "reinstate"}:
        expired = [row.drug_code for row, _, _ in rows if row.doc_expires_at <= date.today()]
        if expired:
            raise ValueError("Document is expired; require a re-upload first.")

    results = [await handler(db, reviewer, row.authorization_id, notes) for row, _, _ in rows]
    return DrugAuthorizationListResponse(items=results, total=len(results))


# ── Cron ─────────────────────────────────────────────────────────────────────

async def sweep_expired_authorizations(db: AsyncSession) -> int:
    """Flip ACTIVE → EXPIRED for any authorization whose document expired."""
    today = date.today()
    rows = (await db.execute(
        select(FirmDrugAuthorization).where(and_(
            FirmDrugAuthorization.status == MfrFormulationStatusEnum.ACTIVE,
            FirmDrugAuthorization.doc_expires_at < today,
        ))
    )).scalars().all()
    for row in rows:
        row.status = MfrFormulationStatusEnum.EXPIRED
        db.add(row)
        await notify(
            db, node_id=row.node_id, kind=NotificationKindEnum.FIRM_REJECTED,
            title="Drug authorization expired",
            body=("Your authorization document expired. Receiving and dispatching "
                  "stock of this drug are blocked until you re-upload and it is "
                  "re-approved."),
            link="/dashboard/drug-authorizations",
        )
    if rows:
        await db.flush()
        logger.info("sweep_expired_authorizations: transitioned %d rows", len(rows))
    return len(rows)


# ── Gate helper (used by inventory service) ──────────────────────────────────

async def assert_drug_authorized(
    db: AsyncSession, node: NodeRegistry, drug_code: str,
) -> None:
    """Raise ValueError unless `node` may trade `drug_code`.

    No-op for node types that don't carry authorizations (manufacturer).
    """
    if node.node_type not in GATED_TYPES:
        return
    row = (await db.execute(
        select(FirmDrugAuthorization).where(
            FirmDrugAuthorization.node_id == node.node_id,
            FirmDrugAuthorization.drug_code == drug_code,
        )
    )).scalar_one_or_none()
    if row is None:
        raise ValueError(
            f"{node.trade_name or node.node_type.value} has no authorization for "
            f"this drug. Submit a drug authorization and get it verified first."
        )
    if row.status != MfrFormulationStatusEnum.ACTIVE:
        raise ValueError(
            f"Drug authorization is {row.status.value}. Trading this drug is "
            "blocked until it is ACTIVE (re-upload the document if expired/rejected)."
        )
    if row.doc_expires_at < date.today():
        raise ValueError(
            f"Drug authorization document expired on {row.doc_expires_at:%d %b %Y}. "
            "Re-upload and obtain approval before trading this drug."
        )


# ── Internal ─────────────────────────────────────────────────────────────────

async def _notify_reviewers(
    db: AsyncSession, firm: NodeRegistry, *, title: str, body: str,
) -> None:
    reviewers = await reviewer_node_ids(db, state=firm.state, district_id=firm.district_id)
    for reviewer_id in reviewers:
        await notify(db, node_id=reviewer_id,
                     kind=NotificationKindEnum.FIRM_REGISTERED,
                     title=title, body=body,
                     link="/admin/drug-authorizations?status=PENDING")
