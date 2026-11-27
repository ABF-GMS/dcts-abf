"""
Reading a prescription once, then dispensing against it.

The vision model and S3 are both stubbed: what is under test is the path
around them — that a document is read once and reused, that nothing legible is
kept, that a hand-entered date is recorded for what it is, and that a dispense
is blocked or allowed by what the page said.

The stub counts its calls, because not calling the model twice for the same
document is the point of the design rather than an optimisation. It also
records deletions, because the image not surviving the dispense is a
requirement rather than a detail.
"""
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from models.enums import (
    DosageFormEnum,
    PrescriptionAnalysisStatusEnum,
    PrescriptionDateSourceEnum,
)
from models.customer_sale import CustomerSale
from models.prescription import Prescription, PrescriptionMatchKey, PrescriptionUse
from schemas.inventory import CustomerSaleRequest, CustomerSalePreviewRequest
from services import prescription_service
from services.inventory_service import InventoryService
from services.prescription_analysis import ExtractionResult

from test_alerts_and_license import _hold  # puts stock in a firm's ledger


async def _also_holds(db, node, batch, *, units: int):
    """Give a second firm stock of a batch the first one already holds."""
    import ulid
    from models.enums import MfrFormulationStatusEnum
    from models.firm_drug_authorization import FirmDrugAuthorization
    from models.stock_ledger import StockLedger

    db.add(StockLedger(
        ledger_id=str(ulid.new()), node_id=node.node_id, batch_id=batch.batch_id,
        drug_code=batch.drug_code, qty_in_hand=units,
        last_updated=datetime.now(UTC),
    ))
    db.add(FirmDrugAuthorization(
        authorization_id=str(ulid.new()), node_id=node.node_id,
        drug_code=batch.drug_code, doc_s3_key="s3://demo/auth.pdf",
        doc_expires_at=TODAY + timedelta(days=365),
        status=MfrFormulationStatusEnum.ACTIVE,
    ))
    await db.commit()

pytestmark = pytest.mark.asyncio

TODAY = date.today()
DRUG = "MOL-001"


# ── Stubs ────────────────────────────────────────────────────────────────────

class FakeS3:
    """Serves the bytes the test put under each key, and remembers deletions."""

    def __init__(self, objects: dict[str, bytes]) -> None:
        self.objects = objects
        self.deleted: list[str] = []

    def fetch_object(self, s3_key: str):
        data = self.objects.get(s3_key)
        return (data, "image/jpeg") if data is not None else None

    def delete_object(self, s3_key: str) -> None:
        self.deleted.append(s3_key)
        self.objects.pop(s3_key, None)


class FakeAnalyser:
    def __init__(self, result: ExtractionResult) -> None:
        self.result = result
        self.calls = 0

    async def analyse(self, data: bytes, mime_type: str) -> ExtractionResult:
        self.calls += 1
        return self.result


def _reading(**overrides) -> ExtractionResult:
    defaults = dict(
        status=PrescriptionAnalysisStatusEnum.OK,
        is_prescription=True,
        patient_name="Harpreet Kaur",
        prescriber_name="Dr A Singh",
        prescriber_reg_no="PMC-12345",
        clinic="City Clinic",
        prescription_date=TODAY - timedelta(days=2),
        drugs=[{"name": "Alprazolam", "strength": "0.5mg"}],
        legibility="good",
        confidence=0.9,
        model="gemini-2.5-flash",
        analysed_at=datetime.now(UTC),
    )
    defaults.update(overrides)
    return ExtractionResult(**defaults)


@pytest.fixture
def stub(monkeypatch):
    """Install the stubs; the test gets both back to assert against."""
    installed = {}

    def _install(objects: dict[str, bytes], result: ExtractionResult) -> FakeAnalyser:
        s3 = FakeS3(objects)
        analyser = FakeAnalyser(result)
        installed["s3"] = s3
        monkeypatch.setattr(prescription_service, "get_s3_service", lambda: s3)
        monkeypatch.setattr(prescription_service, "get_prescription_analyser",
                            lambda: analyser)
        return analyser

    _install.storage = installed  # type: ignore[attr-defined]
    return _install


