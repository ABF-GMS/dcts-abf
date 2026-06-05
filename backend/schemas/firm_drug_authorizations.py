"""Schemas for the wholesaler/retailer per-drug authorization workflow.

One authorization per (firm, drug): a proof document + its expiry. No SKUs,
strength, or XLN — a reseller deals in finished goods.
"""
from datetime import date, datetime

from pydantic import BaseModel, Field

from models.enums import MfrFormulationStatusEnum, ScheduleClassEnum


class DrugAuthorizationCreateRequest(BaseModel):
    drug_code: str = Field(min_length=1, max_length=20)
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date


class DrugAuthorizationReuploadRequest(BaseModel):
    doc_s3_key: str = Field(min_length=1, max_length=500)
    doc_expires_at: date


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

    status: MfrFormulationStatusEnum

    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    review_notes: str | None = None

    created_at: datetime

    model_config = {"from_attributes": True}


class DrugAuthorizationListResponse(BaseModel):
    items: list[DrugAuthorizationResponse]
    total: int
