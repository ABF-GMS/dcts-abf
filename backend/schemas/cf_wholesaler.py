"""Schemas for the C&F ↔ Wholesaler partnership endpoints."""
from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

from models.enums import CfWholesalerLinkStatusEnum


class CreateLinkRequest(BaseModel):
    """Initiate a request to link with a counterparty firm.

    The caller's role determines which side they are. A C&F passes a
    wholesaler's node_id; a Wholesaler passes a C&F's node_id.
    """
    counterparty_node_id: str = Field(min_length=1, max_length=50)


class RejectLinkRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


class WholesalerLinkResponse(BaseModel):
    link_id: str
    status: CfWholesalerLinkStatusEnum
    direction: Literal["incoming", "outgoing"]
    """Whose action it currently awaits — 'incoming' = counterparty initiated,
    you should accept/reject; 'outgoing' = you initiated, awaiting them."""

    counterparty_node_id: str
    counterparty_ufid: Optional[str] = None
    counterparty_trade_name: str
    counterparty_legal_name: str
    counterparty_district: str

    requested_at: datetime
    responded_at: Optional[datetime] = None
    response_note: Optional[str] = None

    model_config = {"from_attributes": True}


class WholesalerLinkListResponse(BaseModel):
    items: list[WholesalerLinkResponse]
    total: int
