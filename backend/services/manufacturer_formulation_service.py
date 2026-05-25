"""Service for per-MFR formulation registration and approval.

Public surface:
  * mfr_create / mfr_reupload / mfr_withdraw / mfr_list (firm-side)
  * reviewer_list / reviewer_approve / reviewer_reject / reviewer_suspend
    / reviewer_reinstate (inspector + admin)
  * format_label (used by the dropdown helper too)
  * format_label_simple   helper
  * sweep_expired_formulations (called by the nightly cron)

District scoping mirrors firm registration: a manufacturer's formulation is
reviewed by their district inspector (or admins as fallback / for outside-
Punjab firms). The routing helper `reviewer_node_ids` in firm_service is
reused for notifications.
"""
from __future__ import annotations

import logging
from datetime import UTC, date, datetime
from decimal import Decimal

import ulid
from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    NodeTypeEnum,
    NotificationKindEnum,
    StrengthUnitEnum,
)
from models.manufacturer_formulation import ManufacturerFormulation
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from schemas.manufacturer_formulations import (
    ActiveFormulationOption,
    ActiveFormulationsResponse,
    MfrFormulationCreateRequest,
    MfrFormulationListResponse,
    MfrFormulationResponse,
    MfrFormulationReuploadRequest,
)
from services.firm_service import reviewer_node_ids
from services.notification_service import notify

logger = logging.getLogger(__name__)


def format_label(
    generic_name: str,
    dosage_form: DosageFormEnum,
    strength_value: Decimal,
    strength_unit: StrengthUnitEnum,
) -> str:
    """Human label like `Buprenorphine 0.4 MG TABLET`."""
    # Trim trailing zeros on the decimal so 0.4000 → 0.4
    s = format(strength_value.normalize(), "f")
    return f"{generic_name} {s} {strength_unit.value} {dosage_form.value}"


def _hydrate(
    row: ManufacturerFormulation,
    *,
    trade_name: str | None,
    generic_name: str | None,
    schedule_class,
) -> MfrFormulationResponse:
    base = MfrFormulationResponse.model_validate(row)
    base.trade_name = trade_name
    base.generic_name = generic_name
    base.schedule_class = schedule_class
    return base


async def _load_row_with_joins(
    db: AsyncSession, formulation_id: str
) -> tuple[ManufacturerFormulation, NodeRegistry, ProductMaster] | None:
    res = (await db.execute(
        select(ManufacturerFormulation, NodeRegistry, ProductMaster)
        .join(NodeRegistry, NodeRegistry.node_id == ManufacturerFormulation.mfr_node_id)
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerFormulation.drug_code)
        .where(ManufacturerFormulation.formulation_id == formulation_id)
    )).first()
    return res  # type: ignore[return-value]


# ── MFR (firm-side) ─────────────────────────────────────────────────────────

async def mfr_create(
    db: AsyncSession,
    mfr: NodeRegistry,
    payload: MfrFormulationCreateRequest,
) -> MfrFormulationResponse:
    if mfr.node_type != NodeTypeEnum.MANUFACTURER:
        raise PermissionError("Only manufacturers can register formulations.")

    drug = await db.get(ProductMaster, payload.drug_code)
    if drug is None:
        raise LookupError(f"Unknown drug_code: {payload.drug_code}")

    if payload.doc_expires_at <= date.today():
        raise ValueError("Document expiry must be in the future.")

    row = ManufacturerFormulation(
        formulation_id=str(ulid.new()),
        mfr_node_id=mfr.node_id,
        drug_code=payload.drug_code,
        dosage_form=payload.dosage_form,
        strength_value=payload.strength_value,
        strength_unit=payload.strength_unit,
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
            "You already have a formulation for this drug + dosage + strength combination."
        ) from exc

    # Notify reviewers (district inspector → admins fallback)
    reviewers = await reviewer_node_ids(
        db, state=mfr.state, district_id=mfr.district_id,
    )
    label = format_label(drug.generic_name, payload.dosage_form,
                         payload.strength_value, payload.strength_unit)
    for reviewer_id in reviewers:
        await notify(
            db, node_id=reviewer_id,
            kind=NotificationKindEnum.FIRM_REGISTERED,  # reuse existing kind
            title=f"New formulation submitted · {mfr.trade_name}",
            body=f"{label} — awaiting your review.",
            link="/inspector/formulations?status=PENDING",
        )

    return _hydrate(
        row,
        trade_name=mfr.trade_name,
        generic_name=drug.generic_name,
        schedule_class=drug.schedule_class,
    )


