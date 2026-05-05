"""
Standard response envelope used on every endpoint.

Success:   { "success": true,  "data": {...},  "meta": { "request_id": "...", "timestamp": "..." } }
Error:     { "success": false, "error": { "code": "...", "message": "...", "field": null } }
"""
import uuid
from datetime import UTC, datetime
from typing import Any, Generic, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class Meta(BaseModel):
    request_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    timestamp: str = Field(
        default_factory=lambda: datetime.now(UTC).isoformat()
    )


class ApiResponse(BaseModel, Generic[T]):
    success: bool = True
    data: T
    meta: Meta = Field(default_factory=Meta)

    @classmethod
    def ok(cls, data: T) -> "ApiResponse[T]":
        return cls(success=True, data=data)


class ErrorDetail(BaseModel):
    code: str
    message: str
    field: str | None = None


class ErrorResponse(BaseModel):
    success: bool = False
    error: ErrorDetail
    meta: Meta = Field(default_factory=Meta)

    @classmethod
    def from_code(
        cls,
        code: str,
        message: str,
        field: str | None = None,
    ) -> "ErrorResponse":
        return cls(error=ErrorDetail(code=code, message=message, field=field))
