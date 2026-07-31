"""Schemas for the wholesaler/retailer per-drug authorization workflow.

One authorization per (firm, drug): a proof document + its expiry. No SKUs,
strength, or XLN — a reseller deals in finished goods.
"""
from datetime import date, datetime

from pydantic import BaseModel, Field, model_validator

from models.enums import MfrFormulationStatusEnum, ScheduleClassEnum


class DrugAuthorizationCreateRequest(BaseModel):
    drug_code: str | None = Field(default=None, min_length=1, max_length=20)
    drug_codes: list[str] = Field(default_factory=list, max_length=100)
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date
    license_no: str | None = Field(default=None, max_length=100)
    license_authority: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def require_one_or_more_drugs(self):
        codes = self.drug_codes or ([self.drug_code] if self.drug_code else [])
        codes = [code.strip() for code in codes if code and code.strip()]
        if not codes:
            raise ValueError("Select at least one drug.")
        if len(codes) != len(set(codes)):
            raise ValueError("Each drug can be selected only once.")
        self.drug_codes = codes
        self.drug_code = codes[0]
        return self


class DrugAuthorizationReuploadRequest(BaseModel):
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date
    license_no: str | None = Field(default=None, max_length=100)
    license_authority: str | None = Field(default=None, max_length=255)


class DrugAuthorizationReviewRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=500)


class DrugAuthorizationResponse(BaseModel):
    authorization_id: str
    node_id: str
    trade_name: str | None = None
    node_type: str | None = None
    drug_code: str
    generic_name: str | None = None
    schedule_class: ScheduleClassEnum | None = None

    doc_s3_key: str
    doc_expires_at: date
    license_group_id: str | None = None
    license_no: str | None = None
    license_authority: str | None = None

    status: MfrFormulationStatusEnum

    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    review_notes: str | None = None

    created_at: datetime

    model_config = {"from_attributes": True}


class DrugAuthorizationListResponse(BaseModel):
    items: list[DrugAuthorizationResponse]
    total: int