async def mfr_reupload(
    db: AsyncSession,
    mfr: NodeRegistry,
    formulation_id: str,
    payload: MfrFormulationReuploadRequest,
) -> MfrFormulationResponse:
    bundle = await _load_row_with_joins(db, formulation_id)
    if bundle is None:
        raise LookupError(f"Formulation not found: {formulation_id}")
    row, node, drug = bundle
    if row.mfr_node_id != mfr.node_id:
        raise PermissionError("Not your formulation.")
    if row.status not in {
        MfrFormulationStatusEnum.REJECTED,
        MfrFormulationStatusEnum.EXPIRED,
    }:
        raise ValueError(
            f"Only REJECTED or EXPIRED formulations can be re-uploaded "
            f"(current status: {row.status.value})."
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

    reviewers = await reviewer_node_ids(
        db, state=mfr.state, district_id=mfr.district_id,
    )
    label = format_label(drug.generic_name, row.dosage_form,
                         row.strength_value, row.strength_unit)
    for reviewer_id in reviewers:
        await notify(
            db, node_id=reviewer_id,
            kind=NotificationKindEnum.FIRM_REGISTERED,
            title=f"Formulation re-submitted · {mfr.trade_name}",
            body=f"{label} — fresh document uploaded, please re-review.",
            link="/inspector/formulations?status=PENDING",
        )

    return _hydrate(
        row,
        trade_name=mfr.trade_name,
        generic_name=drug.generic_name,
        schedule_class=drug.schedule_class,
    )


async def mfr_withdraw(
    db: AsyncSession, mfr: NodeRegistry, formulation_id: str,
) -> None:
    row = await db.get(ManufacturerFormulation, formulation_id)
    if row is None:
        raise LookupError(f"Formulation not found: {formulation_id}")
    if row.mfr_node_id != mfr.node_id:
        raise PermissionError("Not your formulation.")
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError("Only PENDING formulations can be withdrawn.")
    await db.delete(row)
    await db.flush()


async def mfr_list(
    db: AsyncSession, mfr: NodeRegistry,
) -> MfrFormulationListResponse:
    rows = (await db.execute(
        select(ManufacturerFormulation, ProductMaster)
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerFormulation.drug_code)
        .where(ManufacturerFormulation.mfr_node_id == mfr.node_id)
        .order_by(ManufacturerFormulation.created_at.desc())
    )).all()
    items = [
        _hydrate(row, trade_name=mfr.trade_name,
                 generic_name=drug.generic_name, schedule_class=drug.schedule_class)
        for row, drug in rows
    ]
    return MfrFormulationListResponse(items=items, total=len(items))


# ── Active-formulations dropdown (used by the batch creation form) ──────────

async def active_options_for_mfr(
    db: AsyncSession, mfr: NodeRegistry,
) -> ActiveFormulationsResponse:
    rows = (await db.execute(
        select(ManufacturerFormulation, ProductMaster)
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerFormulation.drug_code)
        .where(
            ManufacturerFormulation.mfr_node_id == mfr.node_id,
            ManufacturerFormulation.status == MfrFormulationStatusEnum.ACTIVE,
        )
        .order_by(ProductMaster.generic_name.asc())
    )).all()
    items = [
        ActiveFormulationOption(
            formulation_id=row.formulation_id,
            drug_code=row.drug_code,
            generic_name=drug.generic_name,
            dosage_form=row.dosage_form,
            strength_value=row.strength_value,
            strength_unit=row.strength_unit,
            schedule_class=drug.schedule_class,
            label=format_label(drug.generic_name, row.dosage_form,
                               row.strength_value, row.strength_unit),
        )
        for row, drug in rows
    ]
    return ActiveFormulationsResponse(items=items, total=len(items))


# ── Reviewer (inspector + admin) ────────────────────────────────────────────

def _reviewer_can_see(reviewer: NodeRegistry, mfr_district_id: str) -> bool:
    if reviewer.node_type == NodeTypeEnum.ADMIN:
        return True
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        return reviewer.district_id == mfr_district_id
    return False


async def reviewer_list(
    db: AsyncSession,
    reviewer: NodeRegistry,
    *,
    status: MfrFormulationStatusEnum | None = None,
) -> MfrFormulationListResponse:
    q = (
        select(ManufacturerFormulation, NodeRegistry, ProductMaster)
        .join(NodeRegistry, NodeRegistry.node_id == ManufacturerFormulation.mfr_node_id)
        .join(ProductMaster, ProductMaster.drug_code == ManufacturerFormulation.drug_code)
        .order_by(ManufacturerFormulation.created_at.desc())
    )
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        q = q.where(NodeRegistry.district_id == reviewer.district_id)
    if status:
        q = q.where(ManufacturerFormulation.status == status)
    rows = (await db.execute(q)).all()
    items = [
        _hydrate(row, trade_name=node.trade_name,
                 generic_name=drug.generic_name, schedule_class=drug.schedule_class)
        for row, node, drug in rows
    ]
    return MfrFormulationListResponse(items=items, total=len(items))


