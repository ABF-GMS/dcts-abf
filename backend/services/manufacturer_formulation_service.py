"""Service for the molecule-approval + SKU workflow (Phase 3.1).

MFR self-service:
  * approval_list / approval_create / approval_reupload / approval_withdraw
  * sku_add / sku_remove
  * active_sku_options          (powers the batch form dropdown)

Reviewer (inspector + admin), district-scoped:
  * reviewer_list / reviewer_approve / reviewer_reject
  * reviewer_suspend / reviewer_reinstate

Cron: sweep_expired_approvals â€” flips ACTIVE â†’ EXPIRED. When a parent
approval is not ACTIVE, the SKUs under it are unusable for both batch
creation and outward dispatch (enforced by the inventory service).
"""
from __future__ import annotations

import logging
from datetime import UTC, date, datetime
from decimal import Decimal

import ulid
from sqlalchemy import and_, case, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models.enums import (
    MfrFormulationStatusEnum,
    NodeTypeEnum,
    NotificationKindEnum,
)
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from schemas.manufacturer_formulations import (
    ActiveSkuOption,
    ActiveSkusResponse,
    MoleculeApprovalCreateRequest,
    MoleculeApprovalListResponse,
    MoleculeApprovalResponse,
    MoleculeApprovalReuploadRequest,
    SkuCreateRequest,
    SkuItem,
)
from services.firm_service import reviewer_node_ids
from services.notification_service import notify

logger = logging.getLogger(__name__)


def format_label(
    generic_name: str,
    dosage_form: str,
    strength_value: Decimal,
    strength_unit: str,
) -> str:
    s = format(strength_value.normalize(), "f")
    return f"{generic_name} {s} {strength_unit} {dosage_form}"


# â”€â”€ Hydration helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def _hydrate_approval(
    row: ManufacturerMoleculeApproval,
    *,
    trade_name: str | None,
    generic_name: str | None,
    schedule_class,
) -> MoleculeApprovalResponse:
    base = MoleculeApprovalResponse(
        approval_id=row.approval_id,
        mfr_node_id=row.mfr_node_id,
        trade_name=trade_name,
        drug_code=row.drug_code,
        generic_name=generic_name,
        schedule_class=schedule_class,
        xln_id=row.xln_id,
        doc_s3_key=row.doc_s3_key,
        doc_expires_at=row.doc_expires_at,
        status=row.status,
        doc_expired=row.doc_expires_at < date.today(),
        reviewed_by=row.reviewed_by,
        reviewed_at=row.reviewed_at,
        review_notes=row.review_notes,
        skus=[SkuItem.model_validate(s) for s in (row.skus or [])],
        created_at=row.created_at,
    )
    return base


async def _load_approval_full(
    db: AsyncSession, approval_id: str,
) -> tuple[ManufacturerMoleculeApproval, NodeRegistry, ProductMaster] | None:
    res = (await db.execute(
        select(ManufacturerMoleculeApproval, NodeRegistry, ProductMaster)
        .options(selectinload(ManufacturerMoleculeApproval.skus))
        .join(NodeRegistry, NodeRegistry.node_id == ManufacturerMoleculeApproval.mfr_node_id)
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerMoleculeApproval.drug_code)
        .where(ManufacturerMoleculeApproval.approval_id == approval_id)
    )).first()
    return res  # type: ignore[return-value]


# â”€â”€ MFR (firm-side) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def approval_list(
    db: AsyncSession, mfr: NodeRegistry,
) -> MoleculeApprovalListResponse:
    rows = (await db.execute(
        select(ManufacturerMoleculeApproval, ProductMaster)
        .options(selectinload(ManufacturerMoleculeApproval.skus))
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerMoleculeApproval.drug_code)
        .where(ManufacturerMoleculeApproval.mfr_node_id == mfr.node_id)
        .order_by(ManufacturerMoleculeApproval.created_at.desc())
    )).all()
    items = [
        _hydrate_approval(row, trade_name=mfr.trade_name,
                          generic_name=drug.generic_name,
                          schedule_class=drug.schedule_class)
        for row, drug in rows
    ]
    return MoleculeApprovalListResponse(items=items, total=len(items))


