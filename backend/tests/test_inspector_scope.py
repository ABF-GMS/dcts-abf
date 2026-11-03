"""
District scoping for inspectors.

An inspector is bonded to the districts in the inspector_district join table.
These tests pin the gates that previously read only the inspector's own
primary district column, the inventory reads that were state-wide, and the
document viewer that would sign any S3 key.
"""
from datetime import date, timedelta

import pytest
import ulid
from fastapi import HTTPException
from sqlalchemy import select

from conftest import _firm
from models.enums import NodeStatusEnum, NodeTypeEnum
from models.geography_district import GeographyDistrict
from models.inspector_district import InspectorDistrict
from models.node_registry import NodeRegistry
from schemas.inspector import RejectRequest
from schemas.inventory import OutwardDispatchRequest
from services.cognito_service import CognitoService
from services.inspector_documents import assert_document_in_inspector_scope
from services.inspector_service import InspectorService
from services.inventory_service import InventoryService
from tests.test_payment_cheque import _dispatch_kwargs
from tests.test_preflight import _stock

pytestmark = pytest.mark.asyncio


async def _districts(db) -> list[GeographyDistrict]:
    rows = (await db.execute(
        select(GeographyDistrict).order_by(GeographyDistrict.name.asc()).limit(3)
    )).scalars().all()
    assert len(rows) >= 3, "migrations seed 23 Punjab districts"
    return list(rows)


async def _inspector_for(db, districts: list[GeographyDistrict]) -> NodeRegistry:
    """An inspector whose primary district is districts[0], covering them all."""
    node = _firm(NodeTypeEnum.INSPECTOR, "insp", districts[0].district_id)
    node.district = districts[0].name
    db.add(node)
    await db.flush()
    for d in districts:
        db.add(InspectorDistrict(
            district_id=d.district_id,
            inspector_node_id=node.node_id,
            assigned_by_node_id=None,
        ))
    await db.commit()
    await db.refresh(node)
    return node


async def _firm_in(db, district: GeographyDistrict, node_type=NodeTypeEnum.CF_AGENT) -> NodeRegistry:
    node = _firm(node_type, f"f{ulid.new().str[-4:].lower()}", district.district_id)
    node.district = district.name
    node.status = NodeStatusEnum.PENDING
    db.add(node)
    await db.commit()
    await db.refresh(node)
    return node


def _svc(db) -> InspectorService:
    return InspectorService(db=db, cognito=CognitoService.__new__(CognitoService))


# ── Firm list and actions span every assigned district ──────────────────────

async def test_firm_list_covers_secondary_districts(db):
    """Previously this read only the inspector's primary district."""
    districts = await _districts(db)
    inspector = await _inspector_for(db, districts)
    primary_firm = await _firm_in(db, districts[0])
    secondary_firm = await _firm_in(db, districts[1])

    listed = await _svc(db).list_firms(
        status=None, page=1, page_size=50, sort_by="created_at",
        sort_dir="desc", actor=inspector,
    )
    ids = {item.node_id for item in listed.items}
    assert {primary_firm.node_id, secondary_firm.node_id} <= ids


async def test_firm_outside_every_assigned_district_is_hidden(db):
    districts = await _districts(db)
    inspector = await _inspector_for(db, districts[:1])
    outside = await _firm_in(db, districts[2])

    listed = await _svc(db).list_firms(
        status=None, page=1, page_size=50, sort_by="created_at",
        sort_dir="desc", actor=inspector,
    )
    assert outside.node_id not in {item.node_id for item in listed.items}


async def test_approve_allowed_in_secondary_district_and_blocked_outside(db):
    districts = await _districts(db)
    inspector = await _inspector_for(db, districts[:2])
    in_scope = await _firm_in(db, districts[1])
    out_of_scope = await _firm_in(db, districts[2])
    svc = _svc(db)

    # A secondary district is in scope: the approval goes through and issues a UFID.
    approved = await svc.approve(in_scope.node_id, inspector, "127.0.0.1")
    assert approved.status == NodeStatusEnum.APPROVED
    assert approved.ufid

    with pytest.raises(LookupError, match="not in a district you are assigned to"):
        await svc.approve(out_of_scope.node_id, inspector, "127.0.0.1")
    with pytest.raises(LookupError, match="not in a district you are assigned to"):
        await svc.reject(
            out_of_scope.node_id, RejectRequest(reason="Out of scope test"),
            inspector, "127.0.0.1",
        )


