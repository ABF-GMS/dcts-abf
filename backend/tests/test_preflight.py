"""
Integration tests for the preview ("validate") checks on every transaction-
placing flow: batch creation, outward dispatch, return and patient dispensing.

The key guarantees:
  • validate returns every blocking problem at once, plus warnings;
  • validate writes nothing (ledger, transactions, sales, audit rows);
  • the save path still raises the same error codes as before.
"""
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
import ulid
from fastapi import HTTPException
from sqlalchemy import func, select

from conftest import _persist_firm
from models.audit_log import AuditLog
from models.batch_registry import BatchRegistry
from models.customer_sale import CustomerSale
from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    NodeTypeEnum,
    ReturnReasonCodeEnum,
    StrengthUnitEnum,
)
from models.firm_drug_authorization import FirmDrugAuthorization
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from schemas.inventory import (
    BatchRegisterRequest,
    CustomerSalePreviewRequest,
    CustomerSaleRequest,
    OutwardDispatchPreviewRequest,
    OutwardDispatchRequest,
    ReturnPreviewRequest,
)
from services.inventory_service import InventoryService

pytestmark = pytest.mark.asyncio


# ── Fixtures / builders ─────────────────────────────────────────────────────

def _now():
    return datetime.now(timezone.utc)


async def _approved_sku(db, manufacturer, drug) -> ManufacturerSku:
    approval = ManufacturerMoleculeApproval(
        approval_id=str(ulid.new()),
        mfr_node_id=manufacturer.node_id,
        drug_code=drug.drug_code,
        xln_id=f"XLN-{ulid.new().str[-8:]}",
        doc_s3_key="s3://demo-dcts/approval.pdf",
        doc_expires_at=date.today() + timedelta(days=365),
        status=MfrFormulationStatusEnum.ACTIVE,
    )
    db.add(approval)
    await db.flush()
    sku = ManufacturerSku(
        sku_id=str(ulid.new()),
        approval_id=approval.approval_id,
        dosage_form=DosageFormEnum.TABLET,
        strength_value=500,
        strength_unit=StrengthUnitEnum.MG,
    )
    db.add(sku)
    await db.flush()
    return sku


async def _stock(
    db, manufacturer, holder, drug, *,
    units: int, pack_size: int = 10, expiry_in_days: int = 365, authorize: bool = True,
) -> BatchRegistry:
    """A batch made by `manufacturer` with `units` sitting in `holder`'s ledger."""
    sku = await _approved_sku(db, manufacturer, drug)
    held_by_maker = holder.node_id == manufacturer.node_id
    batch = BatchRegistry(
        batch_id=str(ulid.new()),
        manufacturer_id=manufacturer.node_id,
        mfr_sku_id=sku.sku_id,
        drug_code=drug.drug_code,
        batch_no=f"BATCH-{ulid.new().str[-6:]}",
        mfg_date=date.today() - timedelta(days=400),
        expiry_date=date.today() + timedelta(days=expiry_in_days),
        pack_size=pack_size,
        qty_produced=units,
        qty_released=0 if held_by_maker else units,
    )
    db.add(batch)
    db.add(StockLedger(
        ledger_id=str(ulid.new()), node_id=holder.node_id, batch_id=batch.batch_id,
        drug_code=drug.drug_code, qty_in_hand=units, last_updated=_now(),
    ))
    if authorize and holder.node_type != NodeTypeEnum.MANUFACTURER:
        existing = await db.scalar(select(func.count(FirmDrugAuthorization.authorization_id)).where(
            FirmDrugAuthorization.node_id == holder.node_id,
            FirmDrugAuthorization.drug_code == drug.drug_code,
        ))
        if not existing:
            db.add(FirmDrugAuthorization(
                authorization_id=str(ulid.new()), node_id=holder.node_id,
                drug_code=drug.drug_code, doc_s3_key="s3://demo-dcts/auth.pdf",
                doc_expires_at=date.today() + timedelta(days=365),
                status=MfrFormulationStatusEnum.ACTIVE,
            ))
    await db.commit()
    return batch


