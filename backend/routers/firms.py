"""
Firm onboarding endpoints.

POST /v1/firms/register                  Register a new Manufacturer or C&F Agent
GET  /v1/firms/me                        Get own firm profile + current status
POST /v1/firms/documents/upload-url      Get a presigned S3 PUT URL for document upload
"""
import logging
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import get_current_node
from models.enums import GstinVerificationStatusEnum, LicenseRenewalStatusEnum
from models.license_renewal import LicenseRenewalRequest
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse
from schemas.firms import (
    FirmProfileResponse,
    FirmRegisterRequest,
    FirmRegisterResponse,
    FirmReapplyRequest,
    FirmReapplyResponse,
    GstinCheckResponse,
    PresignedUrlRequest,
    PresignedUrlResponse,
)
from schemas.license_renewal import (
    LicenseRenewalListResponse,
    LicenseRenewalResponse,
    LicenseRenewalSubmitRequest,
)
from services.cognito_service import get_cognito_service
from services.firm_service import FirmService
from services.gstin_service import get_gstin_service
from services.s3_service import get_s3_service
from services.verification_runner import run_verifications

router = APIRouter(prefix="/firms", tags=["Firm Onboarding"])
logger = logging.getLogger(__name__)


@router.post(
    "/register",
    response_model=ApiResponse[FirmRegisterResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Register a new firm",
    description=(
        "Submit a registration form for a Manufacturer or C&F Agent. "
        "The firm is created with status=PENDING and awaits Inspector approval. "
        "A Cognito account is created immediately so the firm can sign in "
        "and check their application status."
    ),
)
async def register_firm(
    body: FirmRegisterRequest,
    request: Request,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    service = FirmService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"

    try:
        result = await service.register(payload=body, ip_address=ip)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "REGISTRATION_CONFLICT", "message": str(exc)},
        ) from exc
    except RuntimeError as exc:
        logger.exception("Firm registration failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "REGISTRATION_ERROR", "message": str(exc)},
        ) from exc

    # Kick off async verification — runs after the response is sent.
    background.add_task(run_verifications, result.node_id)
    return ApiResponse.ok(result)


@router.get(
    "/me",
    response_model=ApiResponse[FirmProfileResponse],
    summary="Get own firm profile",
    description=(
        "Returns the authenticated firm's profile and current registration status. "
        "Useful for the onboarding UI to show PENDING / APPROVED / REJECTED state."
    ),
)
async def get_my_firm(
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    service = FirmService(db=db, cognito=get_cognito_service())
    full = await service.get_with_licenses(node.node_id)
    return ApiResponse.ok(FirmProfileResponse.model_validate(full or node))


@router.get(
    "/me/recent-transactions",
    summary="Last N transactions involving the caller (as sender or receiver)",
)
async def my_recent_transactions(
    limit: int = Query(default=5, ge=1, le=50),
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    FromNode = aliased(NodeRegistry)
    ToNode = aliased(NodeRegistry)
    rows = (await db.execute(
        select(
            TransactionLog.txn_id,
            TransactionLog.txn_type,
            TransactionLog.status,
            TransactionLog.qty,
            TransactionLog.logged_at,
            FromNode.trade_name.label("from_trade_name"),
            FromNode.ufid.label("from_ufid"),
            ToNode.trade_name.label("to_trade_name"),
            ToNode.ufid.label("to_ufid"),
            ProductMaster.generic_name.label("drug_generic_name"),
        )
        .join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
        .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
        .join(ProductMaster, ProductMaster.drug_code == TransactionLog.drug_code)
        .where(or_(
            TransactionLog.from_node_id == node.node_id,
            TransactionLog.to_node_id == node.node_id,
        ))
        .order_by(desc(TransactionLog.logged_at))
        .limit(limit)
    )).all()
    items = [
        {
            "txn_id": r.txn_id,
            "txn_type": r.txn_type.value,
            "status": r.status.value,
            "qty": int(r.qty),
            "logged_at": r.logged_at.isoformat(),
            "from_trade_name": r.from_trade_name,
            "from_ufid": r.from_ufid,
            "to_trade_name": r.to_trade_name,
            "to_ufid": r.to_ufid,
            "drug_generic_name": r.drug_generic_name,
        }
        for r in rows
    ]
    return ApiResponse.ok({"items": items})


@router.put(
    "/reapply",
    response_model=ApiResponse[FirmReapplyResponse],
    summary="Reapply after rejection",
    description=(
        "Firm updates their details and resubmits after a rejection. "
        "Only allowed when current status is REJECTED. "
        "Resets status to PENDING and clears the rejection reason."
    ),
)
async def reapply(
    body: FirmReapplyRequest,
    request: Request,
    background: BackgroundTasks,
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    service = FirmService(db=db, cognito=get_cognito_service())
    ip = request.client.host if request.client else "unknown"
    try:
        result = await service.reapply(payload=body, node=node, ip_address=ip)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "REAPPLY_ERROR", "message": str(exc)},
        ) from exc
    background.add_task(run_verifications, result.node_id)
    return ApiResponse.ok(result)


@router.post(
    "/documents/upload-url",
    response_model=ApiResponse[PresignedUrlResponse],
    summary="Get presigned S3 upload URL",
    description=(
        "Returns a presigned PUT URL so the frontend can upload a document "
        "directly to S3. Upload the file, then pass the returned s3_key "
        "in the firm registration request body."
    ),
)
async def get_document_upload_url(body: PresignedUrlRequest):
    s3 = get_s3_service()
    try:
        upload_url, s3_key = s3.generate_presigned_upload_url(
            doc_type=body.doc_type,
            filename=body.filename,
            content_type=body.content_type,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "INVALID_FILE_TYPE", "message": str(exc)},
        ) from exc
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "UPLOAD_URL_ERROR", "message": str(exc)},
        ) from exc

    return ApiResponse.ok(
        PresignedUrlResponse(
            upload_url=upload_url,
            s3_key=s3_key,
            expires_in=900,
        )
    )


