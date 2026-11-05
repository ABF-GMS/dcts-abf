"""
Tests for `GET /v1/admin/flowchart`, and specifically its batch-number filter.

This is the first coverage `admin_analysis.py` has had. The filter is worth
testing rather than eyeballing because the thing it must never do — quietly
fold several batches into one tree — looks exactly like success on screen:
you get a chart, it is just a chart of the wrong thing.
"""
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
import ulid
from sqlalchemy import select

from models.batch_registry import BatchRegistry
from models.enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    StrengthUnitEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.transaction_log import TransactionLog

pytestmark = pytest.mark.asyncio

DRUG = "MOL-014"


async def _batch(db, manufacturer, *, batch_no: str, units: int = 500) -> BatchRegistry:
    """Register one batch under `manufacturer` with a given batch number.

    Approval and SKU are reused when they already exist: a manufacturer holds
    one approval per molecule (`uq_mfr_molecule_approval_combo`), so a test
    that registers two batches of the same drug must not try to create two.
    """
    approval = (await db.execute(
        select(ManufacturerMoleculeApproval).where(
            ManufacturerMoleculeApproval.mfr_node_id == manufacturer.node_id,
            ManufacturerMoleculeApproval.drug_code == DRUG,
        )
    )).scalars().first()
    if approval is None:
        approval = ManufacturerMoleculeApproval(
            approval_id=str(ulid.new()), mfr_node_id=manufacturer.node_id,
            drug_code=DRUG, xln_id=f"XLN-{ulid.new().str[-8:]}",
            doc_s3_key="s3://demo/a.pdf",
            doc_expires_at=date.today() + timedelta(days=365),
            status=MfrFormulationStatusEnum.ACTIVE,
        )
        db.add(approval)
        await db.flush()

    sku = (await db.execute(
        select(ManufacturerSku).where(
            ManufacturerSku.approval_id == approval.approval_id,
        )
    )).scalars().first()
    if sku is None:
        sku = ManufacturerSku(
            sku_id=str(ulid.new()), approval_id=approval.approval_id,
            dosage_form=DosageFormEnum.TABLET, strength_value=50,
            strength_unit=StrengthUnitEnum.MG,
        )
        db.add(sku)
        await db.flush()
    batch = BatchRegistry(
        batch_id=str(ulid.new()), manufacturer_id=manufacturer.node_id,
        mfr_sku_id=sku.sku_id, drug_code=DRUG, batch_no=batch_no,
        mfg_date=date.today() - timedelta(days=10),
        expiry_date=date.today() + timedelta(days=365),
        pack_size=1, qty_produced=units, qty_released=units,
    )
    db.add(batch)
    await db.flush()
    return batch


async def _ship(db, batch, frm, to, *, qty: int, days_ago: int = 1,
                status: TxnStatusEnum = TxnStatusEnum.CONFIRMED) -> None:
    """Record one movement of `batch` from `frm` to `to`."""
    db.add(TransactionLog(
        txn_id=str(ulid.new()),
        from_node_id=frm.node_id, to_node_id=to.node_id,
        batch_id=batch.batch_id, drug_code=DRUG, qty=qty,
        invoice_no=f"INV-{ulid.new().str[-6:]}", invoice_date=date.today(),
        txn_type=TxnTypeEnum.TRANSFER, status=status,
        logged_by=frm.node_id,
        logged_at=datetime.now(timezone.utc) - timedelta(days=days_ago),
        ip_address="127.0.0.1",
    ))
    await db.flush()


async def _get(db, admin, query: str):
    """Call the flowchart endpoint over HTTP with admin auth stubbed out."""
    import main
    from core.database import get_db
    from routers import admin_analysis

    async def _db():
        yield db

    main.app.dependency_overrides[get_db] = _db
    main.app.dependency_overrides[admin_analysis._admin_dep.dependency] = lambda: admin
    try:
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            return await c.get(f"/v1/admin/flowchart{query}")
    finally:
        main.app.dependency_overrides.clear()


def _window() -> str:
    lo = (date.today() - timedelta(days=30)).isoformat()
    hi = date.today().isoformat()
    return f"?from_date={lo}&to_date={hi}"


