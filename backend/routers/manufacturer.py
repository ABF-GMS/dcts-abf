"""
Manufacturer endpoints.

POST /v1/manufacturer/cf-agents        Create a C&F agent (pending inspector approval)
GET  /v1/manufacturer/cf-agents        List own C&F agents
"""
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import require_roles
from models.enums import NodeStatusEnum, NodeTypeEnum
from models.node_registry import NodeRegistry
from schemas.common import ApiResponse
from schemas.manufacturer import (
    CfAgentCreateRequest,
    CfAgentCreateResponse,
    CfAgentListResponse,
)
from services.cognito_service import get_cognito_service
from services.manufacturer_service import ManufacturerService
from services.verification_runner import run_verifications

router = APIRouter(prefix="/manufacturer", tags=["Manufacturer"])
logger = logging.getLogger(__name__)

_manufacturer_dep = Depends(require_roles(NodeTypeEnum.MANUFACTURER))


@router.post(
    "/cf-agents",
    response_model=ApiResponse[CfAgentCreateResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Register a C&F agent (pending inspector approval)",
    description=(
        "Manufacturer creates a C&F agent on their behalf. "
        "The agent is registered as PENDING — the inspector must approve before "
        "the agent can log in and transact. "
        "The temp_password in the response is shown exactly once; "
        "the manufacturer must hand it to the agent."
    ),
)
async def create_cf_agent(
    body: CfAgentCreateRequest,
    request: Request,
    background: BackgroundTasks,
    manufacturer: NodeRegistry = _manufacturer_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = ManufacturerService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.create_cf_agent(
            payload=body, manufacturer=manufacturer, ip_address=ip
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "REGISTRATION_CONFLICT", "message": str(exc)},
        )
    except RuntimeError as exc:
        logger.exception("C&F agent creation failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "REGISTRATION_ERROR", "message": str(exc)},
        )
    background.add_task(run_verifications, result.node_id)
    return ApiResponse.ok(result)


@router.get(
    "/cf-agents",
    response_model=ApiResponse[CfAgentListResponse],
    summary="List C&F agents created by this manufacturer",
)
async def list_cf_agents(
    status_filter: NodeStatusEnum | None = Query(default=None, alias="status"),
    manufacturer: NodeRegistry = _manufacturer_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = ManufacturerService(db=db, cognito=get_cognito_service())
    result = await svc.list_cf_agents(manufacturer=manufacturer, status_filter=status_filter)
    return ApiResponse.ok(result)
