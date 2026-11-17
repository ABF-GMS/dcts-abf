"""Schemas for the per-MFR molecule-approval + SKU workflow (Phase 3.1).

Parent: ManufacturerMoleculeApproval â€” one per (mfr, drug). Carries the
        XLN ID, doc, expiry, status, and review trail.
Child:  ManufacturerSku â€” (dosage, strength) variants under one approval.
        MFR adds/removes freely; no per-SKU inspector review.
"""
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from models.enums import (
    MfrFormulationStatusEnum,
    ScheduleClassEnum,
)


# â”€â”€ Parent: molecule approval â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

class MoleculeApprovalCreateRequest(BaseModel):
    """Manufacturer registers a new molecule approval.

    XLN ID is no longer collected. Document expiry is required.
    """
    drug_code: str = Field(min_length=1, max_length=20)
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date
    mfr_node_id: str | None = Field(
        default=None, max_length=50,
        description=(
            "Only for a C&F agent acting for an out-of-state manufacturer it "
            "recorded. Manufacturers leave this unset."
        ),
    )



class MoleculeApprovalReuploadRequest(BaseModel):
    """Re-upload doc after rejection / expiry. Always returns to PENDING."""
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date
    mfr_node_id: str | None = Field(
        default=None, max_length=50,
        description=(
            "Only for a C&F agent acting for an out-of-state manufacturer it "
            "recorded. Manufacturers leave this unset."
        ),
    )



class MoleculeApprovalReviewRequest(BaseModel):
    """Inspector / admin review action."""
    notes: str | None = Field(default=None, max_length=500)


class SkuItem(BaseModel):
    sku_id: str
    dosage_form: str = Field(min_length=1, max_length=50)
    strength_value: Decimal
    strength_unit: str = Field(min_length=1, max_length=30)
    created_at: datetime

    model_config = {"from_attributes": True}


class MoleculeApprovalResponse(BaseModel):
    approval_id: str
    mfr_node_id: str
    trade_name: str | None = None
    drug_code: str
    generic_name: str | None = None
    schedule_class: ScheduleClassEnum | None = None

    xln_id: str | None = None
    doc_s3_key: str
    doc_expires_at: date

    status: MfrFormulationStatusEnum
    # True once doc_expires_at is in the past, whatever `status` still says.
    # The two can disagree: the sweep that flips ACTIVE -> EXPIRED runs on a
    # schedule, so between runs an approval can be live by status and lapsed
    # by document. Enforcement already goes by the date, and so should the UI.
    doc_expired: bool = False

    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    review_notes: str | None = None

    skus: list[SkuItem] = []
    created_at: datetime

    model_config = {"from_attributes": True}


class MoleculeApprovalListResponse(BaseModel):
    items: list[MoleculeApprovalResponse]
    total: int


# â”€â”€ Child: SKU â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

class SkuCreateRequest(BaseModel):
    """Append a (dosage, strength) variant under one of the MFR's ACTIVE
    molecule approvals. No inspector review needed."""
    dosage_form: str = Field(min_length=1, max_length=50)
    strength_value: Decimal = Field(gt=Decimal("0"), max_digits=12, decimal_places=4)
    strength_unit: str = Field(min_length=1, max_length=30)

    @field_validator("dosage_form", "strength_unit", mode="before")
    @classmethod
    def _trim_required_text(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value


# â”€â”€ Dropdown helper for the batch creation form â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

class ActiveSkuOption(BaseModel):
    """Flat row used to populate the batch form. One per ACTIVE-approval SKU."""
    sku_id: str
    approval_id: str
    drug_code: str
    generic_name: str
    dosage_form: str = Field(min_length=1, max_length=50)
    strength_value: Decimal
    strength_unit: str = Field(min_length=1, max_length=30)
    schedule_class: ScheduleClassEnum
    label: str


class ActiveSkusResponse(BaseModel):
    items: list[ActiveSkuOption]
    total: int
