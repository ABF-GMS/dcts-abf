"""Schemas for the per-MFR molecule-approval + SKU workflow (Phase 3.1).

Parent: ManufacturerMoleculeApproval — one per (mfr, drug). Carries the
        XLN ID, doc, expiry, status, and review trail.
Child:  ManufacturerSku — (dosage, strength) variants under one approval.
        MFR adds/removes freely; no per-SKU inspector review.
"""
from datetime import date, datetime
from decimal import Decimal
import re

from pydantic import BaseModel, Field, field_validator

from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    ScheduleClassEnum,
    StrengthUnitEnum,
)


# Regulatory XLN IDs vary in format (numeric like "102115" or alphanumeric
# like "FZR287-NB/"). Allow A–Z, 0–9, dash, slash, underscore; normalise to
# upper case server-side.
XLN_ID_RE = re.compile(r"^[A-Z0-9\-/_]{3,100}$")


def _normalise_xln(v: str) -> str:
    v = v.strip().upper()
    if not XLN_ID_RE.match(v):
        raise ValueError(
            "Invalid XLN ID. Allowed: A–Z, 0–9, '-', '/', '_'; 3–100 chars."
        )
    return v


# ── Parent: molecule approval ───────────────────────────────────────────────

class MoleculeApprovalCreateRequest(BaseModel):
    """Manufacturer registers a new molecule approval."""
    drug_code: str = Field(min_length=1, max_length=20)
    xln_id: str = Field(min_length=3, max_length=100,
                        description="XLN-issued reference number on the approval certificate")
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date

    @field_validator("xln_id")
    @classmethod
    def _xln(cls, v: str) -> str:
        return _normalise_xln(v)


class MoleculeApprovalReuploadRequest(BaseModel):
    """Re-upload doc after rejection / expiry. XLN may change (new approval
    cycle) or stay the same (validity extension). Always returns to PENDING."""
    xln_id: str = Field(min_length=3, max_length=100)
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date

    @field_validator("xln_id")
    @classmethod
    def _xln(cls, v: str) -> str:
        return _normalise_xln(v)


class MoleculeApprovalReviewRequest(BaseModel):
    """Inspector / admin review action."""
    notes: str | None = Field(default=None, max_length=500)


class SkuItem(BaseModel):
    sku_id: str
    dosage_form: DosageFormEnum
    strength_value: Decimal
    strength_unit: StrengthUnitEnum
    created_at: datetime

    model_config = {"from_attributes": True}


class MoleculeApprovalResponse(BaseModel):
    approval_id: str
    mfr_node_id: str
    trade_name: str | None = None
    drug_code: str
    generic_name: str | None = None
    schedule_class: ScheduleClassEnum | None = None

    xln_id: str
    doc_s3_key: str
    doc_expires_at: date

    status: MfrFormulationStatusEnum

    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    review_notes: str | None = None

    skus: list[SkuItem] = []
    created_at: datetime

    model_config = {"from_attributes": True}


class MoleculeApprovalListResponse(BaseModel):
    items: list[MoleculeApprovalResponse]
    total: int


# ── Child: SKU ───────────────────────────────────────────────────────────────

class SkuCreateRequest(BaseModel):
    """Append a (dosage, strength) variant under one of the MFR's ACTIVE
    molecule approvals. No inspector review needed."""
    dosage_form: DosageFormEnum
    strength_value: Decimal = Field(gt=Decimal("0"), max_digits=12, decimal_places=4)
    strength_unit: StrengthUnitEnum


# ── Dropdown helper for the batch creation form ──────────────────────────────

class ActiveSkuOption(BaseModel):
    """Flat row used to populate the batch form. One per ACTIVE-approval SKU."""
    sku_id: str
    approval_id: str
    drug_code: str
    generic_name: str
    dosage_form: DosageFormEnum
    strength_value: Decimal
    strength_unit: StrengthUnitEnum
    schedule_class: ScheduleClassEnum
    label: str


class ActiveSkusResponse(BaseModel):
    items: list[ActiveSkuOption]
    total: int
