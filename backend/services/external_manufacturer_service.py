"""
Out-of-state manufacturers recorded by a C&F agent.

Punjab is a consuming state: most stock enters it from manufacturers that are
not registered in DCTS because they sit outside Punjab. The tracked chain
therefore starts at the Punjab C&F agent, which records the manufacturer it
received from and then registers the batch itself.

Such a manufacturer is stored as an ordinary `node_registry` row so that
batches, molecule approvals, SKUs, reports and batch genealogy all keep working
unchanged. It differs from a real firm in three ways, enforced by
`chk_node_external_manufacturer`:

  * `is_external_manufacturer` is true,
  * it has no `cognito_sub`, so it can never sign in,
  * its `state` is not Punjab.

`created_by_node_id` records the C&F agent that entered it, and is the basis
for every "may this C&F act for that manufacturer?" check.
"""
from datetime import UTC, datetime

import ulid
from fastapi import HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from models.enums import AuditActionEnum, NodeStatusEnum, NodeTypeEnum
from models.geography_district import GeographyDistrict
from models.node_registry import NodeRegistry
from schemas.external_manufacturers import (
    ExternalManufacturerCreateRequest,
    ExternalManufacturerItem,
)
from services.audit_service import add_audit_log
from services.firm_service import generate_ufid

PUNJAB = "Punjab"


def _bad(code: str, message: str, *, field: str | None = None,
         http: int = status.HTTP_400_BAD_REQUEST) -> HTTPException:
    detail: dict = {"code": code, "message": message}
    if field:
        detail["field"] = field
    return HTTPException(status_code=http, detail=detail)


def assert_is_cf_agent(node: NodeRegistry) -> None:
    if node.node_type != NodeTypeEnum.CF_AGENT:
        raise _bad(
            "ROLE_FORBIDDEN",
            "Only C&F agents can record out-of-state manufacturers.",
            http=status.HTTP_403_FORBIDDEN,
        )


def to_item(node: NodeRegistry, district_name: str | None = None) -> ExternalManufacturerItem:
    return ExternalManufacturerItem(
        node_id=node.node_id,
        ufid=node.ufid,
        trade_name=node.trade_name,
        legal_name=node.legal_name,
        license_no=node.license_no,
        license_authority=node.license_authority,
        license_validity=node.license_validity,
        address=node.address,
        district=district_name or node.district,
        district_id=node.district_id,
        state=node.state,
        pincode=node.pincode,
        contact_name=node.contact_name,
        contact_phone=node.contact_phone,
        contact_email=node.contact_email,
        gstin=node.gstin,
        created_at=node.created_at,
    )


async def resolve_external_district(
    db: AsyncSession, *, state: str, district_name: str,
) -> GeographyDistrict:
    """Find or create the district row for an out-of-state address.

    `geography_district` is seeded with Punjab only, but carries a `state`
    column precisely so it can hold others. Rows created here are inactive, so
    they never appear in the Punjab district dropdowns (which filter by state
    and active flag anyway).
    """
    name = district_name.strip()
    existing = (await db.execute(
        select(GeographyDistrict).where(
            func.lower(GeographyDistrict.state) == state.strip().lower(),
            func.lower(GeographyDistrict.name) == name.lower(),
        )
    )).scalar_one_or_none()
    if existing is not None:
        return existing

    row = GeographyDistrict(
        district_id=str(ulid.new()),
        state=state.strip(),
        name=name,
        is_active=False,
    )
    db.add(row)
    try:
        await db.flush()
    except IntegrityError as exc:  # pragma: no cover - concurrent create
        await db.rollback()
        raise _bad(
            "DUPLICATE_DISTRICT",
            f"District {name} already exists for {state}.",
            field="district",
        ) from exc
    return row


async def list_external_manufacturers(
    db: AsyncSession, cf_agent: NodeRegistry,
) -> list[ExternalManufacturerItem]:
    """Manufacturers this C&F agent has recorded, newest first."""
    assert_is_cf_agent(cf_agent)
    rows = (await db.execute(
        select(NodeRegistry, GeographyDistrict.name)
        .outerjoin(
            GeographyDistrict,
            GeographyDistrict.district_id == NodeRegistry.district_id,
        )
        .where(
            NodeRegistry.is_external_manufacturer.is_(True),
            NodeRegistry.created_by_node_id == cf_agent.node_id,
        )
        .order_by(NodeRegistry.created_at.desc())
    )).all()
    return [to_item(node, name) for node, name in rows]


