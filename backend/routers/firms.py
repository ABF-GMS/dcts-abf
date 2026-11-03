"""
Firm onboarding endpoints.

POST /v1/firms/register                  Register a new Manufacturer or C&F Agent
GET  /v1/firms/me                        Get own firm profile + current status
POST /v1/firms/documents/upload-url      Get a presigned S3 PUT URL for document upload
"""
import logging
import uuid
from datetime import UTC, date, datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import get_current_node, require_approved
from models.batch_registry import BatchRegistry
from models.firm_drug_authorization import FirmDrugAuthorization
from models.official_order import OfficialOrder
from models.enums import (
    DestructionStatusEnum,
    GstinVerificationStatusEnum,
    LicenseRenewalStatusEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from models.license_renewal import LicenseRenewalRequest
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_destruction import StockDestruction
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse
from schemas.external_manufacturers import (
    ExternalManufacturerCreateRequest,
    ExternalManufacturerItem,
    ExternalManufacturerListResponse,
)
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
from schemas.inspector import FormulationItem, FormulationListResponse
from schemas.license_renewal import (
    LicenseRenewalListResponse,
    LicenseRenewalResponse,
    LicenseRenewalSubmitRequest,
)
from models.enums import MfrFormulationStatusEnum, NodeTypeEnum
from schemas.manufacturer_formulations import (
    ActiveSkusResponse,
    MoleculeApprovalCreateRequest,
    MoleculeApprovalListResponse,
    MoleculeApprovalResponse,
    MoleculeApprovalReuploadRequest,
    SkuCreateRequest,
    SkuItem,
)
from services import manufacturer_formulation_service as mfr_form
from services import firm_drug_authorization_service as drug_auth
from schemas.firm_drug_authorizations import (
    DrugAuthorizationCreateRequest,
    DrugAuthorizationListResponse,
    DrugAuthorizationResponse,
    DrugAuthorizationReuploadRequest,
)
from schemas.official_orders import (
    OfficialOrderCreateRequest, OfficialOrderListResponse, OfficialOrderResponse,
)
from services import official_order_service as official_orders
from services.cognito_service import get_cognito_service
from services import external_manufacturer_service as ext_mfr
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
    "/me/formulations",
    response_model=ApiResponse[FormulationListResponse],
    summary="Read-only product master for firms",
    description=(
        "Returns the notified molecules in the product master. "
        "Firms get a read-only view — only Inspectors can edit formulations."
    ),
)
async def list_my_formulations(
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(ProductMaster).order_by(ProductMaster.drug_code)
        )
    ).scalars().all()
    return ApiResponse.ok(
        FormulationListResponse(
            items=[FormulationItem.model_validate(r) for r in rows],
            total=len(rows),
        )
    )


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


# ── Firm dashboard ────────────────────────────────────────────────────────────

EXPIRY_WARN_DAYS = 30


