"""
C&F agents creating inventory for out-of-state manufacturers.

Punjab's tracked chain starts at its C&F agents: a C&F records the out-of-state
manufacturer it buys from, registers a molecule approval and SKU for it, then
registers the batch. The batch belongs to that manufacturer while the stock
lands in the C&F agent's own ledger.
"""
from datetime import date, timedelta

import pytest
import ulid
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from models.batch_registry import BatchRegistry
from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    StrengthUnitEnum,
)
from models.geography_district import GeographyDistrict
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.node_registry import NodeRegistry
from models.stock_ledger import StockLedger
from schemas.external_manufacturers import ExternalManufacturerCreateRequest
from schemas.inventory import BatchRegisterRequest
from services import external_manufacturer_service as ext
from services.inventory_service import InventoryService

pytestmark = pytest.mark.asyncio


def _create_request(**overrides) -> ExternalManufacturerCreateRequest:
    body = dict(
        trade_name="Himalaya Formulations",
        legal_name="Himalaya Formulations Pvt Ltd",
        license_no=f"HP-MFG-{ulid.new().str[-6:]}",
        license_authority="Himachal Pradesh Drug Controller",
        license_validity=date.today() + timedelta(days=365),
        address="Plot 14, Baddi Industrial Area",
        district="Solan",
        state="Himachal Pradesh",
        pincode="173205",
        contact_name="R Kumar",
        contact_phone="9812345678",
        contact_email="supply@himalaya-pharma.example.com",
    )
    body.update(overrides)
    return ExternalManufacturerCreateRequest(**body)


async def _external_mfr(db, cf_agent, **overrides) -> NodeRegistry:
    item = await ext.create_external_manufacturer(db, cf_agent, _create_request(**overrides))
    return await db.get(NodeRegistry, item.node_id)


async def _active_sku(db, mfr: NodeRegistry, drug_code: str) -> ManufacturerSku:
    approval = ManufacturerMoleculeApproval(
        approval_id=str(ulid.new()),
        mfr_node_id=mfr.node_id,
        drug_code=drug_code,
        doc_s3_key="s3://demo-dcts/approval.pdf",
        doc_expires_at=date.today() + timedelta(days=365),
        status=MfrFormulationStatusEnum.ACTIVE,
    )
    db.add(approval)
    await db.flush()
    sku = ManufacturerSku(
        sku_id=str(ulid.new()), approval_id=approval.approval_id,
        dosage_form=DosageFormEnum.TABLET, strength_value=100,
        strength_unit=StrengthUnitEnum.MG,
    )
    db.add(sku)
    await db.commit()
    return sku


def _batch_request(sku_id: str, **overrides) -> BatchRegisterRequest:
    body = dict(
        mfr_sku_id=sku_id, batch_no=f"EXT-{ulid.new().str[-6:]}",
        mfg_date=date.today() - timedelta(days=5),
        expiry_date=date.today() + timedelta(days=500),
        pack_size=10, num_packs=50,
    )
    body.update(overrides)
    return BatchRegisterRequest(**body)


# ── Recording the manufacturer ──────────────────────────────────────────────

async def test_cf_records_an_out_of_state_manufacturer(db, cf_agent):
    item = await ext.create_external_manufacturer(db, cf_agent, _create_request())

    assert item.state == "Himachal Pradesh"
    assert item.ufid and item.ufid.startswith("MFR-")

    node = await db.get(NodeRegistry, item.node_id)
    assert node.is_external_manufacturer is True
    assert node.node_type == NodeTypeEnum.MANUFACTURER
    assert node.status == NodeStatusEnum.APPROVED
    assert node.cognito_sub is None, "an external manufacturer can never sign in"
    assert node.created_by_node_id == cf_agent.node_id

    # The out-of-state district is created inactive so it stays out of the
    # Punjab dropdowns.
    district = await db.get(GeographyDistrict, node.district_id)
    assert (district.state, district.name, district.is_active) == (
        "Himachal Pradesh", "Solan", False,
    )


