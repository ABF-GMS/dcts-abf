"""
Inspector endpoints — all require node_type = INSPECTOR.

GET  /v1/inspector/firms                 List firms (filter by status)
PATCH /v1/inspector/firms/{id}/approve   Approve a firm
PATCH /v1/inspector/firms/{id}/reject    Reject a firm with a reason
POST /v1/inspector/firms                 Create & auto-approve a firm (Option B)
"""
import logging
from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import require_roles
from models.enums import NodeStatusEnum, NodeTypeEnum, TxnStatusEnum, TxnTypeEnum
from models.node_registry import NodeRegistry
from models.batch_registry import BatchRegistry
from models.product_master import ProductMaster
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse
from schemas.firms import (
    InspectorCreateFirmRequest,
    InspectorCreateFirmResponse,
    InspectorUpdateFirmRequest,
)
from models.enums import (
    DestructionStatusEnum,
    DocVerificationStatusEnum,
    LicenseRenewalStatusEnum,
    NotificationKindEnum,
)
from models.enums import MfrFormulationStatusEnum as _MFStat
from schemas.official_orders import (
    OfficialOrderListResponse as _OOList,
    OfficialOrderResponse as _OOResp,
    OfficialOrderReviewRequest as _OOReview,
)
from services import official_order_service as _official_orders
from models.license_renewal import LicenseRenewalRequest
from schemas.inspector import (
    ApproveRequest,
    FirmListResponse,
    FirmListItem,
    FormulationCreate,
    FormulationItem,
    FormulationListResponse,
    FormulationUpdate,
    GstinReverifyResponse,
    InspectorApproveResponse,
    InspectorRejectResponse,
    RejectRequest,
)
from schemas.inventory import DestructionRequestResponse, DestructionReviewRequest
from services.inventory_service import InventoryService
from services.cognito_service import get_cognito_service
from services.gstin_service import get_gstin_service
from services.inspector_documents import assert_document_in_inspector_scope
from services.inspector_service import InspectorService
from services.s3_service import get_s3_service
from services.verification_runner import run_verifications

router = APIRouter(prefix="/inspector", tags=["Inspector"])
logger = logging.getLogger(__name__)

_inspector_dep = Depends(require_roles(NodeTypeEnum.INSPECTOR, NodeTypeEnum.ADMIN))
# The product master is state-wide, so it is not an inspector's to change even
# though the endpoints live on this router (the admin UI calls them).
_master_dep = Depends(require_roles(NodeTypeEnum.ADMIN))


@router.get(
    "/firms",
    response_model=ApiResponse[FirmListResponse],
    summary="List all firms",
)
async def list_firms(
    status_filter: NodeStatusEnum | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    sort_by: Literal[
        "trade_name",
        "node_type",
        "license_no",
        "gstin",
        "district",
        "ufid",
        "status",
        "created_at",
    ] = Query(default="created_at"),
    sort_dir: Literal["asc", "desc"] = Query(default="desc"),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    result = await svc.list_firms(
        status=status_filter,
        page=page,
        page_size=page_size,
        sort_by=sort_by,
        sort_dir=sort_dir,
        actor=inspector,
    )
    return ApiResponse.ok(result)


@router.put(
    "/firms/{node_id}",
    response_model=ApiResponse[FirmListItem],
    summary="Inspector edits a firm profile directly",
)
async def update_firm(
    node_id: str,
    body: InspectorUpdateFirmRequest,
    request: Request,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.update_firm(
            node_id=node_id,
            payload=body,
            inspector=inspector,
            ip_address=ip,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "FIRM_NOT_FOUND", "message": str(exc)})
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "FIRM_UPDATE_CONFLICT", "message": str(exc)})
    return ApiResponse.ok(result)


@router.patch(
    "/firms/{node_id}/approve",
    response_model=ApiResponse[InspectorApproveResponse],
    summary="Approve a firm",
)
async def approve_firm(
    node_id: str,
    request: Request,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.approve(node_id=node_id, inspector=inspector, ip_address=ip)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "FIRM_NOT_FOUND", "message": str(exc)})
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "INVALID_STATE", "message": str(exc)})
    return ApiResponse.ok(result)