def _dispatch(batch_id: str, to_ufid: str, packs: int, invoice: str, *, preview: bool = True):
    body = dict(
        to_ufid=to_ufid, batch_id=batch_id, num_packs=packs, invoice_no=invoice,
        invoice_date=date.today(), vehicle_no="PB10AB1234", logistics_partner="Test Logistics",
        payment_mode="UPI", payment_reference="UTR-TEST-001",
    )
    if preview:
        return OutwardDispatchPreviewRequest(**body)
    return OutwardDispatchRequest(
        **body, invoice_doc_s3_key="s3://demo-dcts/invoice.pdf",
        payment_proof_s3_key="s3://demo-dcts/payment.pdf",
    )


def _dispense(batch_id: str, units: int, invoice: str, *, preview: bool = True):
    body = dict(
        batch_id=batch_id, units_dispensed=units, customer_name="Walk-in Patient",
        prescriber_name="Dr Test", prescriber_registration_no="REG-001",
        prescription_date=date.today() - timedelta(days=2),
        invoice_no=invoice, invoice_date=date.today(),
    )
    if preview:
        return CustomerSalePreviewRequest(**body)
    return CustomerSaleRequest(**body, prescription_doc_s3_key="s3://demo-dcts/rx.pdf")


async def _counts(db) -> tuple[int, int, int, int]:
    """(transactions, sales, audit rows, total units in all ledgers)."""
    return (
        await db.scalar(select(func.count(TransactionLog.txn_id))),
        await db.scalar(select(func.count(CustomerSale.sale_id))),
        await db.scalar(select(func.count(AuditLog.log_id))),
        await db.scalar(select(func.coalesce(func.sum(StockLedger.qty_in_hand), 0))),
    )


def _codes(issues) -> set[str]:
    return {issue.code for issue in issues}


# ── Outward dispatch ────────────────────────────────────────────────────────

async def test_validate_dispatch_ok_returns_summary_and_writes_nothing(
    db, manufacturer, cf_agent, seed_drug,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=1000)
    before = await _counts(db)

    result = await InventoryService(db).validate_dispatch(
        manufacturer, _dispatch(batch.batch_id, cf_agent.ufid, 5, "PRE-OK-1"))

    assert result.ok, result.errors
    assert result.errors == []
    assert result.summary.receiver.trade_name == cf_agent.trade_name
    assert result.summary.batch.batch_no == batch.batch_no
    assert result.summary.qty_units == 50
    assert result.summary.qty_in_hand_before == 1000
    assert result.summary.qty_in_hand_after == 950
    assert await _counts(db) == before


async def test_validate_dispatch_collects_every_blocking_error(
    db, manufacturer, retailer, seed_drug,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=100)

    # Retailer can't receive from a manufacturer, isn't authorized for the drug,
    # and 50 packs × 10 exceeds the 100 units in hand — all reported together.
    result = await InventoryService(db).validate_dispatch(
        manufacturer, _dispatch(batch.batch_id, retailer.ufid, 50, "PRE-MULTI-1"))

    assert not result.ok
    assert {"UNSUPPORTED_DESTINATION", "DRUG_NOT_AUTHORIZED", "STOCK_INSUFFICIENT"} <= _codes(result.errors)
    stock = next(e for e in result.errors if e.code == "STOCK_INSUFFICIENT")
    assert stock.field == "num_packs"
    assert stock.params["available_packs"] == 10


async def test_validate_dispatch_unknown_ufid(db, manufacturer, seed_drug):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=100)
    result = await InventoryService(db).validate_dispatch(
        manufacturer, _dispatch(batch.batch_id, "NOPE-00000", 1, "PRE-UFID-1"))
    assert "UNREGISTERED_FIRM" in _codes(result.errors)
    assert result.summary.receiver is None