async def approval_create(
    db: AsyncSession,
    mfr: NodeRegistry,
    payload: MoleculeApprovalCreateRequest,
) -> MoleculeApprovalResponse:
    if mfr.node_type != NodeTypeEnum.MANUFACTURER:
        raise PermissionError("Only manufacturers can register molecule approvals.")

    drug = await db.get(ProductMaster, payload.drug_code)
    if drug is None:
        raise LookupError(f"Unknown drug_code: {payload.drug_code}")

    if payload.doc_expires_at <= date.today():
        raise ValueError("Document expiry must be in the future.")

    row = ManufacturerMoleculeApproval(
        approval_id=str(ulid.new()),
        mfr_node_id=mfr.node_id,
        drug_code=payload.drug_code,
        doc_s3_key=payload.doc_s3_key,
        doc_expires_at=payload.doc_expires_at,
        status=MfrFormulationStatusEnum.PENDING,
    )
    db.add(row)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ValueError(
            "You already have an approval for this molecule. "
            "Use re-upload to refresh the document or add SKUs under it."
        ) from exc

    await _notify_approval_reviewers(db, mfr, drug)

    # Eager-load the (empty) skus collection for the response
    bundle = await _load_approval_full(db, row.approval_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate_approval(row, trade_name=node.trade_name,
                             generic_name=drug.generic_name,
                             schedule_class=drug.schedule_class)


async def _review_routing_node(db: AsyncSession, mfr: NodeRegistry) -> NodeRegistry:
    """Whose geography decides who reviews this approval.

    For a normal firm that is the firm itself. For an out-of-state
    manufacturer recorded by a C&F agent, it is that C&F agent: the goods land
    in its ledger and its district inspector is the right reviewer. Falls back
    to the manufacturer if the recording firm has gone.
    """
    if getattr(mfr, "is_external_manufacturer", False) and mfr.created_by_node_id:
        recorder = await db.get(NodeRegistry, mfr.created_by_node_id)
        if recorder is not None:
            return recorder
    return mfr


async def _notify_approval_reviewers(
    db: AsyncSession, mfr: NodeRegistry, drug: ProductMaster,
) -> None:
    routing = await _review_routing_node(db, mfr)
    reviewers = await reviewer_node_ids(
        db, state=routing.state, district_id=routing.district_id,
    )
    for reviewer_id in reviewers:
        await notify(
            db, node_id=reviewer_id,
            kind=NotificationKindEnum.FIRM_REGISTERED,  # reuse existing kind
            title=f"New molecule approval submitted · {mfr.trade_name}",
            body=f"{drug.generic_name} — awaiting review.",
            link="/admin/molecule-approvals?status=PENDING",
        )


async def approval_reupload(
    db: AsyncSession,
    mfr: NodeRegistry,
    approval_id: str,
    payload: MoleculeApprovalReuploadRequest,
) -> MoleculeApprovalResponse:
    bundle = await _load_approval_full(db, approval_id)
    if bundle is None:
        raise LookupError(f"Approval not found: {approval_id}")
    row, node, drug = bundle
    if row.mfr_node_id != mfr.node_id:
        raise PermissionError("Not your approval.")
    # The document's own date counts, not just the status. `sweep_expired_
    # approvals` flips ACTIVE -> EXPIRED on a schedule, and before this check
    # existed a lapsed approval that the sweep had not yet reached was a dead
    # end: dispatch was blocked because the document had expired, while
    # re-upload was refused because the status still read ACTIVE.
    renewable = (
        row.status in {
            MfrFormulationStatusEnum.REJECTED,
            MfrFormulationStatusEnum.EXPIRED,
        }
        or row.doc_expires_at < date.today()
    )
    if not renewable:
        raise ValueError(
            f"Only rejected approvals, or ones whose document has expired, "
            f"can be re-uploaded (current status: {row.status.value}, "
            f"document valid until {row.doc_expires_at:%d %b %Y})."
        )
    if payload.doc_expires_at <= date.today():
        raise ValueError("Document expiry must be in the future.")

    row.doc_s3_key = payload.doc_s3_key
    row.doc_expires_at = payload.doc_expires_at
    row.status = MfrFormulationStatusEnum.PENDING
    row.reviewed_by = None
    row.reviewed_at = None
    row.review_notes = None
    db.add(row)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ValueError(
            "Could not re-upload this approval. Please try again."
        ) from exc

    reviewers = await reviewer_node_ids(
        db, state=mfr.state, district_id=mfr.district_id,
    )
    for reviewer_id in reviewers:
        await notify(
            db, node_id=reviewer_id,
            kind=NotificationKindEnum.FIRM_REGISTERED,
            title=f"Molecule approval re-submitted Â· {mfr.trade_name}",
            body=f"{drug.generic_name} â€” please re-review.",
            link="/admin/molecule-approvals?status=PENDING",
        )

    bundle = await _load_approval_full(db, approval_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate_approval(row, trade_name=node.trade_name,
                             generic_name=drug.generic_name,
                             schedule_class=drug.schedule_class)


async def approval_withdraw(
    db: AsyncSession, mfr: NodeRegistry, approval_id: str,
) -> None:
    row = await db.get(ManufacturerMoleculeApproval, approval_id)
    if row is None:
        raise LookupError(f"Approval not found: {approval_id}")
    if row.mfr_node_id != mfr.node_id:
        raise PermissionError("Not your approval.")
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError("Only PENDING approvals can be withdrawn.")
    await db.delete(row)
    await db.flush()


# â”€â”€ SKU management (MFR self-service) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def sku_add(
    db: AsyncSession,
    mfr: NodeRegistry,
    approval_id: str,
    payload: SkuCreateRequest,
) -> SkuItem:
    row = await db.get(ManufacturerMoleculeApproval, approval_id)
    if row is None:
        raise LookupError(f"Approval not found: {approval_id}")
    if row.mfr_node_id != mfr.node_id:
        raise PermissionError("Not your approval.")
    if row.status != MfrFormulationStatusEnum.ACTIVE:
        raise ValueError(
            f"You can only add SKUs to ACTIVE approvals "
            f"(this one is {row.status.value})."
        )

    sku = ManufacturerSku(
        sku_id=str(ulid.new()),
        approval_id=approval_id,
        dosage_form=payload.dosage_form,
        strength_value=payload.strength_value,
        strength_unit=payload.strength_unit,
    )
    db.add(sku)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ValueError(
            "That dosage + strength combination already exists under this approval."
        ) from exc
    await db.refresh(sku)
    return SkuItem.model_validate(sku)


async def sku_remove(
    db: AsyncSession,
    mfr: NodeRegistry,
    approval_id: str,
    sku_id: str,
) -> None:
    sku = await db.get(ManufacturerSku, sku_id)
    if sku is None or sku.approval_id != approval_id:
        raise LookupError(f"SKU not found: {sku_id}")
    approval = await db.get(ManufacturerMoleculeApproval, approval_id)
    if approval is None or approval.mfr_node_id != mfr.node_id:
        raise PermissionError("Not your SKU.")

    # Refuse if any batches reference this SKU â€” protect history.
    from models.batch_registry import BatchRegistry
    from sqlalchemy import func
    n = (await db.execute(
        select(func.count()).select_from(BatchRegistry)
        .where(BatchRegistry.mfr_sku_id == sku_id)
    )).scalar_one()
    if n > 0:
        raise ValueError(
            f"Cannot remove this SKU â€” {n} batch(es) reference it. "
            "Destroy or write off the batches first."
        )

    await db.delete(sku)
    await db.flush()


# â”€â”€ Active SKU dropdown (batch form) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def active_sku_options_for_mfr(
    db: AsyncSession, mfr: NodeRegistry,
) -> ActiveSkusResponse:
    """Return every SKU whose parent approval is ACTIVE for the given MFR."""
    rows = (await db.execute(
        select(ManufacturerSku, ManufacturerMoleculeApproval, ProductMaster)
        .join(ManufacturerMoleculeApproval,
              ManufacturerMoleculeApproval.approval_id == ManufacturerSku.approval_id)
        .join(ProductMaster,
              ProductMaster.drug_code == ManufacturerMoleculeApproval.drug_code)
        .where(
            ManufacturerMoleculeApproval.mfr_node_id == mfr.node_id,
            ManufacturerMoleculeApproval.status == MfrFormulationStatusEnum.ACTIVE,
        )
        .order_by(ProductMaster.generic_name.asc())
    )).all()
    items = [
        ActiveSkuOption(
            sku_id=sku.sku_id,
            approval_id=approval.approval_id,
            drug_code=approval.drug_code,
            generic_name=drug.generic_name,
            dosage_form=sku.dosage_form,
            strength_value=sku.strength_value,
            strength_unit=sku.strength_unit,
            schedule_class=drug.schedule_class,
            label=format_label(drug.generic_name, sku.dosage_form,
                               sku.strength_value, sku.strength_unit),
        )
        for sku, approval, drug in rows
    ]
    return ActiveSkusResponse(items=items, total=len(items))


