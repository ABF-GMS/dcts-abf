"""
Inventory endpoints — Manufacturer ↔ C&F two-phase escrow flow.

Batches:
  POST /v1/inventory/batches                  Manufacturer registers a batch
  GET  /v1/inventory/batches                  Manufacturer lists own batches

Outward dispatch:
  POST /v1/inventory/transactions/outward     Manufacturer → C&F dispatch

Returns:
  POST /v1/inventory/transactions/return      C&F → Manufacturer return

Acknowledgement (state transitions on a transaction):
  POST /v1/inventory/transactions/{txn_id}/accept    Receiver accepts
  POST /v1/inventory/transactions/{txn_id}/reject    Receiver rejects
  POST /v1/inventory/transactions/{txn_id}/cancel    Sender cancels

Reads:
  GET  /v1/inventory/transactions             List own (or all if Inspector)
  GET  /v1/inventory/stock                    Caller's stock ledger
  GET  /v1/inventory/firms/lookup             UFID → firm summary (autocomplete)
"""
import logging
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import get_current_node, require_approved
from models.enums import NodeStatusEnum, NodeTypeEnum, TxnStatusEnum, TxnTypeEnum
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from schemas.common import ApiResponse
from schemas.firms import PresignedUrlResponse
from schemas.inventory import (
    AcceptRequest,
    BatchPreflightResponse,
    BatchRegisterRequest,
    BatchResponse,
    CancelRequest,
    CustomerSalePreviewRequest,
    CustomerSaleRequest,
    CustomerSaleResponse,
    DispensePreflightResponse,
    OutwardDispatchPreviewRequest,
    ReturnPreviewRequest,
    TransferPreflightResponse,
    DestructionDocSubmitRequest,
    DestructionRequestCreate,
    DestructionRequestResponse,
    DestructionReviewRequest,
    ExpiryStockResponse,
    FirmLookupResponse,
    OutwardDispatchRequest,
    RejectRequest,
    ReturnInitiateRequest,
    StockLedgerEntry,
    TransactionResponse,
)
from models.enums import DestructionStatusEnum
from services.inventory_service import InventoryService
from services.s3_service import get_s3_service

router = APIRouter(prefix="/inventory", tags=["Inventory"])
logger = logging.getLogger(__name__)


# ── Batches ──────────────────────────────────────────────────────────────────