@router.patch(
    "/firms/{node_id}/reject",
    response_model=ApiResponse[InspectorRejectResponse],
    summary="Reject a firm with a reason",
)
async def reject_firm(
    node_id: str,
    body: RejectRequest,
    request: Request,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.reject(node_id=node_id, body=body, inspector=inspector, ip_address=ip)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "FIRM_NOT_FOUND", "message": str(exc)})
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "INVALID_STATE", "message": str(exc)})
    return ApiResponse.ok(result)


@router.post(
    "/firms",
    response_model=ApiResponse[InspectorCreateFirmResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Create and auto-approve a firm (Option B)",
    description=(
        "Inspector registers a firm that applied in-person. "
        "Firm is created with status=APPROVED and UFID is assigned immediately. "
        "The initial_password is shown once — inspector hands it to the firm."
    ),
)
async def create_firm(
    body: InspectorCreateFirmRequest,
    request: Request,
    background: BackgroundTasks,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.create_firm(payload=body, inspector=inspector, ip_address=ip)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "REGISTRATION_CONFLICT", "message": str(exc)})
    except RuntimeError as exc:
        logger.exception("Inspector firm creation failed")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail={"code": "REGISTRATION_ERROR", "message": str(exc)})
    background.add_task(run_verifications, result.node_id)
    return ApiResponse.ok(result)


@router.post(
    "/firms/{node_id}/reverify-gstin",
    response_model=ApiResponse[GstinReverifyResponse],
    summary="Re-run GSTIN verification for a firm",
    description=(
        "Calls the upstream GSTIN verification service immediately and updates "
        "the firm's verification status. Returns UNAVAILABLE if the upstream is "
        "not configured — the inspector can still approve the firm manually."
    ),
)
async def reverify_gstin(
    node_id: str,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    from sqlalchemy import select as sa_select
    result = await db.execute(
        sa_select(NodeRegistry).where(NodeRegistry.node_id == node_id)
    )
    node = result.scalar_one_or_none()
    if not node:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "FIRM_NOT_FOUND", "message": f"No firm with id {node_id}"},
        )
    # District scoping — admins bypass; inspectors must own the district.
    if inspector.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, inspector.node_id)
        if node.district_id not in covered:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "OUT_OF_DISTRICT",
                        "message": "Firm is not in one of your assigned districts"},
            )

    if not node.gstin:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "NO_GSTIN",
                    "message": "This firm registered without a GSTIN "
                               "(GST-exempt establishment); nothing to re-verify."},
        )

    gstin_svc = get_gstin_service()
    verification = await gstin_svc.verify(
        gstin=node.gstin,
        declared_legal_name=node.legal_name,
    )
    node.gstin_verification_status = verification.status
    node.gstin_verification_notes = verification.notes
    db.add(node)
    await db.commit()
    await db.refresh(node)

    return ApiResponse.ok(
        GstinReverifyResponse(
            node_id=node.node_id,
            gstin=node.gstin,
            gstin_verification_status=node.gstin_verification_status,
            gstin_verification_notes=node.gstin_verification_notes,
        )
    )


