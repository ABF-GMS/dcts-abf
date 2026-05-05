import re
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from models.enums import NodeStatusEnum, NodeTypeEnum

PHONE_RE = re.compile(r"^[6-9][0-9]{9}$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
PINCODE_RE = re.compile(r"^[1-9][0-9]{5}$")


# ── Shared base ───────────────────────────────────────────────────────────────

class FirmBaseRequest(BaseModel):
    """Fields common to both self-registration and inspector-created registration."""

    node_type: NodeTypeEnum = Field(description="MANUFACTURER or CF_AGENT")

    trade_name: str = Field(min_length=2, max_length=255)
    legal_name: str = Field(min_length=2, max_length=255)

    license_no: str = Field(min_length=3, max_length=100)
    license_authority: str = Field(
        min_length=2, max_length=100,
        description="Body that issued the license, e.g. Punjab State Drug Controller",
    )
    license_validity: date = Field(description="Expiry date of the drug license")

    xln_id: str | None = Field(default=None, max_length=100)
    gstin: str = Field(min_length=15, max_length=15)

    address: str = Field(min_length=10, max_length=500)
    district: str = Field(min_length=2, max_length=100)
    pincode: str = Field(min_length=6, max_length=6)
    police_station: str | None = Field(default=None, max_length=100)

    contact_name: str = Field(min_length=2, max_length=255)
    contact_phone: str
    contact_email: EmailStr

    drug_license_doc: str = Field(description="S3 key of uploaded drug license")
    gst_cert_doc: str = Field(description="S3 key of uploaded GST certificate")

    @field_validator("node_type")
    @classmethod
    def only_onboarding_roles(cls, v: NodeTypeEnum) -> NodeTypeEnum:
        allowed = {NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT}
        if v not in allowed:
            raise ValueError(
                f"Registration only available for: {', '.join(r.value for r in allowed)}"
            )
        return v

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

    @model_validator(mode="after")
    def cf_agent_requires_xln_id(self) -> "FirmBaseRequest":
        if self.node_type == NodeTypeEnum.CF_AGENT and not self.xln_id:
            raise ValueError("xln_id is required for C&F Agent registration")
        return self


# ── Self-registration (firm-initiated) ───────────────────────────────────────

class FirmRegisterRequest(FirmBaseRequest):
    """Used by the firm's own sign-up form. Includes the firm's chosen password."""
    password: str = Field(
        min_length=8,
        description="Firm's chosen sign-in password (min 8 chars, 1 upper, 1 digit)",
    )

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if not any(c.isupper() for c in v):
            raise ValueError("Password must contain at least one uppercase letter")
        if not any(c.isdigit() for c in v):
            raise ValueError("Password must contain at least one digit")
        return v


# ── Inspector-created registration ───────────────────────────────────────────

class InspectorCreateFirmRequest(FirmBaseRequest):
    """
    Inspector creates a firm on behalf of someone who walked in offline.
    The inspector sets an initial password to hand to the firm.
    Registration is auto-approved since the inspector has already verified.
    """
    initial_password: str = Field(
        min_length=8,
        description="Temporary password the inspector will hand to the firm",
    )

    @field_validator("initial_password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if not any(c.isupper() for c in v):
            raise ValueError("Password must contain at least one uppercase letter")
        if not any(c.isdigit() for c in v):
            raise ValueError("Password must contain at least one digit")
        return v


# ── Responses ─────────────────────────────────────────────────────────────────

class FirmRegisterResponse(BaseModel):
    node_id: str
    status: NodeStatusEnum
    message: str
    cognito_username: str


class InspectorCreateFirmResponse(BaseModel):
    node_id: str
    ufid: str
    status: NodeStatusEnum
    message: str
    cognito_username: str
    initial_password: str  # Shown once — inspector hands to firm


class FirmProfileResponse(BaseModel):
    node_id: str
    ufid: str | None
    node_type: NodeTypeEnum
    status: NodeStatusEnum

    trade_name: str
    legal_name: str
    license_no: str
    license_authority: str
    license_validity: date
    xln_id: str | None
    gstin: str

    address: str
    district: str
    state: str
    pincode: str
    police_station: str | None

    contact_name: str
    contact_phone: str
    contact_email: str

    drug_license_doc: str | None
    gst_cert_doc: str | None

    rejection_reason: str | None

    approved_at: datetime | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


# ── Re-application after rejection ───────────────────────────────────────────

class FirmReapplyRequest(FirmBaseRequest):
    """
    Firm updates their details and resubmits after rejection.
    Email cannot change (it is the Cognito login); supply any non-empty string,
    the service always uses the authenticated node's stored email.
    """
    contact_email: str = Field(default="")  # ignored — taken from authenticated node


class FirmReapplyResponse(BaseModel):
    node_id: str
    status: NodeStatusEnum
    message: str


# ── Presigned upload ──────────────────────────────────────────────────────────

class PresignedUrlRequest(BaseModel):
    filename: str = Field(max_length=255)
    content_type: str
    doc_type: str = Field(pattern="^(drug_license|gst_cert)$")


class PresignedUrlResponse(BaseModel):
    upload_url: str
    s3_key: str
    expires_in: int
