"""Schemas for the admin-side inspector account management endpoints."""
import re
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from models.enums import NodeStatusEnum

PHONE_RE = re.compile(r"^[6-9][0-9]{9}$")


class AdminCreateInspectorRequest(BaseModel):
    """Admin creates an inspector tied to a single district."""

    trade_name: str = Field(min_length=2, max_length=255,
                            description="Display name for the inspector (e.g. 'Inspector — Ludhiana')")
    legal_name: str = Field(min_length=2, max_length=255,
                            description="Full legal name of the officer")
    contact_name: str = Field(min_length=2, max_length=255)
    contact_email: EmailStr
    contact_phone: str

    district_id: str = Field(
        min_length=1, max_length=36,
        description="UUID of a row in geography_district. One inspector per district is enforced.",
    )
    state: str = Field(default="Punjab", min_length=2, max_length=100)

    initial_password: str = Field(
        min_length=8,
        description="Temporary password the admin will hand to the inspector",
    )

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        if not PHONE_RE.match(v):
            raise ValueError("Enter a valid 10-digit mobile number starting with 6-9")
        return v

    @field_validator("initial_password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if not any(c.isupper() for c in v):
            raise ValueError("Password must contain at least one uppercase letter")
        if not any(c.isdigit() for c in v):
            raise ValueError("Password must contain at least one digit")
        return v


class AdminCreateInspectorResponse(BaseModel):
    node_id: str
    ufid: str
    status: NodeStatusEnum
    cognito_username: str
    initial_password: str  # shown once — admin hands to inspector


class InspectorDistrictBrief(BaseModel):
    district_id: str
    name: str
    # True for the inspector's primary (office) district.
    is_primary: bool = False


class AdminInspectorItem(BaseModel):
    node_id: str
    ufid: str | None
    status: NodeStatusEnum
    trade_name: str
    legal_name: str
    contact_name: str
    contact_email: str
    contact_phone: str
    # Legacy "primary" district (still kept on node_registry for the office address).
    district: str
    district_id: str
    state: str
    # Full set of districts this inspector covers (≥ 1 row in inspector_district).
    districts: list[InspectorDistrictBrief] = []
    created_at: datetime
    approved_at: datetime | None = None


class AdminInspectorListResponse(BaseModel):
    items: list[AdminInspectorItem]
    total: int


class AdminUpdateInspectorRequest(BaseModel):
    """Edit an inspector's contact details.

    The login email is owned by Cognito and is not editable here; district
    assignment has its own endpoints.
    """
    trade_name: str = Field(min_length=2, max_length=255)
    legal_name: str = Field(min_length=2, max_length=255)
    contact_name: str = Field(min_length=2, max_length=255)
    contact_phone: str

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        if not PHONE_RE.match(v):
            raise ValueError("Enter a valid 10-digit mobile number starting with 6-9")
        return v


class AdminReassignInspectorRequest(BaseModel):
    district_id: str = Field(min_length=1, max_length=36)


class AdminSetInspectorDistrictsRequest(BaseModel):
    """Replace the inspector's assigned districts with this set."""
    district_ids: list[str] = Field(min_length=1, max_length=50)


class AdminInspectorDistrictsResponse(BaseModel):
    node_id: str
    districts: list[InspectorDistrictBrief]