# ── Reading once ─────────────────────────────────────────────────────────────

async def test_a_document_is_read_once_and_reused(db, retailer, stub):
    key = "documents/prescription/one.jpg"
    analyser = stub({key: b"a prescription"}, _reading())

    first = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    second = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)

    assert analyser.calls == 1, "the same document was read twice"
    assert first.prescription.prescription_id == second.prescription.prescription_id
    assert first.analysed_now and not second.analysed_now
    assert first.prescription.date_source == PrescriptionDateSourceEnum.OCR


async def test_the_same_bytes_under_a_second_key_are_the_same_prescription(
    db, retailer, stub,
):
    """A patient presenting the same file at another counter is one record."""
    image = b"a prescription"
    analyser = stub(
        {"documents/prescription/a.jpg": image, "documents/prescription/b.jpg": image},
        _reading(),
    )

    first = await prescription_service.resolve_prescription(
        db, s3_key="documents/prescription/a.jpg", node_id=retailer.node_id)
    second = await prescription_service.resolve_prescription(
        db, s3_key="documents/prescription/b.jpg", node_id=retailer.node_id)

    assert analyser.calls == 1
    assert first.prescription.prescription_id == second.prescription.prescription_id


async def test_an_unreadable_document_yields_no_prescription(db, retailer, stub):
    analyser = stub({}, _reading())
    resolved = await prescription_service.resolve_prescription(
        db, s3_key="documents/prescription/missing.jpg", node_id=retailer.node_id)
    assert resolved.prescription is None
    assert resolved.unavailable == "DOCUMENT_UNREADABLE"
    assert analyser.calls == 0, "nothing was fetched, so nothing should be read"


async def test_a_failed_reading_is_still_recorded(db, retailer, stub):
    """The row exists so a retry does not pay for the same failure twice."""
    key = "documents/prescription/unreadable.jpg"
    stub({key: b"blurred"}, ExtractionResult(
        status=PrescriptionAnalysisStatusEnum.FAILED,
        model="gemini-2.5-flash", failure="The prescription could not be read.",
    ))
    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    assert resolved.prescription.analysis_status == PrescriptionAnalysisStatusEnum.FAILED
    assert resolved.prescription.prescription_date is None
    assert resolved.digests == {}, "nothing was read, so there is nothing to match on"


# ── What is kept, and what is not ────────────────────────────────────────────

async def test_the_stored_row_holds_nothing_legible(db, retailer, stub):
    key = "documents/prescription/privacy.jpg"
    stub({key: b"a prescription"}, _reading())

    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    row = resolved.prescription

    stored = {
        column.name: getattr(row, column.name)
        for column in row.__table__.columns
    }
    for value in stored.values():
        text = str(value).lower()
        assert "harpreet" not in text
        assert "singh" not in text
        assert "alprazolam" not in text
    # The names are available to this request, and only to this request.
    assert resolved.reading.patient_name == "Harpreet Kaur"


async def test_the_digests_are_stored_so_a_later_reading_can_match(db, retailer, stub):
    key = "documents/prescription/keys.jpg"
    stub({key: b"a prescription"}, _reading())
    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)

    kinds = (await db.execute(
        select(PrescriptionMatchKey.kind).where(
            PrescriptionMatchKey.prescription_id == resolved.prescription.prescription_id
        )
    )).scalars().all()
    assert set(kinds) == set(resolved.digests)
    assert len(kinds) == 4


async def test_a_second_presentation_recovers_the_stored_digests(db, retailer, stub):
    """The second call does not re-read, so the digests have to come back from
    the table or layer 1 would only ever work once."""
    key = "documents/prescription/again.jpg"
    stub({key: b"a prescription"}, _reading())
    first = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    second = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    assert second.digests == first.digests


