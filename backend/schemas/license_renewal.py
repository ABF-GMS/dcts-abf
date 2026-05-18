from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

from models.enums import LicenseRenewalStatusEnum


class LicenseRenewalSubmitRequest(BaseModel):
    """Firm submits a renewal. License number/authority/expiry can all change."""
    new_license_no: str = Field(min_length=3, max_length=100)
    new_license_authority: str = Field(min_length=2, max_length=255)
    new_license_validity: date
    new_doc_s3_key: str = Field(min_length=1)


class LicenseRenewalReviewRequest(BaseModel):
    """Admin approve/reject — optional reviewer notes."""
    notes: Optional[str] = Field(default=None, max_length=2000)


class LicenseRenewalResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    renewal_id: str
    node_id: str
    # Identifying info denormalized for admin queue display
    trade_name: Optional[str] = None
    ufid: Optional[str] = None

    new_license_no: str
    new_license_authority: str
    new_license_validity: date
    new_doc_s3_key: str

    old_license_no: str
    old_license_authority: str
    old_license_validity: date
    old_doc_s3_key: Optional[str] = None

    status: LicenseRenewalStatusEnum
    submitted_at: datetime
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_notes: Optional[str] = None


class LicenseRenewalListResponse(BaseModel):
    items: list[LicenseRenewalResponse]
    total: int
