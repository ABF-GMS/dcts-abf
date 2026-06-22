"""
Tests for excess-stock alerts (Tramadol/Tapentadol OSD, per licensee category)
and the 6-month license grace period on transactions.
"""
from datetime import date, datetime, timedelta, timezone

import pytest
import ulid
from sqlalchemy import select

from models.batch_registry import BatchRegistry
from models.enums import DosageFormEnum, MfrFormulationStatusEnum, StrengthUnitEnum
from models.firm_drug_authorization import FirmDrugAuthorization
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from schemas.inventory import CustomerSaleRequest
from services.inventory_service import InventoryService, _add_months
from services.stock_alert_service import compute_excess_stock

pytestmark = pytest.mark.asyncio


async def _hold(db, manufacturer, holder, *, drug_code, dosage, units, authorize=True):
    """Put `units` of (drug_code, dosage) into `holder`'s ledger."""
    approval = ManufacturerMoleculeApproval(
        approval_id=str(ulid.new()), mfr_node_id=manufacturer.node_id,
        drug_code=drug_code, xln_id=f"XLN-{ulid.new().str[-8:]}",
        doc_s3_key="s3://demo/a.pdf", doc_expires_at=date.today() + timedelta(days=365),
        status=MfrFormulationStatusEnum.ACTIVE,
    )
    db.add(approval); await db.flush()
    sku = ManufacturerSku(
        sku_id=str(ulid.new()), approval_id=approval.approval_id,
        dosage_form=dosage, strength_value=50, strength_unit=StrengthUnitEnum.MG,
    )
    db.add(sku); await db.flush()
    batch = BatchRegistry(
        batch_id=str(ulid.new()), manufacturer_id=manufacturer.node_id,
        mfr_sku_id=sku.sku_id, drug_code=drug_code, batch_no=f"B-{ulid.new().str[-6:]}",
        mfg_date=date.today() - timedelta(days=10), expiry_date=date.today() + timedelta(days=365),
        pack_size=1, qty_produced=units, qty_released=units,
    )
    db.add(batch)
    db.add(StockLedger(
        ledger_id=str(ulid.new()), node_id=holder.node_id, batch_id=batch.batch_id,
        drug_code=drug_code, qty_in_hand=units,
        last_updated=datetime.now(timezone.utc),
    ))
    if authorize:
        db.add(FirmDrugAuthorization(
            authorization_id=str(ulid.new()), node_id=holder.node_id, drug_code=drug_code,
            doc_s3_key="s3://demo/auth.pdf", doc_expires_at=date.today() + timedelta(days=365),
            status=MfrFormulationStatusEnum.ACTIVE,
        ))
    await db.commit()
    return batch


# ── Excess stock ──────────────────────────────────────────────────────────

async def test_excess_retailer_over_500_tramadol_osd(db, manufacturer, retailer):
    await _hold(db, manufacturer, retailer, drug_code="MOL-014",
                dosage=DosageFormEnum.TABLET, units=600)
    alerts = await compute_excess_stock(db, retailer)
    assert len(alerts) == 1
    assert alerts[0]["drug_code"] == "MOL-014"
    assert alerts[0]["qty"] == 600
    assert alerts[0]["high_stock_threshold"] == 500


async def test_no_excess_retailer_under_limit(db, manufacturer, retailer):
    await _hold(db, manufacturer, retailer, drug_code="MOL-014",
                dosage=DosageFormEnum.TABLET, units=400)
    assert await compute_excess_stock(db, retailer) == []


async def test_excess_ignores_non_osd_form(db, manufacturer, retailer):
    # 5000 units of Tramadol but as INJECTION — cap only applies to OSD.
    await _hold(db, manufacturer, retailer, drug_code="MOL-014",
                dosage=DosageFormEnum.INJECTION, units=5000)
    assert await compute_excess_stock(db, retailer) == []


async def test_excess_ignores_uncontrolled_drug(db, manufacturer, retailer):
    # Huge stock of a non-listed drug → no alert.
    code = (await db.execute(
        select(ProductMaster.drug_code).where(ProductMaster.drug_code.notin_(["MOL-004", "MOL-014"]))
    )).scalars().first()
    await _hold(db, manufacturer, retailer, drug_code=code,
                dosage=DosageFormEnum.TABLET, units=99999)
    assert await compute_excess_stock(db, retailer) == []


async def test_excess_cf_limit_50000(db, manufacturer, cf_agent):
    await _hold(db, manufacturer, cf_agent, drug_code="MOL-004",
                dosage=DosageFormEnum.CAPSULE, units=60000, authorize=False)
    alerts = await compute_excess_stock(db, cf_agent)
    assert len(alerts) == 1 and alerts[0]["high_stock_threshold"] == 50000


async def test_no_excess_for_manufacturer(db, manufacturer):
    await _hold(db, manufacturer, manufacturer, drug_code="MOL-014",
                dosage=DosageFormEnum.TABLET, units=999999, authorize=False)
    assert await compute_excess_stock(db, manufacturer) == []


# ── License grace ─────────────────────────────────────────────────────────

async def test_license_grace_allows_within_6_months(db, manufacturer, retailer, seed_drug, fake_request):
    retailer.license_validity = date.today() - timedelta(days=90)  # expired 3mo ago
    await db.commit()
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    svc = InventoryService(db)
    resp = await svc.sell_to_customer(
        retailer,
        CustomerSaleRequest(batch_id=batch.batch_id, num_packs=10,
                            customer_name="Walk-in", invoice_no="L-1", invoice_date=date.today()),
        fake_request,
    )
    assert resp.qty == 10


async def test_license_blocked_after_6_months(db, manufacturer, retailer, seed_drug, fake_request):
    retailer.license_validity = date.today() - timedelta(days=210)  # expired ~7mo ago
    await db.commit()
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    svc = InventoryService(db)
    with pytest.raises(Exception) as exc:
        await svc.sell_to_customer(
            retailer,
            CustomerSaleRequest(batch_id=batch.batch_id, num_packs=10,
                                customer_name="Walk-in", invoice_no="L-2", invoice_date=date.today()),
            fake_request,
        )
    assert "LICENSE_EXPIRED" in str(exc.value.detail)
    # Month-clamp sanity (Aug 31 + 6mo → Feb 28/29, not Feb 31).
    assert _add_months(date(2026, 8, 31), 6) == date(2027, 2, 28)