async def test_the_image_is_deleted_once_it_has_been_read(db, retailer, stub):
    key = "documents/prescription/gone.jpg"
    stub({key: b"a prescription"}, _reading())
    s3 = stub.storage["s3"]

    await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    assert s3.deleted == [], "not before the sale is recorded"

    await prescription_service.forget_document(key)
    assert s3.deleted == [key]


# ── The date, and who supplied it ────────────────────────────────────────────

async def test_a_hand_entered_date_fills_a_gap_as_manual(db, retailer, stub):
    key = "documents/prescription/undated.jpg"
    stub({key: b"a prescription"}, _reading(prescription_date=None))

    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id,
        manual_date=TODAY - timedelta(days=3))

    assert resolved.prescription.prescription_date == TODAY - timedelta(days=3)
    assert resolved.prescription.date_source == PrescriptionDateSourceEnum.MANUAL


async def test_correcting_a_read_date_is_recorded_as_an_override(db, retailer, stub):
    key = "documents/prescription/misread.jpg"
    stub({key: b"a prescription"}, _reading(prescription_date=TODAY - timedelta(days=2)))

    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id,
        manual_date=TODAY - timedelta(days=9))

    assert resolved.prescription.prescription_date == TODAY - timedelta(days=9)
    assert resolved.prescription.date_source == PrescriptionDateSourceEnum.OCR_OVERRIDDEN


async def test_a_confirmed_date_is_not_quietly_changed_again(db, retailer, stub):
    """A second, different hand-entered date must not silently win."""
    key = "documents/prescription/argued.jpg"
    stub({key: b"a prescription"}, _reading(prescription_date=None))

    await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id,
        manual_date=TODAY - timedelta(days=3))
    again = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id,
        manual_date=TODAY - timedelta(days=40))

    assert again.prescription.prescription_date == TODAY - timedelta(days=3)
    assert again.prescription.date_source == PrescriptionDateSourceEnum.MANUAL


# ── A date found in the page text, pending confirmation ──────────────────────

async def test_a_scanned_date_is_stored_as_a_candidate_not_as_the_date(db, retailer, stub):
    """It must not decide the expiry, and it must not reach the digests, which
    cannot be rebuilt once the fields behind them are gone."""
    key = "documents/prescription/scanned.jpg"
    found = TODAY - timedelta(days=4)
    stub({key: b"a prescription"},
         _reading(prescription_date=None, date_candidate=found))

    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)

    assert resolved.prescription.prescription_date is None
    assert resolved.prescription.date_candidate == found
    assert resolved.prescription.date_source is None


async def test_confirming_a_scanned_date_records_where_it_came_from(db, retailer, stub):
    """Not MANUAL: the box was pre-filled, so this pharmacist agreed with a
    machine rather than reading the date off the paper unprompted."""
    key = "documents/prescription/confirmed.jpg"
    found = TODAY - timedelta(days=4)
    stub({key: b"a prescription"},
         _reading(prescription_date=None, date_candidate=found))

    await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    # The save re-presents the same document and sends the date back.
    confirmed = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id, manual_date=found)

    assert confirmed.prescription.prescription_date == found
    assert confirmed.prescription.date_source == PrescriptionDateSourceEnum.OCR_SCANNED
    assert confirmed.prescription.date_candidate is None, "it has been answered"


async def test_disagreeing_with_a_scanned_date_is_a_hand_entry(db, retailer, stub):
    """The pharmacist looked at the paper and typed something else. Nothing
    was read, so there is no reading to have overridden."""
    key = "documents/prescription/rejected.jpg"
    stub({key: b"a prescription"},
         _reading(prescription_date=None, date_candidate=TODAY - timedelta(days=4)))

    await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)
    typed = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id,
        manual_date=TODAY - timedelta(days=11))

    assert typed.prescription.prescription_date == TODAY - timedelta(days=11)
    assert typed.prescription.date_source == PrescriptionDateSourceEnum.MANUAL


