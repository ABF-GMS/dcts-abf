"""
Pydantic schemas for manufacturer-specific endpoints.

  POST /v1/manufacturer/cf-agents   Manufacturer creates a C&F agent
  GET  /v1/manufacturer/cf-agents   Manufacturer lists their C&F agents
"""
from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from models.enums import (
    DocVerificationStatusEnum,
    GstinVerificationStatusEnum,
    NodeStatusEnum,
)
from schemas.firms import (
    CIN_RE,
    GSTIN_RE,
    PHONE_RE,
    PINCODE_RE,
    FirmLicenseInput,
    FirmLicenseResponse,
)


class CfAgentCreateRequest(BaseModel):
    """
    Manufacturer creates a C&F agent on their behalf.
    node_type is always CF_AGENT — not a client choice.
    A temp password is auto-generated and returned once.
    Status is PENDING; inspector must still approve.
    """
    trade_name: str = Field(min_length=2, max_length=255)
    legal_name: str = Field(min_length=2, max_length=255)

    license_no: str = Field(min_length=3, max_length=100)
    license_authority: str = Field(min_length=2, max_length=100)
    license_validity: date

    cin: str = Field(max_length=21, description="CIN required — C&F agents are always companies")
    gstin: str = Field(min_length=15, max_length=15)

    address: str = Field(min_length=10, max_length=500)
    district: str = Field(min_length=2, max_length=100)
    pincode: str = Field(min_length=6, max_length=6)
    police_station: Optional[str] = Field(default=None, max_length=100)

    contact_name: str = Field(min_length=2, max_length=255)
    contact_phone: str
    contact_email: EmailStr

    drug_license_doc: str = Field(description="S3 key of uploaded drug license")
    gst_cert_doc: str = Field(description="S3 key of uploaded GST certificate")

    additional_licenses: list[FirmLicenseInput] = Field(default_factory=list)

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        if not PHONE_RE.match(v):
            raise ValueError("Enter a valid 10-digit mobile number starting with 6-9")
        return v

    @field_validator("gstin")
    @classmethod
    def validate_gstin(cls, v: str) -> str:
        if not GSTIN_RE.match(v.upper()):
            raise ValueError("Invalid GSTIN format")
        return v.upper()

    @field_validator("pincode")
    @classmethod
    def validate_pincode(cls, v: str) -> str:
        if not PINCODE_RE.match(v):
            raise ValueError("Invalid 6-digit PIN code")
        return v

    @field_validator("cin")
    @classmethod
    def validate_cin(cls, v: str) -> str:
        v = v.upper()
        if not CIN_RE.match(v):
            raise ValueError("Invalid CIN. Expected 21 chars, e.g. U17110MH2020PTC123456")
        return v


class CfAgentCreateResponse(BaseModel):
    node_id: str
    status: NodeStatusEnum
    message: str
    cognito_username: str
    temp_password: str  # Shown once — manufacturer hands to C&F agent


class CfAgentListItem(BaseModel):
    node_id: str
    ufid: Optional[str]
    trade_name: str
    legal_name: str
    license_no: str
    district: str
    status: NodeStatusEnum
    gstin_verification_status: GstinVerificationStatusEnum
    drug_license_verification_status: DocVerificationStatusEnum
    gst_cert_verification_status: DocVerificationStatusEnum
    additional_licenses: list[FirmLicenseResponse] = []
    rejection_reason: Optional[str] = None
    approved_at: Optional[datetime] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class CfAgentListResponse(BaseModel):
    items: list[CfAgentListItem]
    total: int