def _names(payload) -> set[str]:
    """Every trade name anywhere in the returned tree."""
    out: set[str] = set()

    def walk(n):
        out.add(n["trade_name"])
        for c in n["children"]:
            walk(c)

    for r in payload["data"]["roots"]:
        walk(r)
    return out


async def test_batch_filter_narrows_the_tree_to_that_batch(
    db, admin, manufacturer, cf_agent, retailer,
):
    """Two batches move to different firms; filtering shows only one path."""
    wanted = await _batch(db, manufacturer, batch_no="BT-WANTED-1")
    other = await _batch(db, manufacturer, batch_no="BT-OTHER-9")
    await _ship(db, wanted, manufacturer, cf_agent, qty=300)
    await _ship(db, other, manufacturer, retailer, qty=200)
    await db.commit()

    unfiltered = await _get(db, admin, _window())
    assert unfiltered.status_code == 200, unfiltered.text
    both = _names(unfiltered.json())
    assert cf_agent.trade_name in both
    assert retailer.trade_name in both

    filtered = await _get(db, admin, _window() + "&batch_no=BT-WANTED-1")
    assert filtered.status_code == 200, filtered.text
    only = _names(filtered.json())
    assert cf_agent.trade_name in only
    # The whole point: the other batch's recipient must be gone, not merely
    # de-emphasised.
    assert retailer.trade_name not in only
    assert filtered.json()["data"]["total_dispatched_qty"] == 300


async def test_batch_filter_is_case_insensitive_but_not_partial(
    db, admin, manufacturer, cf_agent,
):
    """`ilike` on the whole string: case may differ, a prefix must not match.

    A partial match would fold every batch sharing a prefix into one tree,
    which on a tracking screen reads as one consignment taking several paths.
    """
    batch = await _batch(db, manufacturer, batch_no="BT-2026-01")
    await _ship(db, batch, manufacturer, cf_agent, qty=120)
    await db.commit()

    exact = await _get(db, admin, _window() + "&batch_no=BT-2026-01")
    assert _names(exact.json()) == {manufacturer.trade_name, cf_agent.trade_name}

    wrong_case = await _get(db, admin, _window() + "&batch_no=bt-2026-01")
    assert _names(wrong_case.json()) == {manufacturer.trade_name, cf_agent.trade_name}

    prefix = await _get(db, admin, _window() + "&batch_no=BT-2026")
    assert prefix.json()["data"]["roots"] == []


async def test_unknown_batch_is_distinguishable_from_one_outside_the_window(
    db, admin, manufacturer, cf_agent,
):
    """`matching_batches` is what lets the screen say which it is.

    Both cases return an empty tree. Without this count the page can only say
    "nothing here", and an inspector cannot tell a mistyped number from a
    consignment that moved before the window.
    """
    batch = await _batch(db, manufacturer, batch_no="BT-OLD-1")
    # Moved well before the window the query will ask about.
    await _ship(db, batch, manufacturer, cf_agent, qty=90, days_ago=400)
    await db.commit()

    missing = await _get(db, admin, _window() + "&batch_no=BT-NO-SUCH-THING")
    assert missing.status_code == 200, missing.text
    assert missing.json()["data"]["roots"] == []
    assert missing.json()["data"]["matching_batches"] == 0

    out_of_window = await _get(db, admin, _window() + "&batch_no=BT-OLD-1")
    assert out_of_window.status_code == 200, out_of_window.text
    assert out_of_window.json()["data"]["roots"] == []
    # Registered, just not in these dates — the page says so and offers the
    # dates as the thing to change.
    assert out_of_window.json()["data"]["matching_batches"] == 1


async def test_no_batch_number_reports_zero_matching_batches(
    db, admin, manufacturer, cf_agent,
):
    """`matching_batches` counts the search, not the database.

    It would be easy to make it a count of every batch on screen, which reads
    the same in the happy path and is wrong the moment nothing is searched for.
    """
    batch = await _batch(db, manufacturer, batch_no="BT-PLAIN-1")
    await _ship(db, batch, manufacturer, cf_agent, qty=75)
    await db.commit()

    res = await _get(db, admin, _window())
    assert res.status_code == 200, res.text
    assert res.json()["data"]["roots"], "the unfiltered call should still draw"
    assert res.json()["data"]["matching_batches"] == 0
    assert res.json()["data"]["filters"]["batch_no"] is None