async def test_a_candidate_matching_the_read_date_is_not_kept(db, retailer, stub):
    """Nothing to confirm, so nothing to ask about."""
    key = "documents/prescription/agreed.jpg"
    read = TODAY - timedelta(days=2)
    stub({key: b"a prescription"},
         _reading(prescription_date=read, date_candidate=read))

    resolved = await prescription_service.resolve_prescription(
        db, s3_key=key, node_id=retailer.node_id)

    assert resolved.prescription.date_source == PrescriptionDateSourceEnum.OCR
    assert resolved.prescription.date_candidate is None


# ── Dispensing against it ────────────────────────────────────────────────────

def _sale(batch_id: str, invoice: str, *, doc: str, units: int = 10, **overrides):
    defaults = dict(
        batch_id=batch_id, units_dispensed=units, customer_name="Walk-in Patient",
        prescriber_name="Dr A Singh", prescriber_registration_no="PMC-12345",
        prescription_doc_s3_key=doc, invoice_no=invoice, invoice_date=TODAY,
    )
    defaults.update(overrides)
    return CustomerSaleRequest(**defaults)


async def test_a_clean_prescription_dispenses_and_the_use_is_recorded(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    key = "documents/prescription/clean.jpg"
    stub({key: b"a prescription"}, _reading())
    s3 = stub.storage["s3"]
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)

    sale = await InventoryService(db).sell_to_customer(
        retailer, _sale(batch.batch_id, "RX-BILL-1", doc=key), fake_request)

    assert sale.qty == 10
    row = await db.scalar(select(CustomerSale).where(CustomerSale.sale_id == sale.sale_id))
    assert row.prescription_id is not None

    use = await db.scalar(
        select(PrescriptionUse).where(
            PrescriptionUse.prescription_id == row.prescription_id
        )
    )
    assert use.drug_code == seed_drug.drug_code
    assert use.dispensing_node_id == retailer.node_id
    # The image has served its purpose by now.
    assert s3.deleted == [key]


async def test_a_stamped_prescription_is_refused(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    key = "documents/prescription/stamped.jpg"
    stub({key: b"a prescription"}, _reading(
        dispensed_stamp_detected=True, dispensed_stamp_pharmacy="Nanak Pharmaceuticals",
        dispensed_stamp_date=date(2026, 7, 24),
    ))
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).sell_to_customer(
            retailer, _sale(batch.batch_id, "RX-BILL-2", doc=key), fake_request)

    assert exc.value.detail["code"] == "RX_ALREADY_DISPENSED"
    assert await db.scalar(select(func.count(CustomerSale.sale_id))) == 0


async def test_an_expired_prescription_is_refused(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    key = "documents/prescription/old.jpg"
    stub({key: b"a prescription"}, _reading(prescription_date=TODAY - timedelta(days=45)))
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).sell_to_customer(
            retailer, _sale(batch.batch_id, "RX-BILL-3", doc=key), fake_request)

    assert exc.value.detail["code"] == "RX_EXPIRED"
    assert exc.value.detail["params"]["valid_days"] == 30