async def test_punjab_manufacturer_is_rejected(db, cf_agent):
    with pytest.raises(HTTPException) as exc:
        await ext.create_external_manufacturer(
            db, cf_agent, _create_request(state="Punjab", district="Ludhiana"))
    assert exc.value.detail["code"] == "PUNJAB_MANUFACTURER"


async def test_expired_licence_is_rejected_by_the_schema():
    with pytest.raises(ValidationError, match="already expired"):
        _create_request(license_validity=date.today() - timedelta(days=1))


async def test_only_cf_agents_may_record_manufacturers(db, manufacturer, retailer):
    for actor in (manufacturer, retailer):
        with pytest.raises(HTTPException) as exc:
            await ext.create_external_manufacturer(db, actor, _create_request())
        assert exc.value.detail["code"] == "ROLE_FORBIDDEN"


async def test_duplicate_licence_for_the_same_cf_is_rejected(db, cf_agent):
    first = _create_request()
    await ext.create_external_manufacturer(db, cf_agent, first)
    with pytest.raises(HTTPException) as exc:
        await ext.create_external_manufacturer(
            db, cf_agent, _create_request(license_no=first.license_no))
    assert exc.value.detail["code"] == "DUPLICATE_MANUFACTURER"


async def test_listing_only_returns_your_own(db, cf_agent, second_cf_agent):
    mine = await ext.create_external_manufacturer(db, cf_agent, _create_request())
    await ext.create_external_manufacturer(
        db, second_cf_agent, _create_request(trade_name="Other Pharma"))

    items = await ext.list_external_manufacturers(db, cf_agent)
    assert [i.node_id for i in items] == [mine.node_id]


async def test_acting_for_another_firms_manufacturer_is_refused(
    db, cf_agent, second_cf_agent,
):
    theirs = await _external_mfr(db, second_cf_agent)
    with pytest.raises(HTTPException) as exc:
        await ext.load_acting_manufacturer(db, cf_agent, theirs.node_id)
    assert exc.value.detail["code"] == "MANUFACTURER_FORBIDDEN"


# ── Registering the batch ───────────────────────────────────────────────────

async def test_cf_batch_belongs_to_the_manufacturer_but_stocks_the_cf(
    db, cf_agent, seed_drug, fake_request,
):
    external = await _external_mfr(db, cf_agent)
    sku = await _active_sku(db, external, seed_drug.drug_code)

    batch = await InventoryService(db).register_batch(
        cf_agent, _batch_request(sku.sku_id, mfr_node_id=external.node_id), fake_request)

    assert batch.qty_produced == 500
    row = await db.get(BatchRegistry, batch.batch_id)
    assert row.manufacturer_id == external.node_id, "the batch is the manufacturer's"
    # The goods never sat with the manufacturer inside DCTS, so the released
    # counter stays at zero and leaves room for a later write-off.
    assert row.qty_released == 0

    held_by_cf = await db.scalar(
        select(StockLedger.qty_in_hand).where(
            StockLedger.node_id == cf_agent.node_id,
            StockLedger.batch_id == batch.batch_id,
        )
    )
    assert held_by_cf == 500
    held_by_mfr = await db.scalar(
        select(StockLedger.qty_in_hand).where(
            StockLedger.node_id == external.node_id,
            StockLedger.batch_id == batch.batch_id,
        )
    )
    assert held_by_mfr is None, "the out-of-state manufacturer holds nothing"


async def test_cf_must_name_a_manufacturer(db, cf_agent, seed_drug, fake_request):
    external = await _external_mfr(db, cf_agent)
    sku = await _active_sku(db, external, seed_drug.drug_code)

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).register_batch(
            cf_agent, _batch_request(sku.sku_id), fake_request)
    assert exc.value.detail["code"] == "MANUFACTURER_REQUIRED"


