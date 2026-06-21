import re
from datetime import date, datetime

from decimal import Decimal

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from models.enums import (
    DocVerificationStatusEnum,
    DosageFormEnum,
    GstinVerificationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    StrengthUnitEnum,
)

PHONE_RE = re.compile(r"^[6-9][0-9]{9}$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
PINCODE_RE = re.compile(r"^[1-9][0-9]{5}$")
# CIN format: [L/U][5-digit industry][2-letter state][4-digit year][3-letter type][6-digit serial]
# e.g. U17110MH2020PTC123456
CIN_RE = re.compile(r"^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$")

# Node types that are always companies → CIN required
CIN_REQUIRED_TYPES = {
    NodeTypeEnum.MANUFACTURER,
    NodeTypeEnum.WHOLESALER,
    NodeTypeEnum.CF_AGENT,
}

# Trade firms must carry a GSTIN. Healthcare establishments
# (HOSPITAL / DE_ADDICTION_CENTER) are frequently GST-exempt, so GST is
# optional for them.
GST_REQUIRED_TYPES = {
    NodeTypeEnum.MANUFACTURER,
    NodeTypeEnum.WHOLESALER,
    NodeTypeEnum.CF_AGENT,
    NodeTypeEnum.RETAILER,
}

# Node types onboarded as retailer-outbound destinations. These go through the
# same PENDING → inspector-approval → UFID lifecycle as trade firms, but with a
# different document set (no CIN, optional GST, plus establishment licences).
HEALTHCARE_TYPES = {
    NodeTypeEnum.HOSPITAL,
    NodeTypeEnum.DE_ADDICTION_CENTER,
}

# Minimum number of additional licences required at sign-up, by node type.
# Hospital  → hospital registration certificate (1).
# De-addiction centre → establishment registration + NDPS/narcotics handling
#                       authorization (2).
_MIN_ADDITIONAL_LICENSES = {
    NodeTypeEnum.HOSPITAL: 1,
    NodeTypeEnum.DE_ADDICTION_CENTER: 2,
}


# ── Additional licenses ──────────────────────────────────────────────────────

class FirmLicenseInput(BaseModel):
    """A single additional license entry submitted during registration / reapply."""
    title: str = Field(min_length=2, max_length=150,
                       description="What this license is for, e.g. FSSAI, Narcotics")
    license_no: str = Field(min_length=2, max_length=100)
    license_authority: str | None = Field(default=None, max_length=150)
    license_validity: date | None = None
    doc_s3_key: str = Field(description="S3 key of the uploaded proof document")


class FirmLicenseResponse(BaseModel):
    license_id: str
    title: str
    license_no: str
    license_authority: str | None
    license_validity: date | None
    doc_s3_key: str
    verification_status: DocVerificationStatusEnum
    verification_notes: str | None

    model_config = {"from_attributes": True}


# ── Inspector premise photos ─────────────────────────────────────────────────

class FirmPremisePhotoInput(BaseModel):
    s3_key: str = Field(description="S3 key of an inspector-uploaded premise photo")
    caption: str | None = Field(default=None, max_length=150)


class FirmPremisePhotoResponse(BaseModel):
    photo_id: str
    s3_key: str
    caption: str | None

    model_config = {"from_attributes": True}


# ── Shared base ───────────────────────────────────────────────────────────────

class FirmBaseRequest(BaseModel):
    """Fields common to both self-registration and inspector-created registration."""

    node_type: NodeTypeEnum = Field(
        description="MANUFACTURER, CF_AGENT, WHOLESALER, RETAILER, HOSPITAL, "
                    "or DE_ADDICTION_CENTER",
    )

    trade_name: str = Field(min_length=2, max_length=255)
    legal_name: str = Field(min_length=2, max_length=255)

    license_no: str = Field(min_length=3, max_length=100)
    license_authority: str = Field(
        min_length=2, max_length=100,
        description="Body that issued the license, e.g. Punjab State Drug Controller",
    )
    license_validity: date = Field(description="Expiry date of the drug license")

    cin: str | None = Field(
        default=None,
        max_length=21,
        description="21-char Company Identification Number (MCA). Required for "
                    "Manufacturer / Wholesaler / C&F Agent.",
    )
    # Optional at the field level; required per node type via
    # `gst_required_for_trade_firms`. Healthcare establishments may omit it.
    gstin: str | None = Field(default=None, max_length=15)

    address: str = Field(min_length=10, max_length=500)
    district_id: str = Field(
        min_length=1, max_length=36,
        description="UUID of a row in geography_district (use /v1/geography/districts).",
    )
    state: str = Field(default="Punjab", min_length=2, max_length=100)
    pincode: str = Field(min_length=6, max_length=6)
    police_station: str | None = Field(default=None, max_length=100)

    contact_name: str = Field(min_length=2, max_length=255)
    contact_phone: str
    contact_email: EmailStr

    drug_license_doc: str = Field(description="S3 key of uploaded drug license")
    # Optional at the field level; required for trade firms via
    # `gst_required_for_trade_firms`.
    gst_cert_doc: str | None = Field(
        default=None, description="S3 key of uploaded GST certificate",
    )
    # S3 key of the Certificate of Incorporation PDF.
    # Required for company-type firms (MFR/CFA). Validation in
    # `cin_doc_required_for_companies` mirrors the rule on `cin`.
    cin_doc_s3_key: str | None = Field(
        default=None,
        description="S3 key of uploaded CIN (Certificate of Incorporation) document",
    )

    additional_licenses: list[FirmLicenseInput] = Field(
        default_factory=list,
        description="Additional licenses (FSSAI, Narcotics, etc.) with title + proof",
    )

    formulations: list["FormulationDraftInput"] = Field(
        default_factory=list,
        description=(
            "Manufacturer-only. One entry per controlled molecule the MFR makes, "
            "each carrying its own drug document. Optional — can be left empty and "
            "added later from the dashboard."
        ),
    )
    drug_authorizations: list["DrugAuthorizationDraft"] = Field(
        default_factory=list,
        description=(
            "Wholesaler/Retailer-only. One entry per drug the firm handles, each "
            "carrying its proof document. Optional — can be added later from the "
            "dashboard."
        ),
    )

    @field_validator("node_type")
    @classmethod
    def only_onboarding_roles(cls, v: NodeTypeEnum) -> NodeTypeEnum:
        allowed = {
            NodeTypeEnum.MANUFACTURER,
            NodeTypeEnum.CF_AGENT,
            NodeTypeEnum.WHOLESALER,
            NodeTypeEnum.RETAILER,
            NodeTypeEnum.HOSPITAL,
            NodeTypeEnum.DE_ADDICTION_CENTER,
        }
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
    def validate_gstin(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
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
    def validate_cin_format(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        v = v.upper()
        if not CIN_RE.match(v):
            raise ValueError(
                "Invalid CIN. Expected 21 chars, e.g. U17110MH2020PTC123456"
            )
        return v

    @model_validator(mode="after")
    def cin_required_for_companies(self) -> "FirmBaseRequest":
        if self.node_type in CIN_REQUIRED_TYPES and not self.cin:
            raise ValueError(
                f"CIN is required for {self.node_type.value}. "
                "Retailers and Hospitals may leave it empty."
            )
        return self

    @model_validator(mode="after")
    def cin_doc_required_for_companies(self) -> "FirmBaseRequest":
        if self.node_type in CIN_REQUIRED_TYPES and not self.cin_doc_s3_key:
            raise ValueError(
                f"CIN certificate (PDF) is required for {self.node_type.value}. "
                "Upload the Certificate of Incorporation issued by MCA."
            )
        return self

    @model_validator(mode="after")
    def formulations_only_for_manufacturer(self) -> "FirmBaseRequest":
        if self.formulations and self.node_type != NodeTypeEnum.MANUFACTURER:
            raise ValueError(
                "Per-molecule drug documents can only be declared by manufacturers."
            )
        return self

    @model_validator(mode="after")
    def drug_authorizations_only_for_resellers(self) -> "FirmBaseRequest":
        if self.drug_authorizations and self.node_type not in (
            NodeTypeEnum.WHOLESALER, NodeTypeEnum.RETAILER,
        ):
            raise ValueError(
                "Per-drug authorizations can only be declared by wholesalers and retailers."
            )
        return self

    @model_validator(mode="after")
    def gst_required_for_trade_firms(self) -> "FirmBaseRequest":
        if self.node_type in GST_REQUIRED_TYPES:
            if not self.gstin:
                raise ValueError(
                    f"GSTIN is required for {self.node_type.value}."
                )
            if not self.gst_cert_doc:
                raise ValueError(
                    f"GST certificate is required for {self.node_type.value}."
                )
        return self

    @model_validator(mode="after")
    def establishment_licenses_required_for_healthcare(self) -> "FirmBaseRequest":
        min_required = _MIN_ADDITIONAL_LICENSES.get(self.node_type)
        if min_required and len(self.additional_licenses) < min_required:
            if self.node_type == NodeTypeEnum.HOSPITAL:
                what = "a hospital registration certificate"
            else:
                what = ("an establishment registration and an NDPS / narcotics "
                        "handling authorization")
            raise ValueError(
                f"{self.node_type.value} must upload {what} "
                f"({min_required} licence document(s) minimum)."
            )
        return self


# ── Formulation draft (per-molecule doc at registration) ─────────────────────

# XLN format mirrors the one in schemas/manufacturer_formulations.py — duplicated
# here to avoid an import cycle. Allowed: A–Z, 0–9, '-', '/', '_'; 3–100 chars.
_XLN_RE = re.compile(r"^[A-Z0-9\-/_]{3,100}$")


class FormulationSkuDraft(BaseModel):
    """A (dosage, strength) variant declared under a formulation at sign-up."""
    dosage_form: DosageFormEnum
    strength_value: Decimal = Field(gt=Decimal("0"), max_digits=12, decimal_places=4)
    strength_unit: StrengthUnitEnum


class DrugAuthorizationDraft(BaseModel):
    """One per-drug authorization declared by a wholesaler/retailer at sign-up:
    drug + proof document + expiry (no XLN, no SKUs)."""
    drug_code: str = Field(min_length=1, max_length=20)
    doc_s3_key: str = Field(min_length=1, max_length=500,
                            description="S3 key of the authorization document for this drug")
    doc_expires_at: date


class FormulationDraftInput(BaseModel):
    """One per-molecule entry: drug + XLN + doc + expiry + SKUs."""
    drug_code: str = Field(min_length=1, max_length=20)
    xln_id: str = Field(min_length=3, max_length=100,
                        description="XLN-issued reference number on the approval certificate")
    doc_s3_key: str = Field(min_length=1, max_length=500,
                            description="S3 key of the drug document for this molecule")
    doc_expires_at: date
    skus: list[FormulationSkuDraft] = Field(
        default_factory=list,
        description="Optional list of (dosage, strength) variants under this molecule",
    )

    @field_validator("xln_id")
    @classmethod
    def _xln(cls, v: str) -> str:
        v = v.strip().upper()
        if not _XLN_RE.match(v):
            raise ValueError(
                "Invalid XLN ID. Allowed: A–Z, 0–9, '-', '/', '_'; 3–100 chars."
            )
        return v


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
    premise_photos: list[FirmPremisePhotoInput] = Field(
        default_factory=list,
        description="Physical premise photos uploaded by the inspector",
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


class InspectorUpdateFirmRequest(FirmBaseRequest):
    """Inspector directly edits an existing firm profile."""

    premise_photos: list[FirmPremisePhotoInput] = Field(default_factory=list)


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
    cin: str | None
    gstin: str | None

    address: str
    district: str
    district_id: str
    state: str
    pincode: str
    police_station: str | None

    contact_name: str
    contact_phone: str
    contact_email: str

    drug_license_doc: str | None
    gst_cert_doc: str | None
    cin_doc_s3_key: str | None

    gstin_verification_status: GstinVerificationStatusEnum
    gstin_verification_notes: str | None
    drug_license_verification_status: DocVerificationStatusEnum
    gst_cert_verification_status: DocVerificationStatusEnum

    additional_licenses: list[FirmLicenseResponse] = []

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
    doc_type: str = Field(pattern="^(drug_license|gst_cert|cin_cert|additional_license|premise_photo|license_renewal|mfr_formulation_doc|firm_drug_auth)$")


class PresignedUrlResponse(BaseModel):
    upload_url: str
    s3_key: str
    expires_in: int


# ── GSTIN inline check ────────────────────────────────────────────────────────

class GstinCheckResponse(BaseModel):
    status: GstinVerificationStatusEnum
    registered_name: str | None
    notes: str | None
