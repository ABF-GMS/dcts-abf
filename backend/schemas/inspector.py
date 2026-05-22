from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel

from models.enums import (
    DocVerificationStatusEnum,
    GstinVerificationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    ScheduleClassEnum,
)
from schemas.firms import FirmLicenseResponse, FirmPremisePhotoResponse


class FirmListItem(BaseModel):
    node_id: str
    ufid: str | None
    node_type: NodeTypeEnum
    status: NodeStatusEnum
    trade_name: str
    legal_name: str
    license_no: str
    license_authority: str
    license_validity: date
    gstin: str
    cin: str | None
    address: str
    district: str
    state: str
    pincode: str
    police_station: str | None
    contact_name: str
    contact_email: str
    contact_phone: str
    drug_license_doc: str | None
    gst_cert_doc: str | None
    cin_doc_s3_key: str | None = None
    gstin_verification_status: GstinVerificationStatusEnum
    gstin_verification_notes: str | None
    drug_license_verification_status: DocVerificationStatusEnum
    gst_cert_verification_status: DocVerificationStatusEnum
    additional_licenses: list[FirmLicenseResponse] = []
    premise_photos: list[FirmPremisePhotoResponse] = []
    rejection_reason: str | None
    created_at: datetime
    approved_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class FirmListResponse(BaseModel):
    items: list[FirmListItem]
    total: int
    page: int
    page_size: int


class ApproveRequest(BaseModel):
    pass


class RejectRequest(BaseModel):
    reason: str


class InspectorApproveResponse(BaseModel):
    node_id: str
    ufid: str
    status: NodeStatusEnum
    message: str


class InspectorRejectResponse(BaseModel):
    node_id: str
    status: NodeStatusEnum
    message: str


# ── Formulations ──────────────────────────────────────────────────────────────

class FormulationItem(BaseModel):
    drug_code: str
    generic_name: str
    brand_name: str | None
    formulation: str
    strength: str
    pack_size: str | None
    schedule_class: ScheduleClassEnum
    controlled_flag: bool
    low_stock_threshold: int | None
    high_stock_threshold: int | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class FormulationListResponse(BaseModel):
    items: list[FormulationItem]
    total: int


class FormulationCreate(BaseModel):
    drug_code: str
    generic_name: str
    brand_name: str | None = None
    formulation: str
    strength: str
    pack_size: str | None = None
    schedule_class: ScheduleClassEnum
    controlled_flag: bool = True
    low_stock_threshold: int | None = None
    high_stock_threshold: int | None = None


class FormulationUpdate(BaseModel):
    generic_name: str | None = None
    brand_name: str | None = None
    formulation: str | None = None
    strength: str | None = None
    pack_size: str | None = None
    schedule_class: ScheduleClassEnum | None = None
    controlled_flag: bool | None = None
    # Pass `null` to clear an existing threshold. Service treats
    # "field absent" and "field set to null" differently.
    low_stock_threshold: int | None = None
    high_stock_threshold: int | None = None


class GstinReverifyResponse(BaseModel):
    node_id: str
    gstin: str
    gstin_verification_status: GstinVerificationStatusEnum
    gstin_verification_notes: str | None