# â”€â”€ Reviewer (inspector + admin) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def reviewer_district_for(db: AsyncSession, mfr_node_id: str) -> str | None:
    """District that decides inspector scope for this manufacturer's approvals."""
    node = await db.get(NodeRegistry, mfr_node_id)
    if node is None:
        return None
    return (await _review_routing_node(db, node)).district_id


async def _reviewer_can_see(
    db: AsyncSession, reviewer: NodeRegistry, mfr_district_id: str,
    mfr_node_id: str | None = None,
) -> bool:
    if reviewer.node_type == NodeTypeEnum.ADMIN:
        return True
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, reviewer.node_id)
        district_id = mfr_district_id
        if mfr_node_id is not None:
            routed = await reviewer_district_for(db, mfr_node_id)
            if routed is not None:
                district_id = routed
        return district_id in covered
    return False


async def reviewer_list(
    db: AsyncSession,
    reviewer: NodeRegistry,
    *,
    status: MfrFormulationStatusEnum | None = None,
) -> MoleculeApprovalListResponse:
    q = (
        select(ManufacturerMoleculeApproval, NodeRegistry, ProductMaster)
        .options(selectinload(ManufacturerMoleculeApproval.skus))
        .join(NodeRegistry, NodeRegistry.node_id == ManufacturerMoleculeApproval.mfr_node_id)
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerMoleculeApproval.drug_code)
        .order_by(ManufacturerMoleculeApproval.created_at.desc())
    )
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from sqlalchemy.orm import aliased

        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, reviewer.node_id)
        Recorder = aliased(NodeRegistry)
        q = q.outerjoin(
            Recorder, Recorder.node_id == NodeRegistry.created_by_node_id,
        ).where(
            case(
                (
                    NodeRegistry.is_external_manufacturer.is_(True),
                    Recorder.district_id,
                ),
                else_=NodeRegistry.district_id,
            ).in_(covered or {""})
        )
    if status:
        q = q.where(ManufacturerMoleculeApproval.status == status)
    rows = (await db.execute(q)).all()
    items = [
        _hydrate_approval(row, trade_name=node.trade_name,
                          generic_name=drug.generic_name,
                          schedule_class=drug.schedule_class)
        for row, node, drug in rows
    ]
    return MoleculeApprovalListResponse(items=items, total=len(items))


