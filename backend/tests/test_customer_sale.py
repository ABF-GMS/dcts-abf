"""
Integration tests for the retailer → customer terminal sale.

These build the batch/ledger/authorization graph directly via the ORM (the
BatchRegisterRequest path is manufacturer-SKU-driven and out of scope here),
then exercise InventoryService.sell_to_customer end to end against the real DB.
"""
from datetime import date, datetime, timedelta, timezone

import pytest
import ulid
from sqlalchemy import select

from models.batch_registry import BatchRegistry
from models.customer_sale import CustomerSale
from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    StrengthUnitEnum,
)
from models.firm_drug_authorization import FirmDrugAuthorization
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.stock_ledger import StockLedger
from routers.reports import ReportFilters, current_stock, filter_options
from schemas.inventory import CustomerSaleRequest
from services.inventory_service import InventoryService

pytestmark = pytest.mark.asyncio


def _now():
    return datetime.now(timezone.utc)


async def _stocked_batch(db, manufacturer, retailer, drug, *, qty_in_hand, authorize=True):
    """Create a batch produced by `manufacturer`, with `qty_in_hand` units sitting
    in `retailer`'s ledger, optionally authorizing the retailer for the drug."""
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

    batch = BatchRegistry(
        batch_id=str(ulid.new()),
        manufacturer_id=manufacturer.node_id,
        mfr_sku_id=sku.sku_id,
        drug_code=drug.drug_code,
        batch_no=f"BATCH-{ulid.new().str[-6:]}",
        mfg_date=date.today() - timedelta(days=10),
        expiry_date=date.today() + timedelta(days=365),
        pack_size=1,
        qty_produced=qty_in_hand,
        qty_released=qty_in_hand,
    )
    db.add(batch)

    db.add(StockLedger(
        ledger_id=str(ulid.new()),
        node_id=retailer.node_id,
        batch_id=batch.batch_id,
        drug_code=drug.drug_code,
        qty_in_hand=qty_in_hand,
        last_updated=_now(),
    ))

    if authorize:
        db.add(FirmDrugAuthorization(
            authorization_id=str(ulid.new()),
            node_id=retailer.node_id,
            drug_code=drug.drug_code,
            doc_s3_key="s3://demo-dcts/auth.pdf",
            doc_expires_at=date.today() + timedelta(days=365),
            status=MfrFormulationStatusEnum.ACTIVE,
        ))

    await db.commit()
    return batch


async def _qty(db, node_id, batch_id) -> int:
    row = (await db.execute(
        select(StockLedger).where(
            StockLedger.node_id == node_id, StockLedger.batch_id == batch_id,
        )
    )).scalar_one_or_none()
    return row.qty_in_hand if row else 0


def _dispense_request(batch_id: str, units: int, invoice_no: str) -> CustomerSaleRequest:
    return CustomerSaleRequest(
        batch_id=batch_id, units_dispensed=units, customer_name="Walk-in Patient",
        prescriber_name="Dr Test", prescriber_registration_no="REG-001",
        prescription_doc_s3_key="s3://demo-dcts/prescriptions/test.pdf",
        # Demo keys are not readable from S3, so the date is the hand-entered one.
        prescription_date=date.today() - timedelta(days=2),
        invoice_no=invoice_no, invoice_date=date.today(),
    )


def _report_filters(**overrides) -> ReportFilters:
    defaults = {
        "date_from": None,
        "date_to": None,
        "drug_code": None,
        "dosage_form": None,
        "strength_value": None,
        "strength_unit": None,
        "batch_no": None,
        "manufacturer_id": None,
        "firm_id": None,
    }
    defaults.update(overrides)
    return ReportFilters(**defaults)


async def test_customer_sale_decrements_ledger(
    db, manufacturer, retailer, seed_drug, fake_request
):
    batch = await _stocked_batch(db, manufacturer, retailer, seed_drug, qty_in_hand=100)
    svc = InventoryService(db)

    resp = await svc.sell_to_customer(
        retailer,
        _dispense_request(batch.batch_id, 30, "CS-001"),
        fake_request,
    )

    assert resp.qty == 30
    assert resp.customer_name == "Walk-in Patient"
    assert await _qty(db, retailer.node_id, batch.batch_id) == 70

    # The sale is recorded in customer_sale, not transaction_log.
    sale = (await db.execute(
        select(CustomerSale).where(CustomerSale.sale_id == resp.sale_id)
    )).scalar_one()
    assert sale.qty == 30


