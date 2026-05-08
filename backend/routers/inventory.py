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

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import get_current_node, require_approved
from models.enums import NodeTypeEnum, TxnStatusEnum, TxnTypeEnum
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from schemas.common import ApiResponse
from schemas.inventory import (
    AcceptRequest,
    BatchRegisterRequest,
    BatchResponse,
    CancelRequest,
    FirmLookupResponse,
    OutwardDispatchRequest,
    RejectRequest,
    ReturnInitiateRequest,
    StockLedgerEntry,
    TransactionResponse,
)
from services.inventory_service import InventoryService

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
            "formulation": p.formulation,
            "strength": p.strength,
            "pack_size": p.pack_size,
            "schedule_class": p.schedule_class.value,
        }
        for p in rows
    ])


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