@router.get(
    "/transactions",
    summary="District-scoped transaction tracking for inspectors",
)
async def inspector_transactions(
    drug_code: str | None = Query(default=None, description="Filter by molecule (product_master.drug_code)."),
    district: str | None = Query(default=None, description="Match txns where sender OR receiver is in this district."),
    firm_node_id: str | None = Query(default=None, description="Match txns where this firm is sender OR receiver."),
    txn_type: TxnTypeEnum | None = Query(default=None),
    status_filter: TxnStatusEnum | None = Query(default=None, alias="status"),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    FromNode = aliased(NodeRegistry)
    ToNode = aliased(NodeRegistry)

    base = (
        select(TransactionLog, FromNode, ToNode, ProductMaster.generic_name, BatchRegistry.batch_no)
        .join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
        .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .join(BatchRegistry, BatchRegistry.batch_id == TransactionLog.batch_id)
    )

    filters = []
    if inspector.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids

        covered = await get_inspector_district_ids(db, inspector.node_id)
        if not covered:
            return ApiResponse.ok({
                "items": [],
                "total": 0,
                "page": page,
                "page_size": page_size,
            })
        filters.append(or_(FromNode.district_id.in_(covered), ToNode.district_id.in_(covered)))

    if drug_code:
        filters.append(TransactionLog.drug_code == drug_code)
    if district:
        filters.append(or_(FromNode.district == district, ToNode.district == district))
    if firm_node_id:
        filters.append(or_(
            TransactionLog.from_node_id == firm_node_id,
            TransactionLog.to_node_id == firm_node_id,
        ))
    if txn_type is not None:
        filters.append(TransactionLog.txn_type == txn_type)
    if status_filter is not None:
        filters.append(TransactionLog.status == status_filter)
    if date_from:
        filters.append(TransactionLog.logged_at >= datetime.combine(date_from, datetime.min.time(), tzinfo=UTC))
    if date_to:
        filters.append(TransactionLog.logged_at <= datetime.combine(date_to, datetime.max.time(), tzinfo=UTC))

    if filters:
        base = base.where(*filters)

    total = (await db.execute(
        select(func.count()).select_from(base.subquery())
    )).scalar_one()

    rows = (await db.execute(
        base.order_by(desc(TransactionLog.logged_at))
        .limit(page_size)
        .offset((page - 1) * page_size)
    )).all()

    items = [
        {
            "txn_id": t.txn_id,
            "txn_type": t.txn_type.value,
            "status": t.status.value,
            "qty": int(t.qty),
            "logged_at": t.logged_at.isoformat(),
            "drug_code": t.drug_code,
            "drug_generic_name": generic_name,
            "batch_no": batch_no,
            "vehicle_no": t.vehicle_no,
            "logistics_partner": t.logistics_partner,
            "logistics_phone": t.logistics_phone,
            "payment_mode": t.payment_mode,
            "payment_reference": t.payment_reference,
            "cheque_no": t.cheque_no,
            "from_trade_name": fn.trade_name,
            "from_ufid": fn.ufid,
            "from_district": fn.district,
            "from_node_type": fn.node_type.value,
            "to_trade_name": tn.trade_name,
            "to_ufid": tn.ufid,
            "to_district": tn.district,
            "to_node_type": tn.node_type.value,
        }
        for (t, fn, tn, generic_name, batch_no) in rows
    ]
    return ApiResponse.ok({
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
    })


@router.get(
    "/formulations",
    response_model=ApiResponse[FormulationListResponse],
    summary="List all 21 notified molecules",
)
async def list_formulations(
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    result = await svc.list_formulations()
    return ApiResponse.ok(result)


@router.post(
    "/formulations",
    response_model=ApiResponse[FormulationItem],
    status_code=status.HTTP_201_CREATED,
    summary="Add a new formulation to the product master",
)
async def create_formulation(
    body: FormulationCreate,
    request: Request,
    inspector: NodeRegistry = _master_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.create_formulation(payload=body, inspector=inspector, ip_address=ip)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "DRUG_CODE_EXISTS", "message": str(exc)})
    return ApiResponse.ok(result)


@router.put(
    "/formulations/{drug_code}",
    response_model=ApiResponse[FormulationItem],
    summary="Update a formulation",
)
async def update_formulation(
    drug_code: str,
    body: FormulationUpdate,
    request: Request,
    inspector: NodeRegistry = _master_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await svc.update_formulation(drug_code=drug_code, payload=body, inspector=inspector, ip_address=ip)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "FORMULATION_NOT_FOUND", "message": str(exc)})
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "FORMULATION_CONFLICT", "message": str(exc)})
    return ApiResponse.ok(result)


@router.delete(
    "/formulations/{drug_code}",
    response_model=ApiResponse[dict],
    summary="Delete a formulation from the product master",
)
async def delete_formulation(
    drug_code: str,
    request: Request,
    inspector: NodeRegistry = _master_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InspectorService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        await svc.delete_formulation(drug_code=drug_code, inspector=inspector, ip_address=ip)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "FORMULATION_NOT_FOUND", "message": str(exc)})
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "FORMULATION_CONFLICT", "message": str(exc)})
    return ApiResponse.ok({"deleted": drug_code})


