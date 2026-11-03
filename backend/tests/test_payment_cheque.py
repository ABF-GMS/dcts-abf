"""
Payment mode validation and cheque capture on a stock movement.

Covers: the four maintained payment modes, the conditional cheque rules in the
request schema (number always, photo except on the preview), the DB check that
keeps cheque columns empty for other modes, and that a saved cheque payment is
readable back off the transaction.
"""
from datetime import date

import pytest
import ulid
from pydantic import ValidationError
from sqlalchemy import select, text

from models.enums import PaymentModeEnum
from models.transaction_log import TransactionLog
from schemas.inventory import (
    OutwardDispatchPreviewRequest,
    OutwardDispatchRequest,
    ReturnInitiateRequest,
    ReturnPreviewRequest,
)
from services.inventory_service import InventoryService
from tests.test_preflight import _stock

# Only the persistence tests below are async; the schema tests are plain.
asyncio_test = pytest.mark.asyncio


def _dispatch_kwargs(**overrides) -> dict:
    body = dict(
        to_ufid="TST-CNF-00000", batch_id="b", num_packs=1,
        invoice_no="INV-1", invoice_date=date.today(),
        vehicle_no="PB10AB1234", logistics_partner="Test Logistics",
        invoice_doc_s3_key="s3://demo-dcts/invoice.pdf",
        payment_proof_s3_key="s3://demo-dcts/payment.pdf",
        payment_mode=PaymentModeEnum.UPI, payment_reference="UTR-1",
    )
    body.update(overrides)
    return body


# ── Schema rules ────────────────────────────────────────────────────────────

def test_retired_payment_modes_are_rejected():
    for mode in ("BANK_TRANSFER", "CARD", "CASH", "OTHER", "upi", "crypto"):
        with pytest.raises(ValidationError):
            OutwardDispatchRequest(**_dispatch_kwargs(payment_mode=mode))


def test_each_maintained_mode_is_accepted():
    for mode in (PaymentModeEnum.UPI, PaymentModeEnum.RTGS, PaymentModeEnum.NEFT):
        assert OutwardDispatchRequest(**_dispatch_kwargs(payment_mode=mode)).payment_mode == mode


def test_cheque_requires_number_and_photo():
    with pytest.raises(ValidationError, match="Cheque number is required"):
        OutwardDispatchRequest(**_dispatch_kwargs(payment_mode=PaymentModeEnum.CHEQUE))

    with pytest.raises(ValidationError, match="photo of the cheque is required"):
        OutwardDispatchRequest(**_dispatch_kwargs(
            payment_mode=PaymentModeEnum.CHEQUE, cheque_no="123456"))

    ok = OutwardDispatchRequest(**_dispatch_kwargs(
        payment_mode=PaymentModeEnum.CHEQUE, cheque_no="123456",
        cheque_image_s3_key="s3://demo-dcts/cheque.jpg"))
    assert ok.cheque_no == "123456"


def test_cheque_details_rejected_for_other_modes():
    with pytest.raises(ValidationError, match="only to a cheque payment"):
        OutwardDispatchRequest(**_dispatch_kwargs(
            payment_mode=PaymentModeEnum.NEFT, cheque_no="123456"))
    with pytest.raises(ValidationError, match="only to a cheque payment"):
        OutwardDispatchRequest(**_dispatch_kwargs(
            payment_mode=PaymentModeEnum.UPI,
            cheque_image_s3_key="s3://demo-dcts/cheque.jpg"))


def test_preview_allows_missing_cheque_photo_but_not_the_number():
    """Documents are uploaded only on confirm, so the preview relaxes the photo."""
    preview = OutwardDispatchPreviewRequest(**_dispatch_kwargs(
        payment_mode=PaymentModeEnum.CHEQUE, cheque_no="123456",
        invoice_doc_s3_key=None, payment_proof_s3_key=None))
    assert preview.cheque_image_s3_key is None

    with pytest.raises(ValidationError, match="Cheque number is required"):
        OutwardDispatchPreviewRequest(**_dispatch_kwargs(
            payment_mode=PaymentModeEnum.CHEQUE,
            invoice_doc_s3_key=None, payment_proof_s3_key=None))


