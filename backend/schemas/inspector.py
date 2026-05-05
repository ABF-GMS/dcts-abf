from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel

from models.enums import NodeStatusEnum, NodeTypeEnum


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
    xln_id: str | None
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
