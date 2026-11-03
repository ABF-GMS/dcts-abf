"""
Tests for excess-stock alerts (Tramadol/Tapentadol OSD, per licensee category)
and license-expiry behavior on existing-stock transactions.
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
from services.inventory_service import InventoryService
from services import firm_drug_authorization_service
from schemas.firm_drug_authorizations import DrugAuthorizationCreateRequest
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


# ── License expiry ─────────────────────────────────────────────────────────

async def test_expired_license_allows_existing_stock_sale(db, manufacturer, retailer, seed_drug, fake_request):
    retailer.license_validity = date.today() - timedelta(days=210)
    await db.commit()
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    svc = InventoryService(db)
    resp = await svc.sell_to_customer(
        retailer,
        CustomerSaleRequest(batch_id=batch.batch_id, units_dispensed=10,
                            customer_name="Walk-in", prescriber_name="Dr Test",
                            prescriber_registration_no="REG-001",
                            prescription_doc_s3_key="s3://demo-dcts/prescriptions/test.pdf",
                            prescription_date=date.today() - timedelta(days=2),
                            invoice_no="L-1", invoice_date=date.today()),
        fake_request,
    )
    assert resp.qty == 10


async def test_cf_drug_licence_covers_multiple_drugs_and_is_required(
    db, cf_agent, seed_drug, admin,
):
    """One C&F drug licence can cover multiple named molecules."""
    first = ProductMaster(
        drug_code="CF-LIC-001", generic_name="C&F Licence Test Drug One",
        schedule_class=seed_drug.schedule_class,
    )
    second = ProductMaster(
        drug_code="CF-LIC-002", generic_name="C&F Licence Test Drug Two",
        schedule_class=seed_drug.schedule_class,
    )
    db.add_all([first, second])
    await db.flush()

    await firm_drug_authorization_service.authorization_create(
        db, cf_agent,
        DrugAuthorizationCreateRequest(
            drug_codes=[first.drug_code, second.drug_code],
            doc_s3_key="firm-drug-auth/cf-test.pdf",
            doc_expires_at=date.today() + timedelta(days=365),
            license_no="CF-DRUG-001",
            license_authority="Punjab Drug Control",
        ),
    )
    rows = (await db.execute(
        select(FirmDrugAuthorization).where(
            FirmDrugAuthorization.node_id == cf_agent.node_id,
        )
    )).scalars().all()
    rows = [row for row in rows if row.license_no == "CF-DRUG-001"]
    assert len(rows) == 2
    assert len({row.license_group_id for row in rows}) == 1

    result = await firm_drug_authorization_service.reviewer_group_action(
        db, admin, rows[0].license_group_id, "approve", "Licence verified",
    )
    assert result.total == 2
    assert {item.status for item in result.items} == {MfrFormulationStatusEnum.ACTIVE}
    await firm_drug_authorization_service.assert_drug_authorized(
        db, cf_agent, first.drug_code,
    )
    with pytest.raises(ValueError, match="no authorization"):
        await firm_drug_authorization_service.assert_drug_authorized(
            db, cf_agent, "NOT-LICENSED",
        )


# ── HTTP layer: the alerts endpoint with no filters ─────────────────────────

async def test_stock_alerts_endpoint_works_without_filters(db, admin, manufacturer, retailer):
    """`GET /admin/stock/alerts` must answer when neither filter is supplied.

    The admin screen opens with its licensee-type filter on "all", which sends
    no `node_type` at all, so the unfiltered call is the one every page load
    makes. A stray `else:` branch once attached itself to the `node_type`
    filter here and raised NameError on exactly that path, leaving the screen
    broken until a type was picked — hence this test drives the endpoint, not
    `compute_excess_stock`, which never saw the fault.
    """
    import httpx
    import main
    from core.database import get_db
    from routers import admin_stocks

    await _hold(db, manufacturer, retailer, drug_code="MOL-014",
                dosage=DosageFormEnum.TABLET, units=900)

    async def _db():
        yield db

    main.app.dependency_overrides[get_db] = _db
    main.app.dependency_overrides[admin_stocks._admin_dep.dependency] = lambda: admin
    try:
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            unfiltered = await client.get("/v1/admin/stock/alerts")
            by_type = await client.get("/v1/admin/stock/alerts?node_type=RETAILER")
            by_district = await client.get("/v1/admin/stock/alerts?district=Ludhiana")
    finally:
        main.app.dependency_overrides.clear()

    assert unfiltered.status_code == 200, unfiltered.text
    assert by_type.status_code == 200, by_type.text
    assert by_district.status_code == 200, by_district.text

    # 900 tablets of Tramadol is over the 500-unit retailer cap, so the
    # unfiltered call must surface it rather than merely not crashing.
    rows = unfiltered.json()["data"]["items"]
    assert any(
        row["node_id"] == retailer.node_id and row["drug_code"] == "MOL-014"
        for row in rows
    ), rows
    assert unfiltered.json()["data"]["counts"]["HIGH"] == len(rows)