@router.get(
    "/me/districts",
    response_model=ApiResponse[dict],
    summary="Districts the calling inspector is assigned to",
)
async def get_my_districts(
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    """Drives the inspector's own district display. An admin calling this gets
    an empty set, since admins are not district-bound."""
    from models.geography_district import GeographyDistrict
    from models.inspector_district import InspectorDistrict

    if inspector.node_type != NodeTypeEnum.INSPECTOR:
        return ApiResponse.ok({"districts": [], "primary_district_id": None})

    rows = (await db.execute(
        select(InspectorDistrict.district_id, GeographyDistrict.name)
        .join(GeographyDistrict, GeographyDistrict.district_id == InspectorDistrict.district_id)
        .where(InspectorDistrict.inspector_node_id == inspector.node_id)
        .order_by(GeographyDistrict.name.asc())
    )).all()
    return ApiResponse.ok({
        "districts": [
            {
                "district_id": district_id,
                "name": name,
                "is_primary": district_id == inspector.district_id,
            }
            for district_id, name in rows
        ],
        "primary_district_id": inspector.district_id,
    })


@router.get(
    "/documents/view",
    response_model=ApiResponse[dict],
    summary="Get a short-lived CloudFront URL to view any firm document",
)
async def get_document_view_url(
    key: str,
    request: Request,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    if inspector.node_type == NodeTypeEnum.INSPECTOR:
        await assert_document_in_inspector_scope(db, inspector, key)
    s3 = get_s3_service()
    try:
        view_url = s3.generate_cloudfront_view_url(key)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIEW_URL_ERROR", "message": str(exc)},
        ) from exc
    from services.audit_service import add_audit_log
    add_audit_log(
        db, action="DOCUMENT_VIEW", category="DOCUMENT_ACCESS",
        entity_type="document", entity_id=key, actor=inspector,
        summary="Inspector viewed a firm document", request=request,
    )
    return ApiResponse.ok({"url": view_url, "expires_in": 300})


# ── Destruction requests (inspector review) ───────────────────────────────────

@router.get(
    "/destruction-requests",
    response_model=ApiResponse[list[DestructionRequestResponse]],
    summary="List all destruction requests",
)
async def list_destruction_requests(
    status_filter: DestructionStatusEnum | None = Query(default=None, alias="status"),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InventoryService(db=db)
    result = await svc.list_destruction_requests(inspector, status_filter=status_filter)
    return ApiResponse.ok(result)


@router.patch(
    "/destruction-requests/{destruction_id}/approve",
    response_model=ApiResponse[DestructionRequestResponse],
    summary="Phase 1 — approve destruction intent (PENDING → APPROVED)",
)
async def approve_destruction_phase1(
    destruction_id: str,
    body: DestructionReviewRequest,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InventoryService(db=db)
    result = await svc.approve_destruction_phase1(
        destruction_id=destruction_id,
        inspector=inspector,
        notes=body.notes,
    )
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/destruction-requests/{destruction_id}/reject",
    response_model=ApiResponse[DestructionRequestResponse],
    summary="Phase 1 — reject destruction intent (PENDING → REJECTED, terminal)",
)
async def reject_destruction_phase1(
    destruction_id: str,
    body: DestructionReviewRequest,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InventoryService(db=db)
    result = await svc.reject_destruction_phase1(
        destruction_id=destruction_id,
        inspector=inspector,
        notes=body.notes,
    )
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/destruction-requests/{destruction_id}/approve-phase2",
    response_model=ApiResponse[DestructionRequestResponse],
    summary="Phase 2 — approve destruction certificate (DOC_PENDING → COMPLETED, stock written off)",
)
async def approve_destruction_phase2(
    destruction_id: str,
    body: DestructionReviewRequest,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InventoryService(db=db)
    result = await svc.approve_destruction_phase2(
        destruction_id=destruction_id,
        inspector=inspector,
        notes=body.notes,
    )
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/destruction-requests/{destruction_id}/reject-phase2",
    response_model=ApiResponse[DestructionRequestResponse],
    summary="Phase 2 — reject destruction certificate (DOC_PENDING → DOC_REJECTED, manufacturer re-uploads)",
)
async def reject_destruction_phase2(
    destruction_id: str,
    body: DestructionReviewRequest,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    svc = InventoryService(db=db)
    result = await svc.reject_destruction_phase2(
        destruction_id=destruction_id,
        inspector=inspector,
        notes=body.notes,
    )
    await db.commit()
    return ApiResponse.ok(result)


# ── License renewals (inspector review, district-scoped) ──────────────────────

from schemas.license_renewal import (
    LicenseRenewalListResponse,
    LicenseRenewalResponse,
    LicenseRenewalReviewRequest,
)
from services.notification_service import notify
from services.verification_runner import run_verifications


def _renewal_to_response(
    renewal: LicenseRenewalRequest,
    node: NodeRegistry | None,
) -> LicenseRenewalResponse:
    base = LicenseRenewalResponse.model_validate(renewal)
    if node is not None:
        base.trade_name = node.trade_name
        base.ufid = node.ufid
    return base


@router.get(
    "/license-renewals",
    response_model=ApiResponse[LicenseRenewalListResponse],
    summary="List renewals in the inspector's district (admins see all)",
)
async def inspector_list_license_renewals(
    status_filter: LicenseRenewalStatusEnum | None = Query(default=None, alias="status"),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    from sqlalchemy import desc, select as sa_select
    stmt = (
        sa_select(LicenseRenewalRequest, NodeRegistry)
        .join(NodeRegistry, NodeRegistry.node_id == LicenseRenewalRequest.node_id)
        .order_by(desc(LicenseRenewalRequest.submitted_at))
    )
    if status_filter:
        stmt = stmt.where(LicenseRenewalRequest.status == status_filter)
    if inspector.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, inspector.node_id)
        # If the inspector has no districts assigned, return nothing rather
        # than an empty IN() (which Postgres treats as false anyway).
        stmt = stmt.where(NodeRegistry.district_id.in_(covered or {""}))
    rows = (await db.execute(stmt)).all()
    items = [_renewal_to_response(renewal, node) for renewal, node in rows]
    return ApiResponse.ok(LicenseRenewalListResponse(items=items, total=len(items)))


async def _get_renewal_in_scope(
    renewal_id: str, reviewer: NodeRegistry, db: AsyncSession
) -> tuple[LicenseRenewalRequest, NodeRegistry]:
    from sqlalchemy import select as sa_select
    renewal = (await db.execute(
        sa_select(LicenseRenewalRequest).where(LicenseRenewalRequest.renewal_id == renewal_id)
    )).scalar_one_or_none()
    if not renewal:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Renewal not found"})
    node = (await db.execute(
        sa_select(NodeRegistry).where(NodeRegistry.node_id == renewal.node_id)
    )).scalar_one()
    if reviewer.node_type == NodeTypeEnum.INSPECTOR:
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(db, reviewer.node_id)
        if node.district_id not in covered:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "OUT_OF_DISTRICT",
                        "message": "Firm is not in one of your assigned districts"},
            )
    return renewal, node


@router.patch(
    "/license-renewals/{renewal_id}/approve",
    response_model=ApiResponse[LicenseRenewalResponse],
    summary="Approve a license renewal in inspector's district",
)
async def inspector_approve_license_renewal(
    renewal_id: str,
    body: LicenseRenewalReviewRequest,
    background: BackgroundTasks,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    from datetime import UTC as _UTC, datetime as _datetime
    renewal, node = await _get_renewal_in_scope(renewal_id, inspector, db)
    if renewal.status != LicenseRenewalStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NOT_PENDING", "message": f"Renewal already {renewal.status.value}."},
        )

    node.license_no = renewal.new_license_no
    node.license_authority = renewal.new_license_authority
    node.license_validity = renewal.new_license_validity
    node.drug_license_doc = renewal.new_doc_s3_key
    node.drug_license_verification_status = DocVerificationStatusEnum.PENDING
    node.drug_license_verification_notes = None

    renewal.status = LicenseRenewalStatusEnum.APPROVED
    renewal.reviewed_by = inspector.node_id
    renewal.reviewed_at = _datetime.now(_UTC)
    renewal.review_notes = body.notes

    await notify(
        db, node_id=node.node_id,
        kind=NotificationKindEnum.RENEWAL_APPROVED,
        title="License renewal approved",
        body=f"Your drug-licence renewal to {renewal.new_license_no} (valid till {renewal.new_license_validity.isoformat()}) was approved.",
        link="/dashboard",
    )
    await db.commit()
    await db.refresh(renewal)
    await db.refresh(node)
    background.add_task(run_verifications, node.node_id)
    return ApiResponse.ok(_renewal_to_response(renewal, node))


@router.patch(
    "/license-renewals/{renewal_id}/reject",
    response_model=ApiResponse[LicenseRenewalResponse],
    summary="Reject a license renewal in inspector's district",
)
async def inspector_reject_license_renewal(
    renewal_id: str,
    body: LicenseRenewalReviewRequest,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    from datetime import UTC as _UTC, datetime as _datetime
    renewal, node = await _get_renewal_in_scope(renewal_id, inspector, db)
    if renewal.status != LicenseRenewalStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NOT_PENDING", "message": f"Renewal already {renewal.status.value}."},
        )

    renewal.status = LicenseRenewalStatusEnum.REJECTED
    renewal.reviewed_by = inspector.node_id
    renewal.reviewed_at = _datetime.now(_UTC)
    renewal.review_notes = body.notes

    await notify(
        db, node_id=renewal.node_id,
        kind=NotificationKindEnum.RENEWAL_REJECTED,
        title="License renewal rejected",
        body=(
            f"Your renewal request for licence {renewal.new_license_no} was rejected."
            + (f" Notes: {body.notes}" if body.notes else "")
            + " You may submit a new request."
        ),
        link="/dashboard",
    )
    await db.commit()
    await db.refresh(renewal)
    return ApiResponse.ok(_renewal_to_response(renewal, node))


@router.get(
    "/license-renewals/{renewal_id}/doc-url",
    summary="Inspector: short-lived CloudFront URL for a renewal doc (new or old)",
)
async def inspector_renewal_doc_url(
    renewal_id: str,
    which: Literal["new", "old"] = Query(default="new"),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    renewal, _node = await _get_renewal_in_scope(renewal_id, inspector, db)
    key = renewal.new_doc_s3_key if which == "new" else renewal.old_doc_s3_key
    if not key:
        raise HTTPException(status_code=404, detail={"code": "NO_DOC", "message": f"No {which} doc on this renewal"})
    s3 = get_s3_service()
    try:
        view_url = s3.generate_cloudfront_view_url(key)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIEW_URL_ERROR", "message": str(exc)},
        ) from exc
    return ApiResponse.ok({"url": view_url, "expires_in": 300})


# ── Molecule approvals (inspector + admin review, district-scoped) ──────────

from schemas.manufacturer_formulations import (
    MoleculeApprovalListResponse as _MAList,
    MoleculeApprovalResponse as _MAResp,
    MoleculeApprovalReviewRequest as _MAReview,
)
from services import manufacturer_formulation_service as _mfr_form


def _ma_handle(coro):
    """Small inline wrapper to consistently map service exceptions to HTTP."""
    pass  # placeholder for documentation; logic inlined below


@router.get(
    "/molecule-approvals",
    response_model=ApiResponse[_MAList],
    summary="List molecule approvals in the inspector's district (admins see all)",
)
async def inspector_list_molecule_approvals(
    status_filter: _MFStat | None = Query(default=None, alias="status"),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    return ApiResponse.ok(
        await _mfr_form.reviewer_list(db, inspector, status=status_filter)
    )


async def _do_ma_action(
    db: AsyncSession,
    inspector: NodeRegistry,
    approval_id: str,
    action: str,
    notes: str | None,
):
    fn = getattr(_mfr_form, f"reviewer_{action}")
    try:
        return await fn(db, inspector, approval_id, notes)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "OUT_OF_DISTRICT", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "INVALID_STATE", "message": str(exc)}) from exc


