"""Automatic request-level auditing for every state-changing API call."""
import uuid

from fastapi import Request

from services.audit_service import audit_request


MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


async def audit_trail_middleware(request: Request, call_next):
    request.state.request_id = str(uuid.uuid4())
    response = await call_next(request)
    response.headers["X-Request-ID"] = request.state.request_id

    if request.method in MUTATING_METHODS and request.url.path.startswith("/v1/"):
        await audit_request(request, response.status_code)
    return response