async def reviewer_approve(
    db: AsyncSession, reviewer: NodeRegistry, formulation_id: str, notes: str | None,
) -> MfrFormulationResponse:
    bundle = await _load_row_with_joins(db, formulation_id)
    if bundle is None:
        raise LookupError(f"Formulation not found: {formulation_id}")
    row, node, drug = bundle
    if not _reviewer_can_see(reviewer, node.district_id):
        raise PermissionError(
            f"Formulation belongs to a firm outside your district ({reviewer.district})."
        )
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError(
            f"Only PENDING formulations can be approved (current: {row.status.value})."
        )
    if row.doc_expires_at <= date.today():
        raise ValueError("Document is already expired; ask the MFR to re-upload first.")

    row.status = MfrFormulationStatusEnum.ACTIVE
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    label = format_label(drug.generic_name, row.dosage_form,
                         row.strength_value, row.strength_unit)
    await notify(
        db, node_id=row.mfr_node_id,
        kind=NotificationKindEnum.FIRM_APPROVED,
        title="Formulation approved",
        body=f"{label} is now ACTIVE. You can register batches against it.",
        link="/dashboard/formulations",
    )

    return _hydrate(row, trade_name=node.trade_name,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


async def reviewer_reject(
    db: AsyncSession, reviewer: NodeRegistry, formulation_id: str, notes: str | None,
) -> MfrFormulationResponse:
    bundle = await _load_row_with_joins(db, formulation_id)
    if bundle is None:
        raise LookupError(f"Formulation not found: {formulation_id}")
    row, node, drug = bundle
    if not _reviewer_can_see(reviewer, node.district_id):
        raise PermissionError(
            f"Formulation belongs to a firm outside your district ({reviewer.district})."
        )
    if row.status != MfrFormulationStatusEnum.PENDING:
        raise ValueError(
            f"Only PENDING formulations can be rejected (current: {row.status.value})."
        )

    row.status = MfrFormulationStatusEnum.REJECTED
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()

    label = format_label(drug.generic_name, row.dosage_form,
                         row.strength_value, row.strength_unit)
    await notify(
        db, node_id=row.mfr_node_id,
        kind=NotificationKindEnum.FIRM_REJECTED,
        title="Formulation rejected",
        body=(
            f"{label} was rejected."
            + (f" Notes: {notes}" if notes else "")
            + " You may re-upload a fresh document to resubmit."
        ),
        link="/dashboard/formulations",
    )

    return _hydrate(row, trade_name=node.trade_name,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


async def reviewer_suspend(
    db: AsyncSession, reviewer: NodeRegistry, formulation_id: str, notes: str | None,
) -> MfrFormulationResponse:
    bundle = await _load_row_with_joins(db, formulation_id)
    if bundle is None:
        raise LookupError(f"Formulation not found: {formulation_id}")
    row, node, drug = bundle
    if not _reviewer_can_see(reviewer, node.district_id):
        raise PermissionError("Out of district scope.")
    if row.status != MfrFormulationStatusEnum.ACTIVE:
        raise ValueError("Only ACTIVE formulations can be suspended.")

    row.status = MfrFormulationStatusEnum.SUSPENDED
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()
    return _hydrate(row, trade_name=node.trade_name,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


async def reviewer_reinstate(
    db: AsyncSession, reviewer: NodeRegistry, formulation_id: str, notes: str | None,
) -> MfrFormulationResponse:
    bundle = await _load_row_with_joins(db, formulation_id)
    if bundle is None:
        raise LookupError(f"Formulation not found: {formulation_id}")
    row, node, drug = bundle
    if not _reviewer_can_see(reviewer, node.district_id):
        raise PermissionError("Out of district scope.")
    if row.status != MfrFormulationStatusEnum.SUSPENDED:
        raise ValueError("Only SUSPENDED formulations can be reinstated.")
    if row.doc_expires_at <= date.today():
        raise ValueError("Document has expired in the meantime; require a re-upload first.")

    row.status = MfrFormulationStatusEnum.ACTIVE
    row.reviewed_by = reviewer.node_id
    row.reviewed_at = datetime.now(UTC)
    row.review_notes = notes
    db.add(row)
    await db.flush()
    return _hydrate(row, trade_name=node.trade_name,
                    generic_name=drug.generic_name, schedule_class=drug.schedule_class)


# ── Nightly cron ────────────────────────────────────────────────────────────

async def sweep_expired_formulations(db: AsyncSession) -> int:
    """Flip ACTIVE → EXPIRED for any formulation whose doc_expires_at < today.

    Returns the number of rows transitioned. Safe to call repeatedly; only
    affects rows still in ACTIVE state.
    """
    today = date.today()
    rows = (await db.execute(
        select(ManufacturerFormulation).where(
            and_(
                ManufacturerFormulation.status == MfrFormulationStatusEnum.ACTIVE,
                ManufacturerFormulation.doc_expires_at < today,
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
            title="Formulation expired",
            body=(
                "Your formulation's document has expired. Batch creation is "
                "blocked until you re-upload a fresh document and re-submit."
            ),
            link="/dashboard/formulations",
        )
    await db.flush()
    logger.info("sweep_expired_formulations: transitioned %d rows", len(rows))
    return len(rows)