async def test_dispensing_the_same_drug_twice_is_refused(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    """The second sale is the one the re-use gap exists to stop.

    The patient uploads the file again, so it is a second object with the same
    bytes - the first was deleted when its sale was recorded.
    """
    first_key = "documents/prescription/twice-a.jpg"
    second_key = "documents/prescription/twice-b.jpg"
    stub({first_key: b"a prescription", second_key: b"a prescription"}, _reading())
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    svc = InventoryService(db)

    await svc.sell_to_customer(
        retailer, _sale(batch.batch_id, "RX-BILL-4", doc=first_key), fake_request)
    with pytest.raises(HTTPException) as exc:
        await svc.sell_to_customer(
            retailer, _sale(batch.batch_id, "RX-BILL-5", doc=second_key), fake_request)

    assert exc.value.detail["code"] == "RX_REUSED_TOO_SOON"
    assert exc.value.detail["params"]["wait_days"] == 15
    assert await db.scalar(select(func.count(CustomerSale.sale_id))) == 1


async def test_a_different_drug_on_the_same_prescription_is_allowed(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    """A prescription listing more than one drug can be filled in parts - which
    is why the re-use window is scoped to the drug code, not the paper."""
    first_key = "documents/prescription/multi-a.jpg"
    second_key = "documents/prescription/multi-b.jpg"
    stub({first_key: b"a prescription", second_key: b"a prescription"}, _reading())
    first = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    second = await _hold(db, manufacturer, retailer, drug_code="MOL-002",
                         dosage=DosageFormEnum.CAPSULE, units=100)
    svc = InventoryService(db)

    await svc.sell_to_customer(
        retailer, _sale(first.batch_id, "RX-BILL-6", doc=first_key), fake_request)
    await svc.sell_to_customer(
        retailer, _sale(second.batch_id, "RX-BILL-7", doc=second_key), fake_request)

    assert await db.scalar(select(func.count(CustomerSale.sale_id))) == 2
    uses = (await db.execute(select(PrescriptionUse.drug_code))).scalars().all()
    assert set(uses) == {seed_drug.drug_code, "MOL-002"}


async def test_a_second_pharmacy_cannot_dispense_the_same_drug(
    db, manufacturer, retailer, hospital, seed_drug, fake_request, stub,
):
    """Identity is global: the same prescription at another firm is caught."""
    first_key = "documents/prescription/shared-a.jpg"
    second_key = "documents/prescription/shared-b.jpg"
    stub({first_key: b"a prescription", second_key: b"a prescription"}, _reading())
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    # The second firm holds stock of the same batch, so the drug code matches.
    await _also_holds(db, hospital, batch, units=100)
    svc = InventoryService(db)

    await svc.sell_to_customer(
        retailer, _sale(batch.batch_id, "RX-BILL-8", doc=first_key), fake_request)
    with pytest.raises(HTTPException) as exc:
        await svc.sell_to_customer(
            hospital, _sale(batch.batch_id, "RX-BILL-9", doc=second_key), fake_request)

    assert exc.value.detail["code"] == "RX_REUSED_TOO_SOON"


async def test_a_different_paper_with_the_same_details_is_refused(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    """Layer 1: a fresh photograph is a different file, but three of the four
    fields still agree, so it is the same prescription."""
    original = "documents/prescription/first-photo.jpg"
    reprint = "documents/prescription/second-photo.jpg"
    stub({original: b"photo one", reprint: b"photo two"}, _reading())
    first = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    svc = InventoryService(db)

    await svc.sell_to_customer(
        retailer, _sale(first.batch_id, "RX-BILL-10", doc=original), fake_request)
    with pytest.raises(HTTPException) as exc:
        await svc.sell_to_customer(
            retailer, _sale(first.batch_id, "RX-BILL-11", doc=reprint), fake_request)

    assert exc.value.detail["code"] == "RX_DUPLICATE_PRESCRIPTION"
    assert exc.value.detail["params"]["matched_on"]


async def test_a_bill_photographed_instead_of_a_prescription_is_refused(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    key = "documents/prescription/invoice.jpg"
    stub({key: b"an invoice"}, _reading(is_prescription=False, patient_name=None))
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)

    with pytest.raises(HTTPException) as exc:
        await InventoryService(db).sell_to_customer(
            retailer, _sale(batch.batch_id, "RX-BILL-12", doc=key), fake_request)

    assert exc.value.detail["code"] == "RX_NOT_A_PRESCRIPTION"


# ── The preview ──────────────────────────────────────────────────────────────

async def test_the_preview_shows_the_reading_and_writes_no_sale(
    db, manufacturer, retailer, seed_drug, stub,
):
    key = "documents/prescription/preview.jpg"
    stub({key: b"a prescription"}, _reading())
    s3 = stub.storage["s3"]
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)

    result = await InventoryService(db).validate_dispense(
        retailer,
        CustomerSalePreviewRequest(
            batch_id=batch.batch_id, units_dispensed=10,
            customer_name="Walk-in Patient", prescriber_name="Dr A Singh",
            prescriber_registration_no="PMC-12345", prescription_doc_s3_key=key,
            invoice_no="RX-PREVIEW-1", invoice_date=TODAY,
        ),
    )

    assert result.ok, result.errors
    snapshot = result.summary.prescription
    assert snapshot is not None
    # Shown from this request's reading, not from anything stored.
    assert snapshot.patient_name == "Harpreet Kaur"
    assert snapshot.drugs == ["Alprazolam 0.5mg"]
    assert snapshot.valid_days == 30
    assert snapshot.valid_until == TODAY - timedelta(days=2) + timedelta(days=30)
    assert snapshot.use_count == 0
    # The preview reads; it must not record a sale, a use, or drop the image.
    assert await db.scalar(select(func.count(CustomerSale.sale_id))) == 0
    assert await db.scalar(select(func.count(PrescriptionUse.use_id))) == 0
    assert s3.deleted == []


async def test_the_preview_reports_every_problem_at_once(
    db, manufacturer, retailer, seed_drug, stub,
):
    """Collecting them together is what makes the preview worth confirming."""
    key = "documents/prescription/bad.jpg"
    stub({key: b"a prescription"}, _reading(
        prescription_date=TODAY - timedelta(days=60),
        dispensed_stamp_detected=True, dispensed_stamp_pharmacy="Some Pharmacy",
    ))
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=5)

    result = await InventoryService(db).validate_dispense(
        retailer,
        CustomerSalePreviewRequest(
            batch_id=batch.batch_id, units_dispensed=50,
            customer_name="Walk-in Patient", prescriber_name="Dr A Singh",
            prescriber_registration_no="PMC-12345", prescription_doc_s3_key=key,
            invoice_no="RX-PREVIEW-2", invoice_date=TODAY,
        ),
    )

    codes = {issue.code for issue in result.errors}
    assert not result.ok
    assert {"RX_ALREADY_DISPENSED", "RX_EXPIRED", "STOCK_INSUFFICIENT"} <= codes


async def test_a_dispense_outside_the_window_is_reported_not_blocked(
    db, manufacturer, retailer, seed_drug, fake_request, stub,
):
    """Past the re-use gap the sale goes through, but the pharmacist is told
    the prescription has been dispensed against before - which only works if
    the lookup reaches further back than the gap itself."""
    first_key = "documents/prescription/window-a.jpg"
    second_key = "documents/prescription/window-b.jpg"
    stub({first_key: b"a prescription", second_key: b"a prescription"},
         _reading(prescription_date=TODAY - timedelta(days=1)))
    batch = await _hold(db, manufacturer, retailer, drug_code=seed_drug.drug_code,
                        dosage=DosageFormEnum.TABLET, units=100)
    svc = InventoryService(db)

    sale = await svc.sell_to_customer(
        retailer, _sale(batch.batch_id, "RX-BILL-13", doc=first_key), fake_request)

    # Backdate that dispense to beyond the 15-day gap but inside validity.
    use = await db.scalar(select(PrescriptionUse))
    use.dispensed_at = datetime.now(UTC) - timedelta(days=20)
    await db.commit()

    result = await svc.validate_dispense(
        retailer,
        CustomerSalePreviewRequest(
            batch_id=batch.batch_id, units_dispensed=10,
            customer_name="Walk-in Patient", prescriber_name="Dr A Singh",
            prescriber_registration_no="PMC-12345",
            prescription_doc_s3_key=second_key,
            invoice_no="RX-BILL-14", invoice_date=TODAY,
        ),
    )

    assert result.ok, result.errors
    assert "RX_REUSED" in {issue.code for issue in result.warnings}
    assert sale.qty == 10