@router.get(
    "/documents/view",
    response_model=ApiResponse[dict],
    summary="Get a short-lived CloudFront URL to view a document",
)
async def get_document_view_url(
    key: str,
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    # Firm can only view their own documents
    service = FirmService(db=db, cognito=get_cognito_service())
    full = await service.get_with_licenses(node.node_id)
    owned_keys: set[str] = {
        k for k in (node.drug_license_doc, node.gst_cert_doc) if k
    }
    if full:
        owned_keys.update(lic.doc_s3_key for lic in full.additional_licenses)
    # Renewal docs submitted by this firm (pending or historical)
    renewal_doc_rows = (await db.execute(
        select(
            LicenseRenewalRequest.new_doc_s3_key,
            LicenseRenewalRequest.old_doc_s3_key,
        ).where(LicenseRenewalRequest.node_id == node.node_id)
    )).all()
    for row in renewal_doc_rows:
        if row.new_doc_s3_key:
            owned_keys.add(row.new_doc_s3_key)
        if row.old_doc_s3_key:
            owned_keys.add(row.old_doc_s3_key)
    if key not in owned_keys:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "FORBIDDEN", "message": "You can only view your own documents"},
        )
    s3 = get_s3_service()
    try:
        view_url = s3.generate_cloudfront_view_url(key)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIEW_URL_ERROR", "message": str(exc)},
        ) from exc
    return ApiResponse.ok({"url": view_url, "expires_in": 300})


@router.get(
    "/gstin-check",
    response_model=ApiResponse[GstinCheckResponse],
    summary="Inline GSTIN verification (no auth required)",
    description=(
        "Called from the registration form to give real-time feedback. "
        "Returns UNAVAILABLE if the upstream GSP is not configured — never blocks the form."
    ),
)
async def gstin_check(
    gstin: str = Query(min_length=15, max_length=15),
    legal_name: str = Query(min_length=1),
):
    svc = get_gstin_service()
    result = await svc.verify(gstin=gstin, declared_legal_name=legal_name)
    registered_name = result.legal_name or result.trade_name
    return ApiResponse.ok(
        GstinCheckResponse(
            status=result.status,
            registered_name=registered_name,
            notes=result.notes,
        )
    )


# ── License renewal (firm side) ────────────────────────────────────────────────


@router.post(
    "/me/license-renewals",
    response_model=ApiResponse[LicenseRenewalResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Submit a drug-license renewal for admin review",
)
async def submit_license_renewal(
    body: LicenseRenewalSubmitRequest,
    request: Request,
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    if node.status.value != "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "FIRM_NOT_APPROVED", "message": "Only approved firms can renew their license."},
        )

    # Block double-submission while one is pending
    pending = (await db.execute(
        select(LicenseRenewalRequest).where(
            LicenseRenewalRequest.node_id == node.node_id,
            LicenseRenewalRequest.status == LicenseRenewalStatusEnum.PENDING,
        )
    )).scalar_one_or_none()
    if pending:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "RENEWAL_PENDING",
                "message": "A license renewal is already awaiting admin review.",
            },
        )

    renewal = LicenseRenewalRequest(
        renewal_id=str(uuid.uuid4()),
        node_id=node.node_id,
        new_license_no=body.new_license_no,
        new_license_authority=body.new_license_authority,
        new_license_validity=body.new_license_validity,
        new_doc_s3_key=body.new_doc_s3_key,
        old_license_no=node.license_no,
        old_license_authority=node.license_authority,
        old_license_validity=node.license_validity,
        old_doc_s3_key=node.drug_license_doc,
        status=LicenseRenewalStatusEnum.PENDING,
        submitted_at=datetime.now(timezone.utc),
        submitted_ip=request.client.host if request.client else "unknown",
    )
    db.add(renewal)
    await db.commit()
    await db.refresh(renewal)

    return ApiResponse.ok(LicenseRenewalResponse.model_validate(renewal))


@router.get(
    "/me/license-renewals",
    response_model=ApiResponse[LicenseRenewalListResponse],
    summary="List own license renewals (most recent first)",
)
async def list_my_license_renewals(
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(
        select(LicenseRenewalRequest)
        .where(LicenseRenewalRequest.node_id == node.node_id)
        .order_by(desc(LicenseRenewalRequest.submitted_at))
    )).scalars().all()

    items = [LicenseRenewalResponse.model_validate(r) for r in rows]
    return ApiResponse.ok(LicenseRenewalListResponse(items=items, total=len(items)))


@router.patch(
    "/me/license-renewals/{renewal_id}/cancel",
    response_model=ApiResponse[LicenseRenewalResponse],
    summary="Cancel an own PENDING renewal",
)
async def cancel_my_license_renewal(
    renewal_id: str,
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    renewal = (await db.execute(
        select(LicenseRenewalRequest).where(
            LicenseRenewalRequest.renewal_id == renewal_id,
            LicenseRenewalRequest.node_id == node.node_id,
        )
    )).scalar_one_or_none()
    if not renewal:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Renewal not found"})
    if renewal.status != LicenseRenewalStatusEnum.PENDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NOT_PENDING", "message": "Only PENDING renewals can be cancelled."},
        )
    renewal.status = LicenseRenewalStatusEnum.CANCELLED
    renewal.reviewed_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(renewal)
    return ApiResponse.ok(LicenseRenewalResponse.model_validate(renewal))