@router.get(
    "/me/dashboard",
    summary="Aggregate stats for the caller's own dashboard (manufacturer or C&F)",
)
async def my_dashboard(
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    today = datetime.now(UTC).date()
    now_utc = datetime.now(UTC)
    last_30 = now_utc - timedelta(days=30)
    last_7 = now_utc - timedelta(days=7)
    prev_7_start = now_utc - timedelta(days=14)

    # ── Stock ──
    total_stock = (await db.execute(
        select(func.coalesce(func.sum(StockLedger.qty_in_hand), 0))
        .where(StockLedger.node_id == node.node_id)
    )).scalar_one()

    distinct_batches = (await db.execute(
        select(func.count()).select_from(StockLedger)
        .where(StockLedger.node_id == node.node_id, StockLedger.qty_in_hand > 0)
    )).scalar_one()

    by_drug_rows = (await db.execute(
        select(
            ProductMaster.drug_code,
            ProductMaster.generic_name,
            ProductMaster.schedule_class,
            func.sum(StockLedger.qty_in_hand).label("qty"),
        )
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .join(ProductMaster, ProductMaster.drug_code == BatchRegistry.drug_code)
        .where(StockLedger.node_id == node.node_id)
        .group_by(ProductMaster.drug_code, ProductMaster.generic_name, ProductMaster.schedule_class)
        .having(func.sum(StockLedger.qty_in_hand) > 0)
        .order_by(desc("qty"))
    )).all()

    expiring_soon = (await db.execute(
        select(func.count()).select_from(StockLedger)
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .where(
            StockLedger.node_id == node.node_id,
            StockLedger.qty_in_hand > 0,
            BatchRegistry.expiry_date >= today,
            BatchRegistry.expiry_date <= today + timedelta(days=EXPIRY_WARN_DAYS),
        )
    )).scalar_one()

    expired_in_hand = (await db.execute(
        select(func.count()).select_from(StockLedger)
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .where(
            StockLedger.node_id == node.node_id,
            StockLedger.qty_in_hand > 0,
            BatchRegistry.expiry_date < today,
        )
    )).scalar_one()

    # ── Transactions ──
    txn_total = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(or_(
            TransactionLog.from_node_id == node.node_id,
            TransactionLog.to_node_id == node.node_id,
        ))
    )).scalar_one()

    outbound_30d = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.from_node_id == node.node_id,
            TransactionLog.logged_at >= last_30,
        )
    )).scalar_one()

    inbound_30d = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.to_node_id == node.node_id,
            TransactionLog.logged_at >= last_30,
        )
    )).scalar_one()

    # ── Pending acknowledgements ──
    pending_inbound = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.to_node_id == node.node_id,
            TransactionLog.status == TxnStatusEnum.INITIATED,
        )
    )).scalar_one()

    pending_outbound = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.from_node_id == node.node_id,
            TransactionLog.status == TxnStatusEnum.INITIATED,
        )
    )).scalar_one()

    # ── License ──
    pending_renewals = (await db.execute(
        select(func.count()).select_from(LicenseRenewalRequest)
        .where(
            LicenseRenewalRequest.node_id == node.node_id,
            LicenseRenewalRequest.status == LicenseRenewalStatusEnum.PENDING,
        )
    )).scalar_one()

    days_to_expiry: int | None = None
    if node.license_validity:
        days_to_expiry = (node.license_validity - today).days

    # ── Expiring stock within 30 days (batches + units) ──
    expiring_30d_row = (await db.execute(
        select(
            func.count().label("batches"),
            func.coalesce(func.sum(StockLedger.qty_in_hand), 0).label("qty"),
        )
        .select_from(StockLedger)
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .where(
            StockLedger.node_id == node.node_id,
            StockLedger.qty_in_hand > 0,
            BatchRegistry.expiry_date >= today,
            BatchRegistry.expiry_date <= today + timedelta(days=EXPIRY_WARN_DAYS),
        )
    )).one()
    expiring_30d_batches = int(expiring_30d_row.batches)
    expiring_30d_qty = int(expiring_30d_row.qty or 0)

    # ── Outbound / inbound qty (7d vs prev 7d), CONFIRMED only ──
    async def _txn_qty(direction: str, since: datetime, until: datetime | None = None) -> int:
        col = TransactionLog.from_node_id if direction == "out" else TransactionLog.to_node_id
        clauses = [
            col == node.node_id,
            TransactionLog.status == TxnStatusEnum.CONFIRMED,
            TransactionLog.logged_at >= since,
        ]
        if until is not None:
            clauses.append(TransactionLog.logged_at < until)
        return int((await db.execute(
            select(func.coalesce(func.sum(TransactionLog.qty), 0))
            .select_from(TransactionLog)
            .where(*clauses)
        )).scalar_one() or 0)

    outbound_qty_7d = await _txn_qty("out", last_7)
    outbound_qty_prev_7d = await _txn_qty("out", prev_7_start, last_7)
    inbound_qty_7d = await _txn_qty("in", last_7)
    inbound_qty_prev_7d = await _txn_qty("in", prev_7_start, last_7)

    # ── Returns initiated outbound (caller is the from-node) ──
    returns_initiated_outbound = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.from_node_id == node.node_id,
            TransactionLog.txn_type == TxnTypeEnum.RETURN,
            TransactionLog.status == TxnStatusEnum.INITIATED,
        )
    )).scalar_one()

    rejected_outbound_30d = (await db.execute(
        select(func.count()).select_from(TransactionLog)
        .where(
            TransactionLog.from_node_id == node.node_id,
            TransactionLog.status == TxnStatusEnum.REJECTED,
            TransactionLog.logged_at >= last_30,
        )
    )).scalar_one()

    # ── Destruction counts ──
    destruction_doc_pending = (await db.execute(
        select(func.count()).select_from(StockDestruction)
        .where(
            StockDestruction.node_id == node.node_id,
            StockDestruction.status == DestructionStatusEnum.DOC_PENDING,
        )
    )).scalar_one()
    destruction_doc_rejected = (await db.execute(
        select(func.count()).select_from(StockDestruction)
        .where(
            StockDestruction.node_id == node.node_id,
            StockDestruction.status == DestructionStatusEnum.DOC_REJECTED,
        )
    )).scalar_one()
    destruction_pending_review = (await db.execute(
        select(func.count()).select_from(StockDestruction)
        .where(
            StockDestruction.node_id == node.node_id,
            StockDestruction.status == DestructionStatusEnum.PENDING,
        )
    )).scalar_one()

    # ── Excess-stock alerts ──
    # Per the regulator, stock alerts exist only for Tramadol / Tapentadol in
    # oral solid dosage form, with a per-licensee-category cap (retailer 500,
    # wholesaler 5,000, C&F 50,000). Low-stock alerting is not implemented.
    from services.stock_alert_service import compute_excess_stock
    low_stock_drugs: list[dict] = []
    high_stock_drugs = (await compute_excess_stock(db, node))[:5]

    return ApiResponse.ok({
        "stock": {
            "total_qty_in_hand": int(total_stock),
            "distinct_batches": int(distinct_batches),
            "expiring_soon_batches": int(expiring_soon),
            "expired_in_hand_batches": int(expired_in_hand),
            "expiring_30d_batches": expiring_30d_batches,
            "expiring_30d_qty": expiring_30d_qty,
            "by_drug": [
                {
                    "drug_code": r.drug_code,
                    "generic_name": r.generic_name,
                    "schedule_class": r.schedule_class.value,
                    "qty": int(r.qty or 0),
                }
                for r in by_drug_rows
            ],
        },
        "transactions": {
            "total": int(txn_total),
            "outbound_30d": int(outbound_30d),
            "inbound_30d": int(inbound_30d),
            "outbound_qty_7d": outbound_qty_7d,
            "outbound_qty_prev_7d": outbound_qty_prev_7d,
            "inbound_qty_7d": inbound_qty_7d,
            "inbound_qty_prev_7d": inbound_qty_prev_7d,
        },
        "pending": {
            "inbound_acks": int(pending_inbound),
            "outbound_acks": int(pending_outbound),
            "returns_initiated_outbound": int(returns_initiated_outbound),
            "rejected_outbound_30d": int(rejected_outbound_30d),
        },
        "destruction": {
            "doc_pending": int(destruction_doc_pending),
            "doc_rejected": int(destruction_doc_rejected),
            "pending_review": int(destruction_pending_review),
        },
        "alerts": {
            "low_stock_drugs": low_stock_drugs,
            "high_stock_drugs": high_stock_drugs,
        },
        "license": {
            "validity": node.license_validity.isoformat() if node.license_validity else None,
            "days_to_expiry": days_to_expiry,
            "pending_renewals": int(pending_renewals),
        },
    })