async def test_validate_dispatch_flags_duplicate_invoice(
    db, manufacturer, cf_agent, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=1000)
    svc = InventoryService(db)
    await svc.dispatch_outward(
        manufacturer, _dispatch(batch.batch_id, cf_agent.ufid, 1, "INV-DUP-1", preview=False),
        fake_request)

    result = await InventoryService(db).validate_dispatch(
        manufacturer, _dispatch(batch.batch_id, cf_agent.ufid, 1, "INV-DUP-1"))
    assert _codes(result.errors) == {"DUPLICATE_INVOICE"}


async def test_dispatch_save_path_still_raises_same_codes(
    db, manufacturer, retailer, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=100)
    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).dispatch_outward(
            manufacturer, _dispatch(batch.batch_id, retailer.ufid, 1, "SAVE-1", preview=False),
            fake_request)
    assert exc.value.status_code == 400
    assert exc.value.detail["code"] == "UNSUPPORTED_DESTINATION"


async def test_dispatch_save_duplicate_invoice_is_clear(
    db, manufacturer, cf_agent, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=1000)
    await InventoryService(db).dispatch_outward(
        manufacturer, _dispatch(batch.batch_id, cf_agent.ufid, 1, "INV-DUP-2", preview=False),
        fake_request)
    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).dispatch_outward(
            manufacturer, _dispatch(batch.batch_id, cf_agent.ufid, 1, "INV-DUP-2", preview=False),
            fake_request)
    assert exc.value.status_code == 409
    assert exc.value.detail["code"] == "DUPLICATE_INVOICE"
    assert exc.value.detail["params"]["invoice_no"] == "INV-DUP-2"


# ── Return ──────────────────────────────────────────────────────────────────

async def test_validate_return_to_wrong_manufacturer(
    db, manufacturer, cf_agent, seed_drug,
):
    other_mfr = await _persist_firm(db, NodeTypeEnum.MANUFACTURER, "mfr2")
    await _approved_sku(db, other_mfr, seed_drug)
    batch = await _stock(db, manufacturer, cf_agent, seed_drug, units=100)
    before = await _counts(db)

    result = await InventoryService(db).validate_return(cf_agent, ReturnPreviewRequest(
        to_ufid=other_mfr.ufid, batch_id=batch.batch_id, num_packs=2,
        invoice_no="RET-1", invoice_date=date.today(), vehicle_no="PB10AB1234",
        logistics_partner="Test Logistics", return_reason_code=ReturnReasonCodeEnum.DAMAGED,
        payment_mode="UPI", payment_reference="UTR-RET-1",
    ))

    assert _codes(result.errors) == {"WRONG_MANUFACTURER"}
    assert result.summary.txn_type.value == "RETURN"
    assert result.summary.qty_in_hand_after == 80
    assert await _counts(db) == before


# ── Patient dispensing ──────────────────────────────────────────────────────

async def test_validate_dispense_ok_with_near_expiry_warning(
    db, manufacturer, retailer, seed_drug,
):
    batch = await _stock(db, manufacturer, retailer, seed_drug, units=100, expiry_in_days=10)
    before = await _counts(db)

    result = await InventoryService(db).validate_dispense(
        retailer, _dispense(batch.batch_id, 30, "BILL-OK-1"))

    assert result.ok, result.errors
    # The preview allows a dispense to be checked before the prescription is
    # attached; it says so rather than staying silent about it.
    assert _codes(result.warnings) == {"NEAR_EXPIRY", "RX_NOT_ATTACHED"}
    assert result.summary.qty_in_hand_before == 100
    assert result.summary.qty_in_hand_after == 70
    assert await _counts(db) == before


async def test_validate_dispense_expired_and_oversell(db, manufacturer, retailer, seed_drug):
    batch = await _stock(db, manufacturer, retailer, seed_drug, units=10, expiry_in_days=-1)
    result = await InventoryService(db).validate_dispense(
        retailer, _dispense(batch.batch_id, 50, "BILL-BAD-1"))
    assert {"BATCH_EXPIRED", "STOCK_INSUFFICIENT"} <= _codes(result.errors)


