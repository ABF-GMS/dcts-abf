"""
C&F ↔ Wholesaler partnership endpoints.

The same set of endpoints is used by both sides of the link — the
caller's node_type determines which column they own:

  GET    /v1/firms/me/wholesaler-links?status=PENDING|APPROVED|REJECTED
  POST   /v1/firms/me/wholesaler-links            initiate a request
  POST   /v1/firms/me/wholesaler-links/{id}/accept
  POST   /v1/firms/me/wholesaler-links/{id}/reject
  DELETE /v1/firms/me/wholesaler-links/{id}       withdraw or unlink
"""
import logging
from datetime import UTC, datetime
from typing import Optional

import ulid
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import require_approved
from models.cf_wholesaler_link import CfWholesalerLink
from models.enums import (
    CfWholesalerLinkStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
)
from models.node_registry import NodeRegistry
from schemas.cf_wholesaler import (
    CreateLinkRequest,
    RejectLinkRequest,
    WholesalerLinkListResponse,
    WholesalerLinkResponse,
)
from schemas.common import ApiResponse

router = APIRouter(prefix="/firms/me/wholesaler-links", tags=["C&F ↔ Wholesaler"])
logger = logging.getLogger(__name__)


def _other_role(node_type: NodeTypeEnum) -> NodeTypeEnum:
    return NodeTypeEnum.WHOLESALER if node_type == NodeTypeEnum.CF_AGENT else NodeTypeEnum.CF_AGENT


def _ensure_party(node: NodeRegistry) -> None:
    if node.node_type not in (NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ROLE_FORBIDDEN",
                "message": "Only C&F agents and wholesalers can manage partnership links.",
            },
        )


def _serialise(link: CfWholesalerLink, caller: NodeRegistry, other: NodeRegistry) -> WholesalerLinkResponse:
    incoming = link.requested_by_node_id != caller.node_id
    return WholesalerLinkResponse(
        link_id=link.link_id,
        status=link.status,
        direction="incoming" if incoming else "outgoing",
        counterparty_node_id=other.node_id,
        counterparty_ufid=other.ufid,
        counterparty_trade_name=other.trade_name,
        counterparty_legal_name=other.legal_name,
        counterparty_district=other.district,
        requested_at=link.requested_at,
        responded_at=link.responded_at,
        response_note=link.response_note,
    )


async def _load_link(
    db: AsyncSession, link_id: str, caller: NodeRegistry
) -> tuple[CfWholesalerLink, NodeRegistry]:
    """Fetch the link and counterparty, ensuring the caller is on the row."""
    link = (await db.execute(
        select(CfWholesalerLink).where(CfWholesalerLink.link_id == link_id)
    )).scalar_one_or_none()
    if link is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "LINK_NOT_FOUND", "message": "No such partnership link"},
        )
    if caller.node_type == NodeTypeEnum.CF_AGENT:
        if link.cf_node_id != caller.node_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "LINK_FORBIDDEN", "message": "This link is not yours"},
            )
        other_id = link.wholesaler_node_id
    else:
        if link.wholesaler_node_id != caller.node_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "LINK_FORBIDDEN", "message": "This link is not yours"},
            )
        other_id = link.cf_node_id
    other = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == other_id)
    )).scalar_one()
    return link, other


# ── List ──────────────────────────────────────────────────────────────────────

@router.get(
    "",
    response_model=ApiResponse[WholesalerLinkListResponse],
    summary="List partnership links for the calling firm",
)
async def list_links(
    status_filter: Optional[CfWholesalerLinkStatusEnum] = Query(default=None, alias="status"),
    direction: Optional[str] = Query(default=None, pattern="^(incoming|outgoing)$"),
    db: AsyncSession = Depends(get_db),
    me: NodeRegistry = Depends(require_approved),
):
    _ensure_party(me)

    if me.node_type == NodeTypeEnum.CF_AGENT:
        own_col = CfWholesalerLink.cf_node_id
        other_col = CfWholesalerLink.wholesaler_node_id
    else:
        own_col = CfWholesalerLink.wholesaler_node_id
        other_col = CfWholesalerLink.cf_node_id

    stmt = (
        select(CfWholesalerLink, NodeRegistry)
        .join(NodeRegistry, NodeRegistry.node_id == other_col)
        .where(own_col == me.node_id)
        .order_by(CfWholesalerLink.requested_at.desc())
    )
    if status_filter is not None:
        stmt = stmt.where(CfWholesalerLink.status == status_filter)
    rows = (await db.execute(stmt)).all()

    items = [_serialise(link, me, other) for link, other in rows]
    if direction:
        items = [i for i in items if i.direction == direction]

    return ApiResponse.ok(WholesalerLinkListResponse(items=items, total=len(items)))


# ── Create (initiate) ─────────────────────────────────────────────────────────

