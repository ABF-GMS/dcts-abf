"""
Registration request schemas for Manufacturer and C&F Agent.

Both roles share a common base. Role-specific required fields are
enforced via model_validator so we get a clean, single endpoint.

Field sources (from DSD screen mapping + SRS data points):
  - Firm Registration screen: Firm name, XLN ID, License No., GSTIN,
    Address, District, Police Station, Proprietor/Director details,
    Phone, Email. Upload: Drug License, GST cert.
  - SRS 3.1 Node Registry key fields
"""
import re
from typing import Annotated

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from models.enums import NodeStatusEnum, NodeTypeEnum

# ── Validators ────────────────────────────────────────────────────────────────

PHONE_RE = re.compile(r"^\+?[0-9]{10,15}$")
GSTIN_RE = re.compile(
    r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$"
)
PINCODE_RE = re.compile(r"^[1-9][0-9]{5}$")


# ── Registration request ──────────────────────────────────────────────────────

class FirmRegisterRequest(BaseModel):
    """
    Single registration endpoint for both MANUFACTURER and CF_AGENT.

    Rules:
      - node_type must be MANUFACTURER or CF_AGENT
      - license_no is always required (= User ID for Manufacturers)
      - xln_id is required when node_type = CF_AGENT
        (XLN ID = User ID for C&F per SRS 5.1)
      - gstin is required for both (firm-level GST registration)
    """

    # ── Role ──────────────────────────────────────────────────
    node_type: NodeTypeEnum = Field(
        description="Must be MANUFACTURER or CF_AGENT"
    )

    # ── Firm identity ─────────────────────────────────────────
    trade_name: str = Field(
        min_length=2, max_length=255,
        description="Name under which the firm trades"
    )
    legal_name: str = Field(
        min_length=2, max_length=255,
        description="Registered legal name of the firm"
    )

    # ── License & IDs ─────────────────────────────────────────
    license_no: str = Field(
        min_length=3, max_length=100,
        description="Drug manufacturing / wholesale license number"
    )
    xln_id: str | None = Field(
        default=None, max_length=100,
        description="XLN ID — required for C&F Agent"
    )
    gstin: str = Field(
        min_length=15, max_length=15,
        description="15-character GSTIN"
    )

    # ── Address ───────────────────────────────────────────────
    address: str = Field(
        min_length=10, max_length=500,
        description="Full street address"
    )
    district: str = Field(
        min_length=2, max_length=100,
        description="District in Punjab"
    )
    pincode: str = Field(
        min_length=6, max_length=6,
        description="6-digit PIN code"
    )
    police_station: str | None = Field(
        default=None, max_length=100,
        description="Nearest police station (required for Schedule X tracking)"
    )

    # ── Authorised contact (proprietor / director) ─────────────
    contact_name: str = Field(
        min_length=2, max_length=255,
        description="Full name of the authorised proprietor or director"
    )
    contact_phone: str = Field(
        description="10–15 digit phone number"
    )
    contact_email: EmailStr = Field(
        description="Business email — used as Cognito username"
    )

    # ── Document keys (uploaded to S3 before calling this endpoint) ──
    drug_license_doc: str | None = Field(
        default=None,
        description="S3 key of the uploaded drug license document"
    )
    gst_cert_doc: str | None = Field(
        default=None,
        description="S3 key of the uploaded GST certificate"
    )

    # ── Field-level validators ────────────────────────────────

    @field_validator("node_type")
    @classmethod
    def only_onboarding_roles(cls, v: NodeTypeEnum) -> NodeTypeEnum:
        allowed = {NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT}
        if v not in allowed:
            raise ValueError(
                f"Self-registration is only available for: "
                f"{', '.join(r.value for r in allowed)}"
            )
        return v

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        if not PHONE_RE.match(v):
            raise ValueError("Invalid phone number format")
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
            raise ValueError("Invalid PIN code")
        return v

    # ── Cross-field validation ────────────────────────────────

    @model_validator(mode="after")
    def cf_agent_requires_xln_id(self) -> "FirmRegisterRequest":
        if self.node_type == NodeTypeEnum.CF_AGENT and not self.xln_id:
            raise ValueError(
                "xln_id is required for C&F Agent registration"
            )
        return self


# ── Registration response ─────────────────────────────────────────────────────

class FirmRegisterResponse(BaseModel):
    node_id: str
    status: NodeStatusEnum
    message: str
    cognito_username: str   # = contact_email; user needs this to confirm email


# ── Firm profile (GET /firms/me) ──────────────────────────────────────────────

class FirmProfileResponse(BaseModel):
    node_id: str
    node_type: NodeTypeEnum
    status: NodeStatusEnum

    trade_name: str
    legal_name: str
    license_no: str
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

    model_config = {"from_attributes": True}


# ── Pre-signed upload URL request ────────────────────────────────────────────

class PresignedUrlRequest(BaseModel):
    """
    Before submitting the registration form the frontend requests a
    presigned S3 PUT URL for each document, uploads directly to S3,
    then passes the resulting S3 key in FirmRegisterRequest.
    """
    filename: str = Field(max_length=255)
    content_type: str = Field(
        description="MIME type, e.g. application/pdf or image/jpeg"
    )
    doc_type: str = Field(
        description="One of: drug_license, gst_cert",
        pattern="^(drug_license|gst_cert)$",
    )


class PresignedUrlResponse(BaseModel):
    upload_url: str     # PUT to this URL directly from the browser
    s3_key: str         # Pass this back in FirmRegisterRequest
    expires_in: int     # seconds