async def test_inspector_with_no_assignment_sees_nothing(db):
    districts = await _districts(db)
    node = _firm(NodeTypeEnum.INSPECTOR, "insp0", districts[0].district_id)
    node.district = districts[0].name
    db.add(node)
    await db.commit()
    await _firm_in(db, districts[0])

    listed = await _svc(db).list_firms(
        status=None, page=1, page_size=50, sort_by="created_at",
        sort_dir="desc", actor=node,
    )
    assert listed.items == []


# ── Inventory reads are district-scoped ─────────────────────────────────────

async def test_transaction_list_only_shows_movements_in_scope(
    db, manufacturer, cf_agent, seed_drug, fake_request,
):
    batch = await _stock(db, manufacturer, manufacturer, seed_drug, units=100)
    await InventoryService(db).dispatch_outward(
        manufacturer, OutwardDispatchRequest(**_dispatch_kwargs(
            to_ufid=cf_agent.ufid, batch_id=batch.batch_id, num_packs=1,
            invoice_no="INV-SCOPE-1")), fake_request)

    districts = await _districts(db)
    # The fixture firms all sit in one district; pick a different one.
    other = next(d for d in districts if d.district_id != manufacturer.district_id)
    blind = await _inspector_for(db, [other])
    assert await InventoryService(db).list_transactions(blind) == []

    seeing = await _inspector_for(
        db,
        [next(d for d in districts if d.district_id == manufacturer.district_id)]
        if any(d.district_id == manufacturer.district_id for d in districts)
        else [other],
    )
    visible = await InventoryService(db).list_transactions(seeing)
    assert len(visible) >= 1


async def test_stock_ledger_of_a_firm_outside_scope_is_refused(
    db, manufacturer, seed_drug,
):
    await _stock(db, manufacturer, manufacturer, seed_drug, units=50)
    districts = await _districts(db)
    other = next(d for d in districts if d.district_id != manufacturer.district_id)
    inspector = await _inspector_for(db, [other])

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).get_stock_ledger(
            inspector, target_node_id=manufacturer.node_id)
    assert exc.value.detail["code"] == "OUT_OF_DISTRICT"


async def test_admin_still_sees_everything(db, admin, manufacturer, seed_drug):
    await _stock(db, manufacturer, manufacturer, seed_drug, units=50)
    rows = await InventoryService(db).get_stock_ledger(
        admin, target_node_id=manufacturer.node_id)
    assert len(rows) == 1


# ── Document access ─────────────────────────────────────────────────────────

async def test_document_view_scoped_to_assigned_districts(db, manufacturer):
    districts = await _districts(db)
    manufacturer.drug_license_doc = "documents/invoice/scoped-doc.pdf"
    await db.commit()

    in_scope = await _inspector_for(db, [
        next(d for d in districts if d.district_id == manufacturer.district_id)
    ]) if any(d.district_id == manufacturer.district_id for d in districts) else None
    if in_scope is not None:
        await assert_document_in_inspector_scope(
            db, in_scope, manufacturer.drug_license_doc)

    other = next(d for d in districts if d.district_id != manufacturer.district_id)
    outsider = await _inspector_for(db, [other])
    with pytest.raises(HTTPException) as exc:
        await assert_document_in_inspector_scope(
            db, outsider, manufacturer.drug_license_doc)
    assert exc.value.detail["code"] == "OUT_OF_DISTRICT"


async def test_unknown_document_key_is_refused(db):
    districts = await _districts(db)
    inspector = await _inspector_for(db, districts[:1])
    with pytest.raises(HTTPException):
        await assert_document_in_inspector_scope(
            db, inspector, "documents/invoice/does-not-exist.pdf")
