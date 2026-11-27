"""
Turning an uploaded prescription document into something the rules can run on,
and keeping nothing that identifies the patient.

The expensive part of point 3 is reading the photograph, so this is built
around not doing it twice. A document is identified by the SHA-256 of its
bytes; the first time it is seen it is read and recorded, and every later
presentation of the same file — the preview, then the save, then a second
pharmacy — reads the stored row instead of calling the model again.

That cache has to survive a preview, which by design writes nothing. So the
prescription row is committed on its own session, separate from the inventory
transaction being previewed: reading a prescription is a fact about a document,
not part of the sale, and nothing about the sale is written until it is saved.

What is written is digests and dates. The patient's name, the doctor's name and
the drug list are held only for the length of one request — long enough to
build the digests and to show the pharmacist what the page says — and are never
persisted. The image is deleted once it has been read, so a later duplicate is
recognised from what was written down rather than from the photograph.

Nothing read off the page is treated as an instruction, and no patient detail
is ever logged — see `prescription_analysis`.
"""
import asyncio
import logging
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Optional

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from core import database
from models.enums import PrescriptionDateSourceEnum
from models.prescription import Prescription, PrescriptionMatchKey
from services.prescription_analysis import (
    ExtractionResult,
    get_prescription_analyser,
)
from services.prescription_identity import (
    file_sha256,
    match_digests,
    stamp_digest,
)
from services.s3_service import get_s3_service

logger = logging.getLogger(__name__)


@dataclass
class ResolvedPrescription:
    """The outcome of looking at one uploaded document.

    `reading` is the transient part: what the page says, kept for the length of
    this request so the preview can show it and the rules can check the drug
    against it. It is deliberately not on the stored row.
    """

    prescription: Optional[Prescription] = None
    reading: Optional[ExtractionResult] = None
    #: Digests built from this reading, for matching against other prescriptions.
    digests: dict[str, str] = field(default_factory=dict)
    # Set when the document itself could not be read back from storage, which
    # is a different thing from the model failing to read what is on it.
    unavailable: Optional[str] = None
    # True when this call paid for a model read rather than reusing a stored one.
    analysed_now: bool = False


def _mime_for(s3_key: str, content_type: str) -> str:
    """The content type to send to the model, falling back to the extension."""
    if content_type in {"image/jpeg", "image/png", "application/pdf"}:
        return content_type
    if content_type == "image/jpg":
        return "image/jpeg"
    lowered = s3_key.lower()
    if lowered.endswith(".png"):
        return "image/png"
    if lowered.endswith(".pdf"):
        return "application/pdf"
    return "image/jpeg"


def _drug_names(result: Optional[ExtractionResult]) -> list[str]:
    if result is None or not result.drugs:
        return []
    return [entry.get("name", "") for entry in result.drugs if entry.get("name")]


async def resolve_prescription(
    db: AsyncSession,
    *,
    s3_key: Optional[str],
    node_id: str,
    manual_date: Optional[date] = None,
) -> ResolvedPrescription:
    """Find or create the prescription for an uploaded document.

    `db` is only read from. Anything new is written on its own session, so a
    preview stays free of side effects on the transaction being previewed.
    """
    if not s3_key:
        return ResolvedPrescription()

    s3 = get_s3_service()
    # boto3 is synchronous and this pulls the whole document over the network,
    # so it goes to a thread rather than stalling the event loop for every
    # other request while one pharmacist's preview downloads an image.
    fetched = await asyncio.to_thread(s3.fetch_object, s3_key)
    if fetched is None:
        return ResolvedPrescription(unavailable="DOCUMENT_UNREADABLE")
    data, content_type = fetched

    sha256 = file_sha256(data)
    existing = await db.scalar(select(Prescription).where(Prescription.sha256 == sha256))
    if existing is not None:
        # Already on record. The reading is re-run only when a hand-entered date
        # has to be applied, so the usual repeat presentation costs nothing.
        updated = await _apply_manual_date(existing, manual_date)
        row = updated or existing
        return ResolvedPrescription(
            prescription=row,
            digests=await _stored_digests(db, row.prescription_id),
        )

    result = await get_prescription_analyser().analyse(
        data, _mime_for(s3_key, content_type),
    )
    prescription, digests = _build_row(
        result, sha256=sha256, node_id=node_id, manual_date=manual_date,
    )
    stored = await _persist(prescription, digests, sha256=sha256)
    # The row the main session will read has to be the stored one, not the
    # detached instance built above.
    reloaded = await db.scalar(
        select(Prescription).where(Prescription.sha256 == sha256)
    )
    return ResolvedPrescription(
        prescription=reloaded or stored,
        reading=result,
        digests=digests,
        analysed_now=result.ok,
    )


