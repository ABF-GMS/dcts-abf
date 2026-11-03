"""
Geography master.

Public:
    GET    /v1/geography/districts          List active districts (used by future
                                            retailer/end-agent sign-up forms).

Admin:
    GET    /v1/admin/geography/districts    List all (including inactive).
    POST   /v1/admin/geography/districts    Add a new district.
    PATCH  /v1/admin/geography/districts/{id}   Rename or toggle active.
    DELETE /v1/admin/geography/districts/{id}   Hard delete (no FK dependants yet).
"""
import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import asc, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import require_roles
from models.enums import NodeTypeEnum
from models.geography_district import GeographyDistrict
from models.node_registry import NodeRegistry
from schemas.common import ApiResponse
from schemas.geography import (
    DistrictCreateRequest,
    DistrictListResponse,
    DistrictResponse,
    DistrictUpdateRequest,
)

logger = logging.getLogger(__name__)

public_router = APIRouter(prefix="/geography", tags=["Geography"])
admin_router = APIRouter(prefix="/admin/geography", tags=["Admin / Geography"])

# The district master defines an inspector's own scope, so only an admin may
# create, rename, deactivate or delete a district.
_admin_dep = Depends(require_roles(NodeTypeEnum.ADMIN))


# ── Public ────────────────────────────────────────────────────────────────────


@public_router.get(
    "/districts",
    response_model=ApiResponse[DistrictListResponse],
    summary="List active districts (public — used by sign-up dropdowns)",
)
async def list_active_districts(
    state: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(GeographyDistrict)
        .where(GeographyDistrict.is_active.is_(True))
        .order_by(asc(GeographyDistrict.state), asc(GeographyDistrict.name))
    )
    if state:
        stmt = stmt.where(GeographyDistrict.state == state)

    rows = (await db.execute(stmt)).scalars().all()
    items = [DistrictResponse.model_validate(r) for r in rows]
    return ApiResponse.ok(DistrictListResponse(items=items, total=len(items)))


# ── Admin ─────────────────────────────────────────────────────────────────────


@admin_router.get(
    "/districts",
    response_model=ApiResponse[DistrictListResponse],
    summary="List all districts (active + inactive)",
)
async def admin_list_districts(
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(
        select(GeographyDistrict).order_by(
            asc(GeographyDistrict.state),
            asc(GeographyDistrict.name),
        )
    )).scalars().all()
    items = [DistrictResponse.model_validate(r) for r in rows]
    return ApiResponse.ok(DistrictListResponse(items=items, total=len(items)))


@admin_router.post(
    "/districts",
    response_model=ApiResponse[DistrictResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Add a new district",
)
async def admin_create_district(
    body: DistrictCreateRequest,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    district = GeographyDistrict(
        district_id=str(uuid.uuid4()),
        state=body.state.strip(),
        name=body.name.strip(),
        is_active=True,
    )
    db.add(district)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "DUPLICATE_DISTRICT",
                "message": f"{body.state} → {body.name} already exists.",
            },
        )
    await db.refresh(district)
    return ApiResponse.ok(DistrictResponse.model_validate(district))


@admin_router.patch(
    "/districts/{district_id}",
    response_model=ApiResponse[DistrictResponse],
    summary="Rename a district or toggle its active flag",
)
async def admin_update_district(
    district_id: str,
    body: DistrictUpdateRequest,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    district = (await db.execute(
        select(GeographyDistrict).where(GeographyDistrict.district_id == district_id)
    )).scalar_one_or_none()
    if not district:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "District not found"},
        )

    if body.name is not None:
        district.name = body.name.strip()
    if body.is_active is not None:
        district.is_active = body.is_active

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "DUPLICATE_DISTRICT",
                "message": "Another district already has that name in this state.",
            },
        )
    await db.refresh(district)
    return ApiResponse.ok(DistrictResponse.model_validate(district))


@admin_router.delete(
    "/districts/{district_id}",
    summary="Delete a district",
)
async def admin_delete_district(
    district_id: str,
    admin: NodeRegistry = _admin_dep,
    db: AsyncSession = Depends(get_db),
):
    district = (await db.execute(
        select(GeographyDistrict).where(GeographyDistrict.district_id == district_id)
    )).scalar_one_or_none()
    if not district:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "District not found"},
        )
    await db.delete(district)
    await db.commit()
    return ApiResponse.ok({"district_id": district_id, "deleted": True})