async def test_customer_sale_oversell_blocked(
    db, manufacturer, retailer, seed_drug, fake_request
):
    batch = await _stocked_batch(db, manufacturer, retailer, seed_drug, qty_in_hand=10)
    svc = InventoryService(db)

    with pytest.raises(Exception) as exc:
        await svc.sell_to_customer(
            retailer,
            _dispense_request(batch.batch_id, 50, "CS-002"),
            fake_request,
        )
    assert "STOCK_INSUFFICIENT" in str(exc.value.detail)
    assert await _qty(db, retailer.node_id, batch.batch_id) == 10


async def test_customer_sale_unauthorized_drug_blocked(
    db, manufacturer, retailer, seed_drug, fake_request
):
    batch = await _stocked_batch(
        db, manufacturer, retailer, seed_drug, qty_in_hand=100, authorize=False,
    )
    svc = InventoryService(db)

    with pytest.raises(Exception) as exc:
        await svc.sell_to_customer(
            retailer,
            _dispense_request(batch.batch_id, 5, "CS-003"),
            fake_request,
        )
    assert "DRUG_NOT_AUTHORIZED" in str(exc.value.detail)


async def test_current_stock_report_filters_and_options(
    db, manufacturer, retailer, seed_drug
):
    batch = await _stocked_batch(db, manufacturer, retailer, seed_drug, qty_in_hand=100)

    filtered = await current_stock(
        _report_filters(batch_no=batch.batch_no, dosage_form="TABLET"), db, retailer,
    )
    assert len(filtered.data) == 1
    assert filtered.data[0]["batch_no"] == batch.batch_no
    assert filtered.data[0]["formulation"] == "TABLET 500.0000 MG"

    no_match = await current_stock(_report_filters(batch_no="missing"), db, retailer)
    assert no_match.data == []

    options = await filter_options(db, retailer)
    assert options.data["drugs"] == [{"drug_code": seed_drug.drug_code, "name": seed_drug.generic_name}]
    assert options.data["formulations"][0]["label"] == "TABLET 500.0000 MG"


async def test_hospital_can_dispense_authorized_stock(
    db, manufacturer, hospital, seed_drug, fake_request
):
    batch = await _stocked_batch(db, manufacturer, hospital, seed_drug, qty_in_hand=100)
    response = await InventoryService(db).sell_to_customer(
        hospital,
        _dispense_request(batch.batch_id, 25, "CS-HOSP-001"),
        fake_request,
    )

    assert response.qty == 25
    assert await _qty(db, hospital.node_id, batch.batch_id) == 75


async def test_de_addiction_center_can_dispense_authorized_stock(
    db, manufacturer, de_addiction_center, seed_drug, fake_request
):
    batch = await _stocked_batch(
        db, manufacturer, de_addiction_center, seed_drug, qty_in_hand=100,
    )
    response = await InventoryService(db).sell_to_customer(
        de_addiction_center,
        _dispense_request(batch.batch_id, 25, "CS-DAC-001"),
        fake_request,
    )

    assert response.qty == 25
    assert await _qty(db, de_addiction_center.node_id, batch.batch_id) == 75


async def test_non_dispensing_firm_cannot_sell_to_customer(
    db, manufacturer, retailer, seed_drug, fake_request
):
    batch = await _stocked_batch(db, manufacturer, retailer, seed_drug, qty_in_hand=100)
    svc = InventoryService(db)

    # A manufacturer cannot sell to a customer.
    with pytest.raises(Exception) as exc:
        await svc.sell_to_customer(
            manufacturer,
            _dispense_request(batch.batch_id, 5, "CS-004"),
            fake_request,
        )
    assert "ROLE_FORBIDDEN" in str(exc.value.detail)
