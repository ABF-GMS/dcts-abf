"""
Schemas for out-of-state manufacturers recorded by a C&F agent.

The address is deliberately free-form for the district: `geography_district`
is seeded with Punjab only, so an out-of-state district is created on demand
from the state plus the district name.
"""
import re
from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel, EmailStr, Field, field_validator

PHONE_RE = re.compile(r"^[6-9][0-9]{9}$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$")


class ExternalManufacturerCreateRequest(BaseModel):
    """A C&F agent records the out-of-Punjab manufacturer it buys from."""

    trade_name: str = Field(min_length=2, max_length=255)
    legal_name: str = Field(min_length=2, max_length=255)

    license_no: str = Field(min_length=2, max_length=100,
                            description="Manufacturing licence number")
    license_authority: str = Field(min_length=2, max_length=255)
    license_validity: date

    address: str = Field(min_length=4)
    district: str = Field(min_length=2, max_length=150,
                          description="District name as printed on the licence")
    state: str = Field(min_length=2, max_length=100,
                       description="Must be a state other than Punjab")
    pincode: str = Field(min_length=6, max_length=6)

    contact_name: str = Field(min_length=2, max_length=255)
    contact_phone: str
    contact_email: EmailStr

    gstin: Optional[str] = Field(default=None, max_length=15)

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        if not PHONE_RE.match(v.strip()):
            raise ValueError("Enter a valid 10-digit mobile number starting with 6-9")
        return v.strip()

    @field_validator("pincode")
    @classmethod
    def validate_pincode(cls, v: str) -> str:
        if not v.strip().isdigit():
            raise ValueError("Pincode must be 6 digits")
        return v.strip()

    @field_validator("gstin")
    @classmethod
    def validate_gstin(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not v.strip():
            return None
        value = v.strip().upper()
        if not GSTIN_RE.match(value):
            raise ValueError("Enter a valid 15-character GSTIN")
        return value

    @field_validator("license_validity")
    @classmethod
    def validate_validity(cls, v: date) -> date:
        if v <= date.today():
            raise ValueError("The manufacturing licence has already expired")
        return v


class ExternalManufacturerItem(BaseModel):
    node_id: str
    ufid: Optional[str] = None
    trade_name: str
    legal_name: str
    license_no: str
    license_authority: str
    license_validity: date
    address: str
    district: str
    district_id: str
    state: str
    pincode: str
    contact_name: str
    contact_phone: str
    contact_email: str
    gstin: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ExternalManufacturerListResponse(BaseModel):
    items: list[ExternalManufacturerItem]
    total: int