# ── Stock movement summary (filterable) ───────────────────────────────────────

@router.get(
    "/me/summary",
    summary="Stock movement summary: in-transit, accepted, returns, destructions",
)
async def my_summary(
    drug_code: str | None = Query(default=None),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    node: NodeRegistry = Depends(get_current_node),
    db: AsyncSession = Depends(get_db),
):
    base: list = []
    if drug_code:
        base.append(TransactionLog.drug_code == drug_code)
    if date_from:
        base.append(TransactionLog.logged_at >= datetime.combine(date_from, datetime.min.time(), tzinfo=UTC))
    if date_to:
        base.append(TransactionLog.logged_at <= datetime.combine(date_to, datetime.max.time(), tzinfo=UTC))

    async def agg(*extra) -> tuple[int, int]:
        row = (await db.execute(
            select(
                func.count().label("c"),
                func.coalesce(func.sum(TransactionLog.qty), 0).label("q"),
            )
            .select_from(TransactionLog)
            .where(*base, *extra)
        )).one()
        return int(row.c), int(row.q)

    sale_or_xfer = TransactionLog.txn_type.in_([TxnTypeEnum.SALE, TxnTypeEnum.TRANSFER])

    in_transit_out_c, in_transit_out_q = await agg(
        TransactionLog.from_node_id == node.node_id,
        TransactionLog.status == TxnStatusEnum.INITIATED,
        sale_or_xfer,
    )
    in_transit_in_c, in_transit_in_q = await agg(
        TransactionLog.to_node_id == node.node_id,
        TransactionLog.status == TxnStatusEnum.INITIATED,
        sale_or_xfer,
    )
    accepted_in_c, accepted_in_q = await agg(
        TransactionLog.to_node_id == node.node_id,
        TransactionLog.status == TxnStatusEnum.CONFIRMED,
        sale_or_xfer,
    )
    returns_out_c, returns_out_q = await agg(
        TransactionLog.from_node_id == node.node_id,
        TransactionLog.txn_type == TxnTypeEnum.RETURN,
    )
    returns_in_c, returns_in_q = await agg(
        TransactionLog.to_node_id == node.node_id,
        TransactionLog.txn_type == TxnTypeEnum.RETURN,
    )

    # ── Destructions (initiated by this firm) ──
    dest_filters: list = [StockDestruction.node_id == node.node_id]
    if drug_code:
        dest_filters.append(BatchRegistry.drug_code == drug_code)
    if date_from:
        dest_filters.append(StockDestruction.requested_at >= datetime.combine(date_from, datetime.min.time(), tzinfo=UTC))
    if date_to:
        dest_filters.append(StockDestruction.requested_at <= datetime.combine(date_to, datetime.max.time(), tzinfo=UTC))

    dest_rows = (await db.execute(
        select(
            StockDestruction.status,
            func.count().label("c"),
            func.coalesce(func.sum(StockDestruction.qty_to_destroy), 0).label("q"),
        )
        .select_from(StockDestruction)
        .join(BatchRegistry, BatchRegistry.batch_id == StockDestruction.batch_id)
        .where(*dest_filters)
        .group_by(StockDestruction.status)
    )).all()
    destructions = {
        r.status.value: {"count": int(r.c), "qty": int(r.q or 0)} for r in dest_rows
    }

    return ApiResponse.ok({
        "in_transit": {
            "outbound": {"count": in_transit_out_c, "qty": in_transit_out_q},
            "inbound": {"count": in_transit_in_c, "qty": in_transit_in_q},
        },
        "accepted": {
            "inbound": {"count": accepted_in_c, "qty": accepted_in_q},
        },
        "returns": {
            "outbound": {"count": returns_out_c, "qty": returns_out_q},
            "inbound": {"count": returns_in_c, "qty": returns_in_q},
        },
        "destructions": destructions,
        "filters": {
            "drug_code": drug_code,
            "from": date_from.isoformat() if date_from else None,
            "to": date_to.isoformat() if date_to else None,
        },
    })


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
    request: Request,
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
    authorization_docs = (await db.execute(
        select(FirmDrugAuthorization.doc_s3_key).where(
            FirmDrugAuthorization.node_id == node.node_id,
        )
    )).scalars().all()
    owned_keys.update(authorization_docs)
    order_docs = (await db.execute(
        select(OfficialOrder.doc_s3_key).where(OfficialOrder.node_id == node.node_id)
    )).scalars().all()
    owned_keys.update(order_docs)
    # Every document attached to a movement this firm sent or received:
    # invoice, e-way bill, payment proof and cheque photo.
    txn_doc_rows = (await db.execute(
        select(
            TransactionLog.invoice_doc_s3_key,
            TransactionLog.eway_bill_s3_key,
            TransactionLog.payment_proof_s3_key,
            TransactionLog.cheque_image_s3_key,
        ).where(
            (TransactionLog.from_node_id == node.node_id) | (TransactionLog.to_node_id == node.node_id),
        )
    )).all()
    for row in txn_doc_rows:
        owned_keys.update(doc for doc in row if doc)
    # Prescriptions are deliberately absent. They are read when the sale is
    # recorded and the image is deleted immediately afterwards, so there is
    # nothing to serve — and nothing that could be served if the deletion ever
    # failed. `customer_sale.prescription_doc_s3_key` remains as the record
    # that a prescription was presented, not as something to open.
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
    from services.audit_service import add_audit_log
    add_audit_log(
        db, action="DOCUMENT_VIEW", category="DOCUMENT_ACCESS",
        entity_type="document", entity_id=key, actor=node,
        summary="Viewed own firm document", request=request,
    )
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