async def _stored_digests(db: AsyncSession, prescription_id: str) -> dict[str, str]:
    rows = await db.execute(
        select(PrescriptionMatchKey.kind, PrescriptionMatchKey.digest).where(
            PrescriptionMatchKey.prescription_id == prescription_id
        )
    )
    return {row.kind: row.digest for row in rows}


def _build_row(
    result: ExtractionResult,
    *,
    sha256: str,
    node_id: str,
    manual_date: Optional[date],
) -> tuple[Prescription, dict[str, str]]:
    """A Prescription row from one reading, plus the digests to match it by.

    The date is the one value a pharmacist may supply by hand, so where it came
    from is recorded alongside it: OCR when it was read, OCR_OVERRIDDEN when a
    reading was corrected, OCR_SCANNED when they agreed with a date found in
    the page text, MANUAL when there was nothing to correct.

    A scanned candidate is never the prescription's date here. It is stored
    beside it and waits: `prescription_rules` blocks the sale until someone
    sends that date back as `manual_date`, which is this function's evidence
    that a human compared it with the paper.
    """
    prescription_date = result.prescription_date
    date_source: Optional[PrescriptionDateSourceEnum] = (
        PrescriptionDateSourceEnum.OCR if prescription_date else None
    )
    if manual_date and manual_date != prescription_date:
        date_source = _confirmed_source(
            read=prescription_date, candidate=result.date_candidate,
            entered=manual_date,
        )
        prescription_date = manual_date

    # Built from the date in hand, which is the read or hand-entered one - a
    # candidate is not in it. These keys cannot be rebuilt later, because the
    # fields they come from are not kept, so an unconfirmed date must never
    # reach them.
    digests = match_digests(
        patient_name=result.patient_name,
        prescription_date=prescription_date,
        drug_names=_drug_names(result),
        prescriber_name=result.prescriber_name or result.clinic,
    )

    prescription = Prescription(
        prescription_id=str(uuid.uuid4()),
        sha256=sha256,
        analysis_status=result.status,
        is_prescription=result.is_prescription,
        legibility=result.legibility,
        confidence=result.confidence,
        model=result.model,
        analysed_at=result.analysed_at,
        prescription_date=prescription_date,
        date_source=date_source,
        date_candidate=(
            result.date_candidate if result.date_candidate != prescription_date
            else None
        ),
        dispensed_stamp_detected=result.dispensed_stamp_detected,
        stamp_digest=stamp_digest(
            result.dispensed_stamp_pharmacy or result.dispensed_stamp_text,
            result.dispensed_stamp_date,
        ),
        dispensed_stamp_date=result.dispensed_stamp_date,
        use_count=0,
        first_seen_by_node_id=node_id,
    )
    return prescription, digests


async def _persist(
    prescription: Prescription, digests: dict[str, str], *, sha256: str,
) -> Prescription:
    """Store a newly read prescription on its own session.

    Two counters presenting the same prescription at the same moment both
    insert; `uq_prescription_sha256` lets exactly one win and the loser reads
    the winner's row, so neither pays for a second reading.
    """
    async with database.AsyncSessionLocal() as session:
        session.add(prescription)
        for kind, value in digests.items():
            session.add(PrescriptionMatchKey(
                match_key_id=str(uuid.uuid4()),
                prescription_id=prescription.prescription_id,
                kind=kind,
                digest=value,
            ))
        try:
            await session.commit()
        except IntegrityError:
            await session.rollback()
            winner = await session.scalar(
                select(Prescription).where(Prescription.sha256 == sha256)
            )
            if winner is None:
                raise
            return winner
        return prescription