@router.patch(
    "/molecule-approvals/{approval_id}/approve",
    response_model=ApiResponse[_MAResp],
    summary="Approve a PENDING molecule approval",
)
async def inspector_approve_molecule_approval(
    approval_id: str,
    body: _MAReview,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    result = await _do_ma_action(db, inspector, approval_id, "approve", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/molecule-approvals/{approval_id}/reject",
    response_model=ApiResponse[_MAResp],
    summary="Reject a PENDING molecule approval",
)
async def inspector_reject_molecule_approval(
    approval_id: str,
    body: _MAReview,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    result = await _do_ma_action(db, inspector, approval_id, "reject", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/molecule-approvals/{approval_id}/suspend",
    response_model=ApiResponse[_MAResp],
    summary="Suspend an ACTIVE molecule approval",
)
async def inspector_suspend_molecule_approval(
    approval_id: str,
    body: _MAReview,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    result = await _do_ma_action(db, inspector, approval_id, "suspend", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/molecule-approvals/{approval_id}/reinstate",
    response_model=ApiResponse[_MAResp],
    summary="Reinstate a SUSPENDED molecule approval",
)
async def inspector_reinstate_molecule_approval(
    approval_id: str,
    body: _MAReview,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    result = await _do_ma_action(db, inspector, approval_id, "reinstate", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


# ── Drug authorizations (wholesaler/retailer review, district-scoped) ────────

from schemas.firm_drug_authorizations import (
    DrugAuthorizationListResponse as _DAList,
    DrugAuthorizationResponse as _DAResp,
    DrugAuthorizationReviewRequest as _DAReview,
)
from services import firm_drug_authorization_service as _drug_auth


@router.get(
    "/drug-authorizations",
    response_model=ApiResponse[_DAList],
    summary="List wholesaler/retailer drug authorizations in district (admins see all)",
)
async def inspector_list_drug_authorizations(
    status_filter: _MFStat | None = Query(default=None, alias="status"),
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    return ApiResponse.ok(
        await _drug_auth.reviewer_list(db, inspector, status=status_filter)
    )


async def _do_da_action(db, inspector, authorization_id, action, notes):
    fn = getattr(_drug_auth, f"reviewer_{action}")
    try:
        return await fn(db, inspector, authorization_id, notes)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "OUT_OF_DISTRICT", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "INVALID_STATE", "message": str(exc)}) from exc


@router.patch(
    "/drug-authorizations/groups/{license_group_id}/{action}",
    response_model=ApiResponse[_DAList],
    summary="Apply a review action to every drug in one C&F licence",
)
async def inspector_review_cf_drug_licence_group(
    license_group_id: str,
    action: str,
    body: _DAReview,
    inspector: NodeRegistry = _inspector_dep,
    db: AsyncSession = Depends(get_db),
):
    try:
        result = await _drug_auth.reviewer_group_action(
            db, inspector, license_group_id, action, body.notes,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "OUT_OF_DISTRICT", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "INVALID_STATE", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/drug-authorizations/{authorization_id}/approve",
    response_model=ApiResponse[_DAResp],
    summary="Approve a PENDING drug authorization",
)
async def inspector_approve_drug_authorization(
    authorization_id: str, body: _DAReview,
    inspector: NodeRegistry = _inspector_dep, db: AsyncSession = Depends(get_db),
):
    result = await _do_da_action(db, inspector, authorization_id, "approve", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/drug-authorizations/{authorization_id}/reject",
    response_model=ApiResponse[_DAResp],
    summary="Reject a PENDING drug authorization",
)
async def inspector_reject_drug_authorization(
    authorization_id: str, body: _DAReview,
    inspector: NodeRegistry = _inspector_dep, db: AsyncSession = Depends(get_db),
):
    result = await _do_da_action(db, inspector, authorization_id, "reject", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/drug-authorizations/{authorization_id}/suspend",
    response_model=ApiResponse[_DAResp],
    summary="Suspend an ACTIVE drug authorization",
)
async def inspector_suspend_drug_authorization(
    authorization_id: str, body: _DAReview,
    inspector: NodeRegistry = _inspector_dep, db: AsyncSession = Depends(get_db),
):
    result = await _do_da_action(db, inspector, authorization_id, "suspend", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/drug-authorizations/{authorization_id}/reinstate",
    response_model=ApiResponse[_DAResp],
    summary="Reinstate a SUSPENDED drug authorization",
)
async def inspector_reinstate_drug_authorization(
    authorization_id: str, body: _DAReview,
    inspector: NodeRegistry = _inspector_dep, db: AsyncSession = Depends(get_db),
):
    result = await _do_da_action(db, inspector, authorization_id, "reinstate", body.notes)
    await db.commit()
    return ApiResponse.ok(result)


# ── Official orders (district-scoped review) ─────────────────────────────────

@router.get(
    "/official-orders", response_model=ApiResponse[_OOList],
    summary="List official orders in district (admins see all)",
)
async def inspector_list_official_orders(
    status_filter: _MFStat | None = Query(default=None, alias="status"),
    inspector: NodeRegistry = _inspector_dep, db: AsyncSession = Depends(get_db),
):
    return ApiResponse.ok(await _official_orders.reviewer_list(db, inspector, status_filter))


@router.patch(
    "/official-orders/{order_id}/{action}", response_model=ApiResponse[_OOResp],
    summary="Approve, reject, suspend, or reinstate an official order",
)
async def inspector_review_official_order(
    order_id: str, action: str, body: _OOReview,
    inspector: NodeRegistry = _inspector_dep, db: AsyncSession = Depends(get_db),
):
    try:
        result = await _official_orders.reviewer_action(db, inspector, order_id, action, body.notes)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "OUT_OF_DISTRICT", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "INVALID_STATE", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)