async def create_external_manufacturer(
    db: AsyncSession,
    cf_agent: NodeRegistry,
    payload: ExternalManufacturerCreateRequest,
    request: Request | None = None,
) -> ExternalManufacturerItem:
    """Record an out-of-state manufacturer on behalf of a C&F agent."""
    assert_is_cf_agent(cf_agent)
    if payload.state.strip().lower() == PUNJAB.lower():
        raise _bad(
            "PUNJAB_MANUFACTURER",
            "A Punjab manufacturer registers itself in DCTS. Record only "
            "manufacturers based outside Punjab here.",
            field="state",
        )

    duplicate = await db.scalar(
        select(func.count(NodeRegistry.node_id)).where(
            NodeRegistry.is_external_manufacturer.is_(True),
            NodeRegistry.created_by_node_id == cf_agent.node_id,
            func.lower(NodeRegistry.license_no) == payload.license_no.strip().lower(),
        )
    )
    if duplicate:
        raise _bad(
            "DUPLICATE_MANUFACTURER",
            f"You have already recorded a manufacturer with licence "
            f"{payload.license_no.strip()}.",
            field="license_no",
            http=status.HTTP_409_CONFLICT,
        )

    district = await resolve_external_district(
        db, state=payload.state, district_name=payload.district,
    )
    now = datetime.now(UTC)
    node = NodeRegistry(
        node_id=str(ulid.new()),
        ufid=generate_ufid(NodeTypeEnum.MANUFACTURER),
        node_type=NodeTypeEnum.MANUFACTURER,
        # Approved on creation: the C&F agent carries the compliance
        # responsibility for what it receives, and the molecule approval is
        # still reviewed separately before any batch can be registered.
        status=NodeStatusEnum.APPROVED,
        cognito_sub=None,
        is_external_manufacturer=True,
        created_by_node_id=cf_agent.node_id,
        license_no=payload.license_no.strip(),
        license_authority=payload.license_authority.strip(),
        license_validity=payload.license_validity,
        cin=None,
        gstin=payload.gstin,
        trade_name=payload.trade_name.strip(),
        legal_name=payload.legal_name.strip(),
        address=payload.address.strip(),
        district=district.name,
        district_id=district.district_id,
        state=payload.state.strip(),
        pincode=payload.pincode.strip(),
        contact_name=payload.contact_name.strip(),
        contact_phone=payload.contact_phone.strip(),
        contact_email=str(payload.contact_email).strip().lower(),
        approved_at=now,
        approved_by=cf_agent.node_id,
    )
    db.add(node)

    add_audit_log(
        db,
        action=AuditActionEnum.CREATE,
        entity_type="node_registry",
        entity_id=node.node_id,
        actor=cf_agent,
        summary="C&F agent recorded an out-of-state manufacturer",
        new_value={
            "trade_name": node.trade_name,
            "license_no": node.license_no,
            "state": node.state,
            "district": node.district,
            "is_external_manufacturer": True,
            "created_by_node_id": cf_agent.node_id,
        },
        request=request,
    )

    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise _bad(
            "SAVE_CONFLICT",
            "This manufacturer could not be saved because it conflicts with an "
            "existing record. Nothing was saved.",
            http=status.HTTP_409_CONFLICT,
        ) from exc
    await db.refresh(node)
    return to_item(node, district.name)


async def load_acting_manufacturer(
    db: AsyncSession, cf_agent: NodeRegistry, mfr_node_id: str,
) -> NodeRegistry:
    """Return the external manufacturer this C&F may act for, or raise.

    This is the single authorisation point for every "on behalf of" operation:
    molecule approvals, SKUs and batch registration.
    """
    assert_is_cf_agent(cf_agent)
    node = await db.get(NodeRegistry, mfr_node_id)
    if node is None or not node.is_external_manufacturer:
        raise _bad(
            "UNKNOWN_MANUFACTURER",
            "That manufacturer is not one you have recorded. Add it under "
            "Create inventory first.",
            field="mfr_node_id",
            http=status.HTTP_404_NOT_FOUND,
        )
    if node.created_by_node_id != cf_agent.node_id:
        # Deliberately unnamed: the trade name here belongs to another firm's
        # supplier, and the caller has no claim to it. The code still
        # separates "not yours" from "no such manufacturer" for the UI.
        raise _bad(
            "MANUFACTURER_FORBIDDEN",
            "That manufacturer was recorded by another firm, so you cannot "
            "create inventory for it.",
            field="mfr_node_id",
            http=status.HTTP_403_FORBIDDEN,
        )
    return node
