from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class DistrictResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    district_id: str
    state: str
    name: str
    is_active: bool
    created_at: datetime


class DistrictListResponse(BaseModel):
    items: list[DistrictResponse]
    total: int


class DistrictCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    state: str = Field(default="Punjab", min_length=2, max_length=100)


class DistrictUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=150)
    is_active: Optional[bool] = None