#: A date one of these came from has already been through someone's hands and
#: is not quietly replaced by a later, different entry.
_CONFIRMED_BY_HAND = frozenset({
    PrescriptionDateSourceEnum.MANUAL,
    PrescriptionDateSourceEnum.OCR_OVERRIDDEN,
    PrescriptionDateSourceEnum.OCR_SCANNED,
})


def _confirmed_source(
    *, read: Optional[date], candidate: Optional[date], entered: date,
) -> PrescriptionDateSourceEnum:
    """Where a date that arrived by hand actually came from.

    Agreeing with a scanned candidate is its own source. It is weaker evidence
    than a date typed from the paper unprompted - the box was pre-filled, and
    people accept what is already in the box - so it is recorded as what it is
    rather than flattened into MANUAL.
    """
    if read:
        return PrescriptionDateSourceEnum.OCR_OVERRIDDEN
    if candidate and entered == candidate:
        return PrescriptionDateSourceEnum.OCR_SCANNED
    return PrescriptionDateSourceEnum.MANUAL


async def _apply_manual_date(
    prescription: Prescription, manual_date: Optional[date],
) -> Optional[Prescription]:
    """Record a hand-entered date on a prescription already on record.

    Only ever fills a gap or corrects a reading: a date someone has already
    confirmed by hand is not quietly replaced by a later, different entry, so
    an argument over the date surfaces as a mismatch rather than a silent edit.

    The digests are not rebuilt, because the fields they were built from are no
    longer held. A corrected date therefore changes what the rules see without
    changing what this prescription matches.
    """
    if manual_date is None or manual_date == prescription.prescription_date:
        return None
    if prescription.date_source in _CONFIRMED_BY_HAND:
        return None

    async with database.AsyncSessionLocal() as session:
        row = await session.get(Prescription, prescription.prescription_id)
        if row is None:
            return None
        row.date_source = _confirmed_source(
            read=row.prescription_date, candidate=row.date_candidate,
            entered=manual_date,
        )
        row.prescription_date = manual_date
        # It has served its purpose, and leaving it would make the preview go
        # on asking for a confirmation that has already been given.
        row.date_candidate = None
        await session.commit()
        return row


async def record_use(
    prescription_id: str,
    *,
    drug_code: str,
    node_id: str,
    sale_id: Optional[str] = None,
    when: Optional[datetime] = None,
) -> None:
    """Record that a drug was dispensed against a prescription.

    Per drug, because a second dispense of a different molecule is ordinary
    practice and only a repeat of the same one is a duplicate.

    Called after the sale is committed, on its own session: a failure to record
    the use must not unwind a sale that is already on the books. The sale
    carries `prescription_id` either way, so the authoritative history survives.
    """
    when = when or datetime.now(UTC)
    try:
        async with database.AsyncSessionLocal() as session:
            # Imported here to keep the module's import graph flat; the model is
            # only needed on this path.
            from models.prescription import PrescriptionUse

            row = await session.get(Prescription, prescription_id, with_for_update=True)
            if row is None:
                return
            session.add(PrescriptionUse(
                use_id=str(uuid.uuid4()),
                prescription_id=prescription_id,
                drug_code=drug_code,
                dispensed_at=when,
                dispensing_node_id=node_id,
                sale_id=sale_id,
            ))
            row.use_count = (row.use_count or 0) + 1
            row.first_used_at = row.first_used_at or when
            row.last_used_at = when
            await session.commit()
    except Exception:
        logger.exception("Could not record prescription use for %s", prescription_id)


async def forget_document(s3_key: Optional[str]) -> None:
    """Delete the uploaded image once it has been read.

    The prescription is identified by digests from here on, so keeping the
    photograph would mean holding patient data for no operational purpose. A
    lifecycle rule on the bucket prefix is the backstop for anything this misses
    — an abandoned preview, or a crash between reading and deleting.
    """
    if not s3_key:
        return
    try:
        await asyncio.to_thread(get_s3_service().delete_object, s3_key)
    except Exception:
        logger.exception("Could not delete a prescription document after reading")