# ── Per-MFR molecule approvals (firm self-service) ──────────────────────────

async def _acting_mfr(
    db: AsyncSession, node: NodeRegistry, mfr_node_id: str | None,
) -> NodeRegistry:
    """The manufacturer whose molecule approvals are being managed.

    A manufacturer always acts for itself. A C&F agent may act for an
    out-of-state manufacturer it recorded, which is how Punjab's tracked stock
    gets a molecule approval for goods made elsewhere.
    """
    if node.node_type == NodeTypeEnum.MANUFACTURER:
        if mfr_node_id and mfr_node_id != node.node_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "MANUFACTURER_FORBIDDEN",
                        "message": "A manufacturer can only manage its own molecule approvals"},
            )
        return node
    if node.node_type == NodeTypeEnum.CF_AGENT:
        if not mfr_node_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "MANUFACTURER_REQUIRED",
                        "message": "Choose the out-of-state manufacturer first",
                        "field": "mfr_node_id"},
            )
        from services.external_manufacturer_service import load_acting_manufacturer
        return await load_acting_manufacturer(db, node, mfr_node_id)
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={"code": "ROLE_FORBIDDEN",
                "message": "Only manufacturers and C&F agents can manage molecule approvals"},
    )


def _require_mfr(node: NodeRegistry) -> None:
    if node.node_type != NodeTypeEnum.MANUFACTURER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "ROLE_FORBIDDEN",
                    "message": "Only manufacturers can manage molecule approvals"},
        )