async def reviewer_approve(
    db: AsyncSession, reviewer: NodeRegistry, approval_id: str, notes: str | None,
) -> MoleculeApprovalResponse:
    bundle = await _load_approval_full(db, approval_id)
    if bundle is None:
        raise LookupError(f"Approval not found: {approval_id}")
    row, node, drug = bundle
    if not await _reviewer_can_see(db, reviewer, node.district_id, node.node_id):
        raise PermissionError(
            f"Approval belongs to a firm outside your district ({reviewer.district})."
        )
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError(
            f"Only PENDING approvals can be approved (current: {row.status.value})."
        )
    if row.doc_expires_at <= date.today():
        raise ValueError("Document is already expired; ask the MFR to re-upload first.")

    row.status = MfrFormulationStatusEnum.ACTIVE
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    await notify(
        db, node_id=row.mfr_node_id,
        kind=NotificationKindEnum.FIRM_APPROVED,
        title="Molecule approval approved",
        body=(
            f"{drug.generic_name} is now ACTIVE. "
            "You can add SKUs and register batches under it."
        ),
        link="/dashboard/molecule-approvals",
    )

    bundle = await _load_approval_full(db, approval_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate_approval(row, trade_name=node.trade_name,
                             generic_name=drug.generic_name,
                             schedule_class=drug.schedule_class)


async def reviewer_reject(
    db: AsyncSession, reviewer: NodeRegistry, approval_id: str, notes: str | None,
) -> MoleculeApprovalResponse:
    bundle = await _load_approval_full(db, approval_id)
    if bundle is None:
        raise LookupError(f"Approval not found: {approval_id}")
    row, node, drug = bundle
    if not await _reviewer_can_see(db, reviewer, node.district_id, node.node_id):
        raise PermissionError("Out of district scope.")
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError(
            f"Only PENDING approvals can be rejected (current: {row.status.value})."
        )

    row.status = MfrFormulationStatusEnum.REJECTED
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    await notify(
        db, node_id=row.mfr_node_id,
        kind=NotificationKindEnum.FIRM_REJECTED,
        title="Molecule approval rejected",
        body=(
            f"{drug.generic_name} was rejected."
            + (f" Notes: {notes}" if notes else "")
            + " You may re-upload to resubmit."
        ),
        link="/dashboard/molecule-approvals",
    )

    bundle = await _load_approval_full(db, approval_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate_approval(row, trade_name=node.trade_name,
                             generic_name=drug.generic_name,
                             schedule_class=drug.schedule_class)


async def reviewer_suspend(
    db: AsyncSession, reviewer: NodeRegistry, approval_id: str, notes: str | None,
) -> MoleculeApprovalResponse:
    bundle = await _load_approval_full(db, approval_id)
    if bundle is None:
        raise LookupError(f"Approval not found: {approval_id}")
    row, node, drug = bundle
    if not await _reviewer_can_see(db, reviewer, node.district_id, node.node_id):
        raise PermissionError("Out of district scope.")
    if row.status != MfrFormulationStatusEnum.ACTIVE:
        raise ValueError("Only ACTIVE approvals can be suspended.")

    row.status = MfrFormulationStatusEnum.SUSPENDED
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    bundle = await _load_approval_full(db, approval_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate_approval(row, trade_name=node.trade_name,
                             generic_name=drug.generic_name,
                             schedule_class=drug.schedule_class)


async def reviewer_reinstate(
    db: AsyncSession, reviewer: NodeRegistry, approval_id: str, notes: str | None,
) -> MoleculeApprovalResponse:
    bundle = await _load_approval_full(db, approval_id)
    if bundle is None:
        raise LookupError(f"Approval not found: {approval_id}")
    row, node, drug = bundle
    if not await _reviewer_can_see(db, reviewer, node.district_id, node.node_id):
        raise PermissionError("Out of district scope.")
    if row.status != MfrFormulationStatusEnum.SUSPENDED:
        raise ValueError("Only SUSPENDED approvals can be reinstated.")
    if row.doc_expires_at <= date.today():
        raise ValueError("Document has expired; require a re-upload first.")

    row.status = MfrFormulationStatusEnum.ACTIVE
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    bundle = await _load_approval_full(db, approval_id)
    assert bundle is not None
    row, node, drug = bundle
    return _hydrate_approval(row, trade_name=node.trade_name,
                             generic_name=drug.generic_name,
                             schedule_class=drug.schedule_class)


# â”€â”€ Nightly cron â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def sweep_expired_approvals(db: AsyncSession) -> int:
    """Flip ACTIVE â†’ EXPIRED for any molecule approval whose doc expired.

    Returns the number transitioned. While in EXPIRED, the parent's SKUs are
    blocked from both batch creation and outward dispatch (enforced in the
    inventory service).
    """
    today = date.today()
    rows = (await db.execute(
        select(ManufacturerMoleculeApproval).where(
            and_(
                ManufacturerMoleculeApproval.status == MfrFormulationStatusEnum.ACTIVE,
                ManufacturerMoleculeApproval.doc_expires_at < today,
            )
        )
    )).scalars().all()
    if not rows:
        return 0
    for row in rows:
        row.status = MfrFormulationStatusEnum.EXPIRED
        db.add(row)
        await notify(
            db, node_id=row.mfr_node_id,
            kind=NotificationKindEnum.FIRM_REJECTED,
            title="Molecule approval expired",
            body=(
                "Your approval document expired. Batch creation and outward "
                "dispatch of stock under this approval are blocked until you "
                "re-upload a fresh document and an inspector re-approves."
            ),
            link="/dashboard/molecule-approvals",
        )
    await db.flush()
    logger.info("sweep_expired_approvals: transitioned %d rows", len(rows))
    return len(rows)


# â”€â”€ Dispatch gate helper â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async def assert_sku_dispatchable(
    db: AsyncSession, mfr_sku_id: str,
) -> ManufacturerMoleculeApproval:
    """Used by both batch creation and outward dispatch.

    Raises ValueError if the SKU's parent approval is not ACTIVE.
    Returns the approval row on success.
    """
    sku = await db.get(ManufacturerSku, mfr_sku_id)
    if sku is None:
        raise LookupError(f"Unknown SKU: {mfr_sku_id}")
    approval = await db.get(ManufacturerMoleculeApproval, sku.approval_id)
    if approval is None:
        raise LookupError("Parent approval missing â€” data inconsistency.")
    if approval.status != MfrFormulationStatusEnum.ACTIVE:
        raise ValueError(
            f"Molecule approval is {approval.status.value}. "
            "While the approval is not ACTIVE the MFR cannot create new "
            "batches or dispatch existing stock under this molecule."
        )
    if approval.doc_expires_at < date.today():
        raise ValueError(
            f"Molecule approval document expired on {approval.doc_expires_at:%d %b %Y}. "
            "Re-upload and obtain approval before creating or dispatching this drug."
        )
    return approval