@router.post(
    "",
    response_model=ApiResponse[WholesalerLinkResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Request a partnership link with a counterparty firm",
)
async def create_link(
    body: CreateLinkRequest,
    db: AsyncSession = Depends(get_db),
    me: NodeRegistry = Depends(require_approved),
):
    _ensure_party(me)

    other = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_id == body.counterparty_node_id)
    )).scalar_one_or_none()
    if other is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "COUNTERPARTY_NOT_FOUND", "message": "Firm not found"},
        )
    expected = _other_role(me.node_type)
    if other.node_type != expected:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "COUNTERPARTY_WRONG_ROLE",
                "message": f"Expected a {expected.value} but got {other.node_type.value}",
            },
        )
    if other.status != NodeStatusEnum.APPROVED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "COUNTERPARTY_NOT_APPROVED",
                "message": "Counterparty firm is not yet approved.",
            },
        )

    cf_node_id = me.node_id if me.node_type == NodeTypeEnum.CF_AGENT else other.node_id
    wholesaler_node_id = (
        me.node_id if me.node_type == NodeTypeEnum.WHOLESALER else other.node_id
    )

    # If a row already exists for this pair, surface a useful error.
    existing = (await db.execute(
        select(CfWholesalerLink).where(
            CfWholesalerLink.cf_node_id == cf_node_id,
            CfWholesalerLink.wholesaler_node_id == wholesaler_node_id,
        )
    )).scalar_one_or_none()
    if existing is not None:
        if existing.status == CfWholesalerLinkStatusEnum.APPROVED:
            code, message = "LINK_ALREADY_APPROVED", "You're already linked with this firm."
        elif existing.status == CfWholesalerLinkStatusEnum.PENDING:
            code, message = "LINK_ALREADY_PENDING", "A request is already pending with this firm."
        else:
            code, message = "LINK_PREVIOUSLY_REJECTED", (
                "A previous request was rejected. Remove it first to send a new one."
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": code, "message": message},
        )

    link = CfWholesalerLink(
        link_id=str(ulid.new()),
        cf_node_id=cf_node_id,
        wholesaler_node_id=wholesaler_node_id,
        status=CfWholesalerLinkStatusEnum.PENDING,
        requested_by_node_id=me.node_id,
        requested_at=datetime.now(UTC),
    )
    db.add(link)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "LINK_ALREADY_EXISTS", "message": "Link already exists"},
        ) from exc

    await db.commit()
    await db.refresh(link)
    return ApiResponse.ok(_serialise(link, me, other))


# ── Accept ────────────────────────────────────────────────────────────────────

@router.post(
    "/{link_id}/accept",
    response_model=ApiResponse[WholesalerLinkResponse],
    summary="Accept an incoming partnership request",
)
async def accept_link(
    link_id: str,
    db: AsyncSession = Depends(get_db),
    me: NodeRegistry = Depends(require_approved),
):
    _ensure_party(me)
    link, other = await _load_link(db, link_id, me)

    if link.status != CfWholesalerLinkStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "LINK_NOT_PENDING",
                    "message": f"Link is already {link.status.value}"},
        )
    if link.requested_by_node_id == me.node_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "LINK_OWN_REQUEST",
                    "message": "You can't accept your own request — wait for the counterparty."},
        )

    link.status = CfWholesalerLinkStatusEnum.APPROVED
    link.responded_at = datetime.now(UTC)
    link.response_note = None
    await db.commit()
    await db.refresh(link)
    return ApiResponse.ok(_serialise(link, me, other))


# ── Reject ────────────────────────────────────────────────────────────────────

@router.post(
    "/{link_id}/reject",
    response_model=ApiResponse[WholesalerLinkResponse],
    summary="Reject an incoming partnership request",
)
async def reject_link(
    link_id: str,
    body: RejectLinkRequest,
    db: AsyncSession = Depends(get_db),
    me: NodeRegistry = Depends(require_approved),
):
    _ensure_party(me)
    link, other = await _load_link(db, link_id, me)

    if link.status != CfWholesalerLinkStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "LINK_NOT_PENDING",
                    "message": f"Link is already {link.status.value}"},
        )
    if link.requested_by_node_id == me.node_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "LINK_OWN_REQUEST",
                    "message": "You can't reject your own request — withdraw it instead."},
        )

    link.status = CfWholesalerLinkStatusEnum.REJECTED
    link.responded_at = datetime.now(UTC)
    link.response_note = (body.note or "").strip() or None
    await db.commit()
    await db.refresh(link)
    return ApiResponse.ok(_serialise(link, me, other))


# ── Delete (withdraw / unlink) ────────────────────────────────────────────────

@router.delete(
    "/{link_id}",
    response_model=ApiResponse[dict],
    summary="Withdraw a pending request, or unlink an approved partnership",
)
async def delete_link(
    link_id: str,
    db: AsyncSession = Depends(get_db),
    me: NodeRegistry = Depends(require_approved),
):
    _ensure_party(me)
    link, _other = await _load_link(db, link_id, me)
    await db.delete(link)
    await db.commit()
    return ApiResponse.ok({"message": "Removed"})


# (or_ stays imported for future filters; pylint shut-up)
_ = or_