def _require_reseller(node: NodeRegistry) -> None:
    if node.node_type not in (
        NodeTypeEnum.CF_AGENT,
        NodeTypeEnum.WHOLESALER,
        NodeTypeEnum.RETAILER,
        NodeTypeEnum.HOSPITAL,
        NodeTypeEnum.DE_ADDICTION_CENTER,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "ROLE_FORBIDDEN",
                    "message": "Only C&F agents, wholesalers, retailers, hospitals, and de-addiction centres manage drug authorizations"},
        )


# ── Drug authorizations (wholesaler / retailer self-service) ─────────────────

@router.get(
    "/me/drug-authorizations",
    response_model=ApiResponse[DrugAuthorizationListResponse],
    summary="List the firm's per-drug authorizations",
)
async def list_my_drug_authorizations(
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    return ApiResponse.ok(await drug_auth.authorization_list(db, node))


@router.post(
    "/me/drug-authorizations",
    response_model=ApiResponse[DrugAuthorizationResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Submit a new per-drug authorization (document + expiry)",
)
async def create_my_drug_authorization(
    body: DrugAuthorizationCreateRequest,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    try:
        result = await drug_auth.authorization_create(db, node, body)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "UNKNOWN_DRUG", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "AUTHORIZATION_CONFLICT", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "ROLE_FORBIDDEN", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/me/drug-authorizations/{authorization_id}/reupload",
    response_model=ApiResponse[DrugAuthorizationResponse],
    summary="Re-upload doc for an EXPIRED or REJECTED authorization (returns to PENDING)",
)
async def reupload_my_drug_authorization(
    authorization_id: str,
    body: DrugAuthorizationReuploadRequest,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    try:
        result = await drug_auth.authorization_reupload(db, node, authorization_id, body)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "AUTHORIZATION_CONFLICT", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.delete(
    "/me/drug-authorizations/groups/{license_group_id}",
    summary="Withdraw all pending drugs submitted under one C&F licence",
)
async def withdraw_my_cf_drug_licence_group(
    license_group_id: str,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    try:
        await drug_auth.authorization_withdraw_group(db, node, license_group_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "AUTHORIZATION_CONFLICT", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok({"deleted": license_group_id})


@router.delete(
    "/me/drug-authorizations/{authorization_id}",
    summary="Withdraw a PENDING drug authorization",
)
async def withdraw_my_drug_authorization(
    authorization_id: str,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    try:
        await drug_auth.authorization_withdraw(db, node, authorization_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "AUTHORIZATION_CONFLICT", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok({"deleted": authorization_id})


# ── Official orders (temporary alternative to normal drug authorization) ────

@router.get(
    "/me/official-orders", response_model=ApiResponse[OfficialOrderListResponse],
    summary="List the firm's official orders",
)
async def list_my_official_orders(
    node: NodeRegistry = Depends(require_approved), db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    return ApiResponse.ok(await official_orders.list_for_firm(db, node))


@router.post(
    "/me/official-orders", response_model=ApiResponse[OfficialOrderResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Submit an official order covering one or more drugs",
)
async def create_my_official_order(
    body: OfficialOrderCreateRequest,
    node: NodeRegistry = Depends(require_approved), db: AsyncSession = Depends(get_db),
):
    _require_reseller(node)
    try:
        result = await official_orders.create(db, node, body)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "UNKNOWN_DRUG", "message": str(exc)}) from exc
    except (PermissionError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "OFFICIAL_ORDER_INVALID", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.get(
    "/me/molecule-approvals",
    response_model=ApiResponse[MoleculeApprovalListResponse],
    summary="List the MFR's molecule approvals (with their SKUs)",
)
async def list_my_molecule_approvals(
    mfr_node_id: str | None = Query(
        default=None,
        description="C&F agents: the out-of-state manufacturer to list for",
    ),
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, mfr_node_id)
    return ApiResponse.ok(await mfr_form.approval_list(db, acting))


@router.get(
    "/me/molecule-approvals/active-skus",
    response_model=ApiResponse[ActiveSkusResponse],
    summary="SKUs whose parent approval is ACTIVE (dropdown for batch form)",
)
async def list_my_active_skus(
    mfr_node_id: str | None = Query(
        default=None,
        description="C&F agents: the out-of-state manufacturer to list for",
    ),
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, mfr_node_id)
    return ApiResponse.ok(await mfr_form.active_sku_options_for_mfr(db, acting))


@router.post(
    "/me/molecule-approvals",
    response_model=ApiResponse[MoleculeApprovalResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Submit a new molecule approval (document + optional expiry)",
)
async def create_my_molecule_approval(
    body: MoleculeApprovalCreateRequest,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, body.mfr_node_id)
    try:
        result = await mfr_form.approval_create(db, acting, body)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "UNKNOWN_DRUG", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "APPROVAL_CONFLICT", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "ROLE_FORBIDDEN", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.patch(
    "/me/molecule-approvals/{approval_id}/reupload",
    response_model=ApiResponse[MoleculeApprovalResponse],
    summary="Re-upload doc for an EXPIRED or REJECTED approval (returns to PENDING)",
)
async def reupload_my_molecule_approval(
    approval_id: str,
    body: MoleculeApprovalReuploadRequest,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, body.mfr_node_id)
    try:
        result = await mfr_form.approval_reupload(db, acting, approval_id, body)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "APPROVAL_CONFLICT", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.delete(
    "/me/molecule-approvals/{approval_id}",
    summary="Withdraw a PENDING molecule approval",
)
async def withdraw_my_molecule_approval(
    approval_id: str,
    mfr_node_id: str | None = Query(
        default=None,
        description="C&F agents: the out-of-state manufacturer being acted for",
    ),
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, mfr_node_id)
    try:
        await mfr_form.approval_withdraw(db, acting, approval_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "APPROVAL_CONFLICT", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok({"deleted": approval_id})


@router.post(
    "/me/molecule-approvals/{approval_id}/skus",
    response_model=ApiResponse[SkuItem],
    status_code=status.HTTP_201_CREATED,
    summary="Add a dosage + strength SKU under an ACTIVE molecule approval",
)
async def add_sku_to_approval(
    approval_id: str,
    body: SkuCreateRequest,
    mfr_node_id: str | None = Query(
        default=None,
        description="C&F agents: the out-of-state manufacturer being acted for",
    ),
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, mfr_node_id)
    try:
        result = await mfr_form.sku_add(db, acting, approval_id, body)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "SKU_CONFLICT", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok(result)


@router.delete(
    "/me/molecule-approvals/{approval_id}/skus/{sku_id}",
    summary="Remove a SKU (refuses if any batch references it)",
)
async def remove_sku_from_approval(
    approval_id: str,
    sku_id: str,
    mfr_node_id: str | None = Query(
        default=None,
        description="C&F agents: the out-of-state manufacturer being acted for",
    ),
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    acting = await _acting_mfr(db, node, mfr_node_id)
    try:
        await mfr_form.sku_remove(db, acting, approval_id, sku_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail={"code": "NOT_FOUND", "message": str(exc)}) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "SKU_IN_USE", "message": str(exc)}) from exc
    await db.commit()
    return ApiResponse.ok({"deleted": sku_id})


# ── Out-of-state manufacturers recorded by a C&F agent ─────────────────────
#
# Punjab's tracked chain starts at its C&F agents, so a C&F records the
# out-of-state manufacturer it buys from and then registers the batch itself.

@router.get(
    "/me/external-manufacturers",
    response_model=ApiResponse[ExternalManufacturerListResponse],
    summary="Out-of-state manufacturers this C&F agent has recorded",
)
async def list_my_external_manufacturers(
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    items = await ext_mfr.list_external_manufacturers(db, node)
    return ApiResponse.ok(
        ExternalManufacturerListResponse(items=items, total=len(items))
    )


@router.post(
    "/me/external-manufacturers",
    response_model=ApiResponse[ExternalManufacturerItem],
    status_code=status.HTTP_201_CREATED,
    summary="Record an out-of-state manufacturer (C&F agents only)",
)
async def create_my_external_manufacturer(
    body: ExternalManufacturerCreateRequest,
    request: Request,
    node: NodeRegistry = Depends(require_approved),
    db: AsyncSession = Depends(get_db),
):
    result = await ext_mfr.create_external_manufacturer(db, node, body, request)
    return ApiResponse.ok(result)