def test_return_requests_follow_the_same_cheque_rules():
    body = dict(
        to_ufid="TST-MFR-00000", batch_id="b", num_packs=1,
        invoice_no="RET-1", invoice_date=date.today(),
        vehicle_no="PB10AB1234", logistics_partner="Test Logistics",
        return_reason_code="DAMAGED",
        payment_proof_s3_key="s3://demo-dcts/payment.pdf",
        payment_reference="UTR-1",
    )
    with pytest.raises(ValidationError, match="Cheque number is required"):
        ReturnInitiateRequest(**body, payment_mode=PaymentModeEnum.CHEQUE)
    assert ReturnPreviewRequest(
        **{**body, "payment_proof_s3_key": None},
        payment_mode=PaymentModeEnum.CHEQUE, cheque_no="99",
    ).cheque_no == "99"


# ── Persistence ─────────────────────────────────────────────────────────────

@asyncio_test
async def test_cheque_payment_is_saved_and_read_back(
    db, manufacturer, cf_agent, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=100)
    svc = InventoryService(db)

    txn = await svc.dispatch_outward(manufacturer, OutwardDispatchRequest(**_dispatch_kwargs(
        to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=2,
        invoice_no="INV-CHQ-1",
        payment_mode=PaymentModeEnum.CHEQUE, payment_reference="CHQ-REF-1",
        cheque_no="567890", cheque_image_s3_key="s3://demo-dcts/cheque.jpg",
    )), fake_request)

    assert txn.payment_mode == "CHEQUE"
    assert txn.cheque_no == "567890"
    assert txn.cheque_image_s3_key == "s3://demo-dcts/cheque.jpg"

    row = (await db.execute(
        select(TransactionLog).where(TransactionLog.txn_id == txn.txn_id)
    )).scalar_one()
    assert (row.payment_mode, row.cheque_no) == ("CHEQUE", "567890")


@asyncio_test
async def test_non_cheque_payment_leaves_cheque_columns_empty(
    db, manufacturer, cf_agent, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=100)
    txn = await InventoryService(db).dispatch_outward(
        manufacturer, OutwardDispatchRequest(**_dispatch_kwargs(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=1,
            invoice_no="INV-NEFT-1", payment_mode=PaymentModeEnum.NEFT,
        )), fake_request)
    assert txn.payment_mode == "NEFT"
    assert txn.cheque_no is None and txn.cheque_image_s3_key is None


@asyncio_test
async def test_db_constraint_blocks_cheque_columns_on_other_modes(
    db, manufacturer, cf_agent, seed_drug,
):
    """Belt-and-braces: the schema rule is mirrored by chk_txn_cheque_details."""
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=10)
    with pytest.raises(Exception) as exc:
        await db.execute(
            text("""
                INSERT INTO transaction_log (
                    txn_id, from_node_id, to_node_id, batch_id, drug_code, qty,
                    invoice_no, invoice_date, txn_type, status, logged_by,
                    logged_at, ip_address, payment_mode, cheque_no
                ) VALUES (
                    :txn_id, :from_id, :to_id, :batch_id, :drug, 1,
                    'INV-RAW-1', CURRENT_DATE, 'SALE', 'INITIATED', :from_id,
                    NOW(), '127.0.0.1', 'UPI', '123456'
                )
            """),
            {
                "txn_id": str(ulid.new()), "from_id": manufacturer.node_id,
                "to_id": cf_agent.node_id, "batch_id": batch.batch_id,
                "drug": seed_drug.drug_code,
            },
        )
    assert "chk_txn_cheque_details" in str(exc.value)
    await db.rollback()