@router.post(
    "/batches",
    response_model=ApiResponse[BatchResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Register a production batch (manufacturer only)",
)
async def register_batch(
    body: BatchRegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.register_batch(node, body, request)
    return ApiResponse.ok(result)


@router.post(
    "/batches/validate",
    response_model=ApiResponse[BatchPreflightResponse],
    summary="Preview a batch registration — runs every check, writes nothing",
)
async def validate_batch(
    body: BatchRegisterRequest,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    result = await InventoryService(db).validate_batch(node, body)
    return ApiResponse.ok(result)


@router.get(
    "/batches",
    response_model=ApiResponse[list[BatchResponse]],
    summary="List own batches (manufacturer)",
)
async def list_batches(
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.list_batches(node)
    return ApiResponse.ok(result)


# ── Outward dispatch ─────────────────────────────────────────────────────────

@router.post(
    "/transactions/outward",
    response_model=ApiResponse[TransactionResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Manufacturer ships to a C&F agent (creates an INITIATED txn)",
)
async def create_outward(
    body: OutwardDispatchRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.dispatch_outward(node, body, request)
    return ApiResponse.ok(result)


@router.post(
    "/transactions/outward/validate",
    response_model=ApiResponse[TransferPreflightResponse],
    summary="Preview an outward dispatch — runs every check, writes nothing",
)
async def validate_outward(
    body: OutwardDispatchPreviewRequest,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    result = await InventoryService(db).validate_dispatch(node, body)
    return ApiResponse.ok(result)


# ── Customer sale (retailer → walk-in consumer, terminal) ────────────────────

@router.post(
    "/customer-sales",
    response_model=ApiResponse[CustomerSaleResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Dispense held stock to a patient (terminal, no acknowledgement)",
)
async def create_customer_sale(
    body: CustomerSaleRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.sell_to_customer(node, body, request)
    return ApiResponse.ok(result)


@router.post(
    "/customer-sales/validate",
    response_model=ApiResponse[DispensePreflightResponse],
    summary="Preview a patient dispense — runs every check, writes nothing",
)
async def validate_customer_sale(
    body: CustomerSalePreviewRequest,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    result = await InventoryService(db).validate_dispense(node, body)
    return ApiResponse.ok(result)


@router.get(
    "/customer-sales",
    response_model=ApiResponse[list[CustomerSaleResponse]],
    summary="List the caller's patient dispensing records (most recent first)",
)
async def list_customer_sales(
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
    limit: int = 50,
    offset: int = 0,
):
    svc = InventoryService(db)
    result = await svc.list_customer_sales(node, limit=limit, offset=offset)
    return ApiResponse.ok(result)


# ── Transaction document upload URL ─────────────────────────────────────────

class TxnDocUploadRequest(BaseModel):
    filename: str
    content_type: str
    doc_type: str  # validated below


@router.post(
    "/transactions/upload-url",
    response_model=ApiResponse[PresignedUrlResponse],
    summary="Get a presigned S3 URL for a transaction or prescription document",
    description=(
        "Returns a presigned PUT URL so the frontend can upload a document "
        "directly to S3. doc_type may be invoice, e-way bill, destruction "
        "certificate, prescription, payment proof, or cheque image. Upload the "
        "file, then pass the s3_key in the relevant request body."
    ),
)
async def get_txn_doc_upload_url(
    body: TxnDocUploadRequest,
    _: NodeRegistry = Depends(require_approved),
):
    if body.doc_type not in (
        "invoice", "eway_bill", "destruction_cert", "prescription",
        "payment_proof", "cheque_image",
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "INVALID_DOC_TYPE",
                    "message": "Unsupported document type"},
        )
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
    return ApiResponse.ok(PresignedUrlResponse(upload_url=upload_url, s3_key=s3_key, expires_in=900))


# ── Returns ──────────────────────────────────────────────────────────────────

@router.post(
    "/transactions/return",
    response_model=ApiResponse[TransactionResponse],
    status_code=status.HTTP_201_CREATED,
    summary="C&F returns stock to the manufacturer (full or partial)",
)
async def create_return(
    body: ReturnInitiateRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.initiate_return(node, body, request)
    return ApiResponse.ok(result)


@router.post(
    "/transactions/return/validate",
    response_model=ApiResponse[TransferPreflightResponse],
    summary="Preview a return to a supplier — runs every check, writes nothing",
)
async def validate_return(
    body: ReturnPreviewRequest,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    result = await InventoryService(db).validate_return(node, body)
    return ApiResponse.ok(result)


# ── Acknowledgement ─────────────────────────────────────────────────────────

@router.post(
    "/transactions/{txn_id}/accept",
    response_model=ApiResponse[TransactionResponse],
    summary="Receiver accepts a transaction (CONFIRMED)",
)
async def accept_txn(
    txn_id: str,
    body: AcceptRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.accept(txn_id, node, body, request)
    return ApiResponse.ok(result)


@router.post(
    "/transactions/{txn_id}/reject",
    response_model=ApiResponse[TransactionResponse],
    summary="Receiver rejects a transaction (REJECTED, sender ledger reverts)",
)
async def reject_txn(
    txn_id: str,
    body: RejectRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.reject(txn_id, node, body, request)
    return ApiResponse.ok(result)


@router.post(
    "/transactions/{txn_id}/cancel",
    response_model=ApiResponse[TransactionResponse],
    summary="Sender cancels a still-INITIATED transaction (sender ledger reverts)",
)
async def cancel_txn(
    txn_id: str,
    body: CancelRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.cancel(txn_id, node, body, request)
    return ApiResponse.ok(result)


# ── Reads ───────────────────────────────────────────────────────────────────

@router.get(
    "/transactions",
    response_model=ApiResponse[list[TransactionResponse]],
    summary="List transactions (own; Inspector sees all)",
)
async def list_transactions(
    direction: Optional[str] = Query(default=None, pattern="^(inbound|outbound)$"),
    txn_type: Optional[TxnTypeEnum] = Query(default=None),
    status_filter: Optional[TxnStatusEnum] = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.list_transactions(
        node,
        direction=direction,
        txn_type=txn_type,
        status_filter=status_filter,
        limit=limit,
        offset=offset,
    )
    return ApiResponse.ok(result)


@router.get(
    "/stock",
    response_model=ApiResponse[list[StockLedgerEntry]],
    summary="Caller's stock ledger (Inspector may pass node_id)",
)
async def get_stock(
    target_node_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db)
    result = await svc.get_stock_ledger(node, target_node_id=target_node_id)
    return ApiResponse.ok(result)


@router.get(
    "/expiry-stock",
    response_model=ApiResponse[ExpiryStockResponse],
    summary="Role-scoped expired and T-30 stock holdings",
)
async def get_expiry_stock(
    status_filter: str = Query(default="expired", alias="status", pattern="^(expired|near_expiry)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    drug_code: str | None = Query(default=None),
    district: str | None = Query(default=None),
    node_type: NodeTypeEnum | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(get_current_node),
):
    result = await InventoryService(db).get_expiry_stock(
        node,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
        drug_code=drug_code,
        district=district,
        node_type=node_type,
    )
    return ApiResponse.ok(result)


@router.get(
    "/products",
    response_model=ApiResponse[list[dict]],
    summary="List the 21 notified molecules (for batch-registration dropdowns)",
)
async def list_products(
    db: AsyncSession = Depends(get_db),
    _: NodeRegistry = Depends(require_approved),
):
    rows = (
        await db.execute(
            select(ProductMaster).order_by(ProductMaster.drug_code)
        )
    ).scalars().all()
    return ApiResponse.ok([
        {
            "drug_code": p.drug_code,
            "generic_name": p.generic_name,
            "brand_name": p.brand_name,
            "pack_size": p.pack_size,
            "schedule_class": p.schedule_class.value,
        }
        for p in rows
    ])


@router.get(
    "/cf-agents",
    response_model=ApiResponse[list[FirmLookupResponse]],
    summary="List all approved C&F agents (for dispatch destination picker)",
)
async def list_cf_agents(
    db: AsyncSession = Depends(get_db),
    _: NodeRegistry = Depends(require_approved),
):
    result = await db.execute(
        select(NodeRegistry)
        .where(
            NodeRegistry.node_type == NodeTypeEnum.CF_AGENT,
            NodeRegistry.status == NodeStatusEnum.APPROVED,
        )
        .order_by(NodeRegistry.trade_name.asc())
    )
    agents = result.scalars().all()
    return ApiResponse.ok([FirmLookupResponse.model_validate(a) for a in agents])


@router.get(
    "/firms/lookup",
    response_model=ApiResponse[FirmLookupResponse],
    summary="Look up a firm by UFID (used by autocomplete on dispatch / return)",
)
async def firm_lookup(
    ufid: str = Query(min_length=3, max_length=50),
    db: AsyncSession = Depends(get_db),
    _: NodeRegistry = Depends(require_approved),
):
    result = await db.execute(
        select(NodeRegistry).where(NodeRegistry.ufid == ufid)
    )
    target = result.scalar_one_or_none()
    if target is None:
        from fastapi import HTTPException
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "UNREGISTERED_FIRM",
                    "message": f"No firm with UFID {ufid}"},
        )
    return ApiResponse.ok(FirmLookupResponse.model_validate(target))


@router.get(
    "/firms/search",
    response_model=ApiResponse[list[FirmLookupResponse]],
    summary="Search approved firms by trade name / legal name / UFID (autocomplete)",
)
async def firm_search(
    q: str = Query(min_length=2, max_length=80, description="Free-text query"),
    node_type: Optional[NodeTypeEnum] = Query(
        default=None,
        description="Filter to a single node type (e.g. MANUFACTURER for return-to-stock)",
    ),
    limit: int = Query(default=10, ge=1, le=25),
    db: AsyncSession = Depends(get_db),
    _: NodeRegistry = Depends(require_approved),
):
    """
    Case-insensitive prefix/contains search across trade name, legal name, and UFID.
    Only APPROVED firms are returned so callers never see pending/rejected nodes.
    """
    pattern = f"%{q.strip()}%"
    stmt = (
        select(NodeRegistry)
        .where(
            NodeRegistry.status == NodeStatusEnum.APPROVED,
            (
                NodeRegistry.trade_name.ilike(pattern)
                | NodeRegistry.legal_name.ilike(pattern)
                | NodeRegistry.ufid.ilike(pattern)
            ),
        )
        .order_by(NodeRegistry.trade_name.asc())
        .limit(limit)
    )
    if node_type is not None:
        stmt = stmt.where(NodeRegistry.node_type == node_type)
    rows = (await db.execute(stmt)).scalars().all()
    return ApiResponse.ok([FirmLookupResponse.model_validate(r) for r in rows])


# ── Stock destruction (manufacturer) ─────────────────────────────────────────

@router.post(
    "/destruction-requests",
    response_model=ApiResponse[DestructionRequestResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Request destruction of expired/damaged stock",
)
async def create_destruction_request(
    body: DestructionRequestCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    ip = request.client.host if request.client else "unknown"
    svc = InventoryService(db=db)
    result = await svc.request_destruction(payload=body, node=node, ip_address=ip)
    await db.commit()
    return ApiResponse.ok(result)


@router.get(
    "/destruction-requests",
    response_model=ApiResponse[list[DestructionRequestResponse]],
    summary="List own destruction requests",
)
async def list_destruction_requests(
    status_filter: DestructionStatusEnum | None = Query(default=None, alias="status"),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db=db)
    result = await svc.list_destruction_requests(node, status_filter=status_filter)
    return ApiResponse.ok(result)


@router.patch(
    "/destruction-requests/{destruction_id}/cancel",
    response_model=ApiResponse[DestructionRequestResponse],
    summary="Cancel a PENDING destruction request (manufacturer only)",
)
async def cancel_destruction_request(
    destruction_id: str,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db=db)
    result = await svc.cancel_destruction(destruction_id=destruction_id, node=node)
    await db.commit()
    return ApiResponse.ok(result)


@router.post(
    "/destruction-requests/{destruction_id}/doc",
    response_model=ApiResponse[DestructionRequestResponse],
    summary="Submit destruction certificate after Phase 1 approval",
    description=(
        "Manufacturer uploads the destruction certificate S3 key after the inspector "
        "approves the intent (APPROVED → DOC_PENDING). Also accepts re-upload when "
        "the inspector has rejected the certificate (DOC_REJECTED → DOC_PENDING)."
    ),
)
async def submit_destruction_doc(
    destruction_id: str,
    body: DestructionDocSubmitRequest,
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(require_approved),
):
    svc = InventoryService(db=db)
    result = await svc.submit_destruction_doc(
        destruction_id=destruction_id,
        doc_s3_key=body.doc_s3_key,
        node=node,
    )
    await db.commit()
    return ApiResponse.ok(result)