async def test_validate_dispense_duplicate_bill(
    db, manufacturer, retailer, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, retailer, seed_drug, units=100)
    await InventoryService(db).sell_to_customer(
        retailer, _dispense(batch.batch_id, 1, "BILL-DUP-1", preview=False), fake_request)

    result = await InventoryService(db).validate_dispense(
        retailer, _dispense(batch.batch_id, 1, "BILL-DUP-1"))
    assert _codes(result.errors) == {"DUPLICATE_INVOICE"}


# ── Batch creation ──────────────────────────────────────────────────────────

def _batch_request(sku_id: str, batch_no: str, **overrides) -> BatchRegisterRequest:
    body = dict(
        mfr_sku_id=sku_id, batch_no=batch_no,
        mfg_date=date.today() - timedelta(days=1),
        expiry_date=date.today() + timedelta(days=720),
        pack_size=10, num_packs=100,
    )
    body.update(overrides)
    return BatchRegisterRequest(**body)


async def test_validate_batch_ok_then_duplicate(db, manufacturer, seed_drug, fake_request):
    sku = await _approved_sku(db, manufacturer, seed_drug)
    await db.commit()

    preview = await InventoryService(db).validate_batch(manufacturer, _batch_request(sku.sku_id, "B-NEW-1"))
    assert preview.ok, preview.errors
    assert preview.summary.qty_units == 1000
    assert preview.summary.drug_code == seed_drug.drug_code
    assert preview.summary.strength == "500 MG"
    assert await db.scalar(select(func.count(BatchRegistry.batch_id))) == 0

    await InventoryService(db).register_batch(manufacturer, _batch_request(sku.sku_id, "B-NEW-1"), fake_request)

    again = await InventoryService(db).validate_batch(manufacturer, _batch_request(sku.sku_id, "B-NEW-1"))
    assert _codes(again.errors) == {"DUPLICATE_BATCH"}

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).register_batch(
            manufacturer, _batch_request(sku.sku_id, "B-NEW-1"), fake_request)
    assert exc.value.status_code == 409
    assert exc.value.detail["code"] == "DUPLICATE_BATCH"


async def test_validate_batch_warnings_and_role_guard(db, manufacturer, retailer, seed_drug):
    sku = await _approved_sku(db, manufacturer, seed_drug)
    await db.commit()

    result = await InventoryService(db).validate_batch(manufacturer, _batch_request(
        sku.sku_id, "B-WARN-1",
        mfg_date=date.today() + timedelta(days=2),
        expiry_date=date.today() + timedelta(days=20),
    ))
    assert result.ok
    assert _codes(result.warnings) == {"MFG_DATE_IN_FUTURE", "NEAR_EXPIRY"}

    denied = await InventoryService(db).validate_batch(retailer, _batch_request(sku.sku_id, "B-ROLE-1"))
    assert _codes(denied.errors) == {"ROLE_FORBIDDEN"}


# ── HTTP layer: 422 shape and no audit rows for previews ───────────────────

async def test_validate_endpoint_422_lists_every_field_and_is_not_audited(db, retailer):
    import main
    from core.database import get_db
    from core.deps import require_approved

    async def _db():
        yield db

    main.app.dependency_overrides[get_db] = _db
    main.app.dependency_overrides[require_approved] = lambda: retailer
    try:
        audit_before = await db.scalar(select(func.count(AuditLog.log_id)))
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post("/v1/inventory/customer-sales/validate", json={
                "batch_id": "x", "units_dispensed": 0, "customer_name": "A",
                "prescriber_name": "Dr", "prescriber_registration_no": "R1",
                "invoice_no": "B-1", "invoice_date": date.today().isoformat(),
            })
        assert response.status_code == 422
        error = response.json()["error"]
        assert error["code"] == "VALIDATION_ERROR"
        fields = {item["field"] for item in error["errors"]}
        assert {"units_dispensed", "customer_name"} <= fields
        units = next(item for item in error["errors"] if item["field"] == "units_dispensed")
        assert units["type"] == "greater_than"
        assert units["params"] == {"gt": 0}
        assert response.headers["x-request-id"] == response.json()["meta"]["request_id"]
        assert await db.scalar(select(func.count(AuditLog.log_id))) == audit_before
    finally:
        main.app.dependency_overrides.clear()