async def test_cf_cannot_register_for_a_manufacturer_it_did_not_record(
    db, cf_agent, second_cf_agent, seed_drug, fake_request,
):
    theirs = await _external_mfr(db, second_cf_agent)
    sku = await _active_sku(db, theirs, seed_drug.drug_code)

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).register_batch(
            cf_agent, _batch_request(sku.sku_id, mfr_node_id=theirs.node_id), fake_request)
    assert exc.value.detail["code"] == "MANUFACTURER_FORBIDDEN"


async def test_cf_without_drug_authorization_is_blocked(
    db, retailer, seed_drug, fake_request, admin,
):
    """A C&F holding the stock needs the same authorization as receiving it.

    `retailer` is used as a stand-in for an unauthorized firm type, so this
    also pins the role guard.
    """
    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).register_batch(
            retailer, _batch_request("whatever"), fake_request)
    assert exc.value.detail["code"] == "ROLE_FORBIDDEN"


async def test_manufacturer_path_is_unchanged(db, manufacturer, seed_drug, fake_request):
    sku = await _active_sku(db, manufacturer, seed_drug.drug_code)
    batch = await InventoryService(db).register_batch(
        manufacturer, _batch_request(sku.sku_id), fake_request)

    row = await db.get(BatchRegistry, batch.batch_id)
    assert row.manufacturer_id == manufacturer.node_id
    held = await db.scalar(
        select(StockLedger.qty_in_hand).where(
            StockLedger.node_id == manufacturer.node_id,
            StockLedger.batch_id == batch.batch_id,
        )
    )
    assert held == 500


async def test_manufacturer_cannot_register_for_someone_else(
    db, manufacturer, cf_agent, seed_drug, fake_request,
):
    external = await _external_mfr(db, cf_agent)
    sku = await _active_sku(db, external, seed_drug.drug_code)

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).register_batch(
            manufacturer, _batch_request(sku.sku_id, mfr_node_id=external.node_id),
            fake_request)
    assert exc.value.detail["code"] == "MANUFACTURER_FORBIDDEN"


async def test_preview_reports_the_manufacturer_and_writes_nothing(
    db, cf_agent, seed_drug,
):
    external = await _external_mfr(db, cf_agent)
    sku = await _active_sku(db, external, seed_drug.drug_code)

    result = await InventoryService(db).validate_batch(
        cf_agent, _batch_request(sku.sku_id, mfr_node_id=external.node_id))

    assert result.ok, result.errors
    assert result.summary.manufacturer_name == external.trade_name
    assert result.summary.manufacturer_state == "Himachal Pradesh"
    assert result.summary.qty_units == 500
    assert await db.scalar(select(BatchRegistry.batch_id).limit(1)) is None


async def test_batch_numbers_are_scoped_per_manufacturer(
    db, cf_agent, seed_drug, fake_request,
):
    first = await _external_mfr(db, cf_agent)
    second = await _external_mfr(db, cf_agent, trade_name="Second Pharma")
    sku_one = await _active_sku(db, first, seed_drug.drug_code)
    sku_two = await _active_sku(db, second, seed_drug.drug_code)
    svc = InventoryService(db)

    await svc.register_batch(
        cf_agent, _batch_request(sku_one.sku_id, batch_no="SHARED-1",
                                 mfr_node_id=first.node_id), fake_request)
    # Same number under a different manufacturer is fine…
    await svc.register_batch(
        cf_agent, _batch_request(sku_two.sku_id, batch_no="SHARED-1",
                                 mfr_node_id=second.node_id), fake_request)
    # …but not twice under the same one.
    with pytest.raises(HTTPException) as exc:
        await svc.register_batch(
            cf_agent, _batch_request(sku_one.sku_id, batch_no="SHARED-1",
                                     mfr_node_id=first.node_id), fake_request)
    assert exc.value.detail["code"] == "DUPLICATE_BATCH"
