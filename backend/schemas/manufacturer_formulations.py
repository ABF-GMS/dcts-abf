"""Schemas for the per-MFR formulation workflow.

MFR self-service: list / create / re-upload / withdraw.
Inspector / admin review: list pending, approve, reject, suspend, reinstate.
"""
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    ScheduleClassEnum,
    StrengthUnitEnum,
)


class MfrFormulationCreateRequest(BaseModel):
    """Manufacturer submits a new formulation for inspector approval."""
    drug_code: str = Field(min_length=1, max_length=20)
    dosage_form: DosageFormEnum
    strength_value: Decimal = Field(gt=Decimal("0"), max_digits=12, decimal_places=4)
    strength_unit: StrengthUnitEnum
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date = Field(
        description="Expiry date of the regulatory document; ACTIVE → EXPIRED nightly when past.",
    )


class MfrFormulationReuploadRequest(BaseModel):
    """MFR re-uploads doc after rejection / expiry. Always returns to PENDING."""
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date


class MfrFormulationReviewRequest(BaseModel):
    """Inspector / admin approve / reject / suspend / reinstate."""
    notes: str | None = Field(default=None, max_length=500)


class MfrFormulationResponse(BaseModel):
    formulation_id: str
    mfr_node_id: str
    trade_name: str | None = None  # joined from node_registry on the way out

    drug_code: str
    generic_name: str | None = None        # joined from product_master
    schedule_class: ScheduleClassEnum | None = None

    dosage_form: DosageFormEnum
    strength_value: Decimal
    strength_unit: StrengthUnitEnum

    doc_s3_key: str
    doc_expires_at: date

    status: MfrFormulationStatusEnum

    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    review_notes: str | None = None

    created_at: datetime

    model_config = {"from_attributes": True}


class MfrFormulationListResponse(BaseModel):
    items: list[MfrFormulationResponse]
    total: int


# ── Dropdown helper for the batch creation form ──────────────────────────────

class ActiveFormulationOption(BaseModel):
    """Lightweight payload used to populate the batch-creation form dropdown."""
    formulation_id: str
    drug_code: str
    generic_name: str
    dosage_form: DosageFormEnum
    strength_value: Decimal
    strength_unit: StrengthUnitEnum
    schedule_class: ScheduleClassEnum
    label: str  # pre-formatted "Generic 10MG TABLET" string for direct display


class ActiveFormulationsResponse(BaseModel):
    items: list[ActiveFormulationOption]
    total: int
