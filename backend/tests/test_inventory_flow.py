"""
End-to-end inventory flow tests against the real Postgres DB.

Exercises the two-phase escrow design:
  - Batch register
  - Outward dispatch (Mfr → C&F)
  - Acknowledgement: accept / reject / cancel
  - Returns (C&F → Mfr, full + partial)
  - Stock ledger correctness across each transition
  - Constraint enforcement (stock non-negative, invoice unique, etc.)
"""
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from models.batch_registry import BatchRegistry
from models.enums import (
    AckReasonCodeEnum,
    NodeTypeEnum,
    ReturnReasonCodeEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from models.stock_ledger import StockLedger
from models.transaction_acknowledgement import TransactionAcknowledgement
from models.transaction_log import TransactionLog
from schemas.inventory import (
    AcceptRequest,
    BatchRegisterRequest,
    CancelRequest,
    OutwardDispatchRequest,
    RejectRequest,
    ReturnInitiateRequest,
)
from services.inventory_service import InventoryService


pytestmark = pytest.mark.asyncio


async def _stock(db, node_id: str, batch_id: str) -> int:
    row = (
        await db.execute(
            select(StockLedger).where(
                StockLedger.node_id == node_id,
                StockLedger.batch_id == batch_id,
            )
        )
    ).scalar_one_or_none()
    return row.qty_in_hand if row else 0


async def _register_batch(svc, mfr, drug, fake_request, qty: int = 1000):
    # Tests assert on atomic quantities — pack_size=1 keeps num_packs == qty.
    today = date.today()
    return await svc.register_batch(
        mfr,
        BatchRegisterRequest(
            drug_code=drug.drug_code,
            batch_no=f"BATCH-{today.isoformat()}-{qty}",
            brand_name="TestBrand",
            mfg_date=today - timedelta(days=10),
            expiry_date=today + timedelta(days=365),
            pack_size=1,
            num_packs=qty,
        ),
        fake_request,
    )


# ── Batch registration ──────────────────────────────────────────────────────

async def test_batch_register_creates_ledger(
    db, manufacturer, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)

    assert batch.qty_produced == 500
    assert batch.qty_in_hand == 500
    assert batch.qty_released == 0

    stock = await _stock(db, manufacturer.node_id, batch.batch_id)
    assert stock == 500


async def test_duplicate_batch_no_blocked(
    db, manufacturer, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    today = date.today()
    payload = BatchRegisterRequest(
        drug_code=seed_drug.drug_code,
        batch_no="DUP-001",
        mfg_date=today - timedelta(days=10),
        expiry_date=today + timedelta(days=365),
        pack_size=1,
        num_packs=100,
    )
    await svc.register_batch(manufacturer, payload, fake_request)

    with pytest.raises(HTTPException) as exc:
        await svc.register_batch(manufacturer, payload, fake_request)
    assert exc.value.detail["code"] == "DUPLICATE_BATCH"


# ── Outward dispatch ────────────────────────────────────────────────────────

async def test_outward_dispatch_decrements_sender_only(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)

    txn = await svc.dispatch_outward(
        manufacturer,
        OutwardDispatchRequest(
            to_ufid=cf_agent.ufid,
            batch_id=batch.batch_id,
            num_packs=120,
            invoice_no="INV-001",
            invoice_date=date.today(),
        ),
        fake_request,
    )

    assert txn.txn_type == TxnTypeEnum.SALE
    assert txn.status == TxnStatusEnum.INITIATED  # in escrow

    # Sender ledger decremented
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 500 - 120
    # Receiver NOT yet credited (two-phase escrow)
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 0

    # qty_released bumped on INITIATED outward
    refreshed_batch = await db.get(BatchRegistry, batch.batch_id)
    assert refreshed_batch.qty_released == 120


async def test_outward_oversell_rejected(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 100)

    with pytest.raises(HTTPException) as exc:
        await svc.dispatch_outward(
            manufacturer,
            OutwardDispatchRequest(
                to_ufid=cf_agent.ufid,
                batch_id=batch.batch_id,
                num_packs=101,
                invoice_no="INV-OS",
                invoice_date=date.today(),
            ),
            fake_request,
        )
    assert exc.value.detail["code"] == "STOCK_INSUFFICIENT"
    # Sender stock untouched
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 100


async def test_outward_to_unapproved_firm_blocked(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    from models.enums import NodeStatusEnum
    cf_agent.status = NodeStatusEnum.PENDING
    db.add(cf_agent)
    await db.commit()

    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 100)

    with pytest.raises(HTTPException) as exc:
        await svc.dispatch_outward(
            manufacturer,
            OutwardDispatchRequest(
                to_ufid=cf_agent.ufid,
                batch_id=batch.batch_id,
                num_packs=10,
                invoice_no="INV-NA",
                invoice_date=date.today(),
            ),
            fake_request,
        )
    assert exc.value.detail["code"] == "FIRM_NOT_APPROVED"


async def test_invoice_uniqueness_enforced(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)

    payload = OutwardDispatchRequest(
        to_ufid=cf_agent.ufid,
        batch_id=batch.batch_id,
        num_packs=10,
        invoice_no="INV-DUP",
        invoice_date=date.today(),
    )
    await svc.dispatch_outward(manufacturer, payload, fake_request)

    with pytest.raises(HTTPException) as exc:
        await svc.dispatch_outward(manufacturer, payload, fake_request)
    assert exc.value.detail["code"] == "DUPLICATE_INVOICE"


# ── Accept / reject / cancel ────────────────────────────────────────────────

async def test_accept_credits_receiver(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    txn = await svc.dispatch_outward(
        manufacturer,
        OutwardDispatchRequest(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=200,
            invoice_no="INV-AC", invoice_date=date.today(),
        ),
        fake_request,
    )

    confirmed = await svc.accept(txn.txn_id, cf_agent, AcceptRequest(), fake_request)
    assert confirmed.status == TxnStatusEnum.CONFIRMED

    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 300
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 200


async def test_reject_reverts_to_sender(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    txn = await svc.dispatch_outward(
        manufacturer,
        OutwardDispatchRequest(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=120,
            invoice_no="INV-RJ", invoice_date=date.today(),
        ),
        fake_request,
    )

    rejected = await svc.reject(
        txn.txn_id, cf_agent,
        RejectRequest(reason_code=AckReasonCodeEnum.NEVER_RECEIVED, note="No truck arrived"),
        fake_request,
    )
    assert rejected.status == TxnStatusEnum.REJECTED

    # Manufacturer fully restored, C&F never gained anything
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 500
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 0

    # qty_released rolled back
    refreshed = await db.get(BatchRegistry, batch.batch_id)
    assert refreshed.qty_released == 0


async def test_cancel_by_sender_reverts(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    txn = await svc.dispatch_outward(
        manufacturer,
        OutwardDispatchRequest(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=80,
            invoice_no="INV-CX", invoice_date=date.today(),
        ),
        fake_request,
    )

    cancelled = await svc.cancel(
        txn.txn_id, manufacturer,
        CancelRequest(reason_code=AckReasonCodeEnum.DATA_ENTRY_ERROR, note="Wrong qty"),
        fake_request,
    )
    assert cancelled.status == TxnStatusEnum.CANCELLED

    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 500


async def test_cancel_by_receiver_forbidden(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    txn = await svc.dispatch_outward(
        manufacturer,
        OutwardDispatchRequest(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=10,
            invoice_no="INV-CF", invoice_date=date.today(),
        ),
        fake_request,
    )

    with pytest.raises(HTTPException) as exc:
        await svc.cancel(
            txn.txn_id, cf_agent,
            CancelRequest(reason_code=AckReasonCodeEnum.OTHER, note="nope"),
            fake_request,
        )
    assert exc.value.detail["code"] == "ROLE_FORBIDDEN"


async def test_double_acknowledge_blocked(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    txn = await svc.dispatch_outward(
        manufacturer,
        OutwardDispatchRequest(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=10,
            invoice_no="INV-DA", invoice_date=date.today(),
        ),
        fake_request,
    )
    await svc.accept(txn.txn_id, cf_agent, AcceptRequest(), fake_request)

    with pytest.raises(HTTPException) as exc:
        await svc.reject(
            txn.txn_id, cf_agent,
            RejectRequest(reason_code=AckReasonCodeEnum.OTHER, note="too late"),
            fake_request,
        )
    assert exc.value.detail["code"] == "ALREADY_FINALIZED"


# ── Returns ─────────────────────────────────────────────────────────────────

async def _confirm_dispatch(svc, mfr, cf, batch, qty, invoice, fake_request):
    """Helper: dispatch + confirm, leaving stock on the C&F."""
    txn = await svc.dispatch_outward(
        mfr,
        OutwardDispatchRequest(
            to_ufid=cf.ufid, batch_id=batch.batch_id, num_packs=qty,
            invoice_no=invoice, invoice_date=date.today(),
        ),
        fake_request,
    )
    await svc.accept(txn.txn_id, cf, AcceptRequest(), fake_request)
    return txn


async def test_full_return_round_trip(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    await _confirm_dispatch(svc, manufacturer, cf_agent, batch, 200, "INV-OUT-1", fake_request)

    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 200

    # C&F initiates a full 200-unit return
    rtn = await svc.initiate_return(
        cf_agent,
        ReturnInitiateRequest(
            to_ufid=manufacturer.ufid,
            batch_id=batch.batch_id,
            num_packs=200,
            invoice_no="RET-001",
            invoice_date=date.today(),
            return_reason_code=ReturnReasonCodeEnum.OVERSTOCK,
        ),
        fake_request,
    )
    # On INITIATED: C&F drained, manufacturer not yet credited
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 0
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 300

    # Manufacturer accepts → credit lands
    await svc.accept(rtn.txn_id, manufacturer, AcceptRequest(), fake_request)
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 500
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 0

    refreshed = await db.get(BatchRegistry, batch.batch_id)
    assert refreshed.qty_released == 0  # back to original


async def test_partial_returns_sum_correctly(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    await _confirm_dispatch(svc, manufacturer, cf_agent, batch, 300, "INV-PR", fake_request)

    # Two partial returns: 100 + 50 of 300 held
    for i, qty in enumerate([100, 50]):
        rtn = await svc.initiate_return(
            cf_agent,
            ReturnInitiateRequest(
                to_ufid=manufacturer.ufid,
                batch_id=batch.batch_id,
                num_packs=qty,
                invoice_no=f"RET-PR-{i}",
                invoice_date=date.today(),
                return_reason_code=ReturnReasonCodeEnum.EXPIRED,
            ),
            fake_request,
        )
        await svc.accept(rtn.txn_id, manufacturer, AcceptRequest(), fake_request)

    # 300 - 100 - 50 = 150 still at C&F
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 150
    # Manufacturer: 200 (from dispatch out) + 100 + 50 returns = 350
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 350


async def test_return_more_than_held_blocked(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    await _confirm_dispatch(svc, manufacturer, cf_agent, batch, 50, "INV-RT", fake_request)

    with pytest.raises(HTTPException) as exc:
        await svc.initiate_return(
            cf_agent,
            ReturnInitiateRequest(
                to_ufid=manufacturer.ufid,
                batch_id=batch.batch_id,
                num_packs=100,  # only holds 50
                invoice_no="RET-OVER",
                invoice_date=date.today(),
                return_reason_code=ReturnReasonCodeEnum.OTHER,
            ),
            fake_request,
        )
    assert exc.value.detail["code"] == "STOCK_INSUFFICIENT"


async def test_return_rejected_by_manufacturer(
    db, manufacturer, cf_agent, seed_drug, fake_request, cleanup_db
):
    svc = InventoryService(db)
    batch = await _register_batch(svc, manufacturer, seed_drug, fake_request, 500)
    await _confirm_dispatch(svc, manufacturer, cf_agent, batch, 200, "INV-RR", fake_request)

    rtn = await svc.initiate_return(
        cf_agent,
        ReturnInitiateRequest(
            to_ufid=manufacturer.ufid,
            batch_id=batch.batch_id,
            num_packs=80,
            invoice_no="RET-RR",
            invoice_date=date.today(),
            return_reason_code=ReturnReasonCodeEnum.DAMAGED,
        ),
        fake_request,
    )
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 120  # mid-flight

    rejected = await svc.reject(
        rtn.txn_id, manufacturer,
        RejectRequest(reason_code=AckReasonCodeEnum.NEVER_RECEIVED,
                      note="Box never arrived"),
        fake_request,
    )
    assert rejected.status == TxnStatusEnum.REJECTED

    # Goods bounce back to the C&F (manufacturer never received them)
    assert await _stock(db, cf_agent.node_id, batch.batch_id) == 200
    assert await _stock(db, manufacturer.node_id, batch.batch_id) == 300
