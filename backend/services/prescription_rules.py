"""
Whether a prescription may be dispensed against, right now.

Point 3 of Phase I asks for three things: a prescription cannot be used twice,
it expires after 30 days, and it cannot be re-used too soon. Those read as
simple rules, but every input is read off a photograph, so each check states
what it is sure about and leaves the rest as a warning the pharmacist answers.

Two independent layers decide whether this paper has been seen before:

  1. What it says  — patient, date, drugs and doctor, three of the four
     agreeing. Measured on the project's samples: 3 of 8 re-photographed
     prescriptions, with no false matches.
  2. What is on it — a DISPENSED stamp, which says another pharmacy filled it
     whatever the digests say. Another 3 of 8, and the two layers caught
     different pages: together 6 of 8.

Both rest on the prescription's date, which the model declines to return for a
sizeable share of real pages. Where one was found in the page text instead, it
is reported as a suggestion and the sale stays blocked until a pharmacist
confirms it: a date nobody has checked must not decide an expiry, and must not
reach the digests, which cannot be rebuilt.

Neither looks at the image. The file is read, digested and deleted, so a
duplicate is recognised from what was written down, never from the photograph.

A repeat is judged per drug. The same prescription dispensed again for a
*different* molecule is ordinary practice — the doctor wrote two things, or the
first pharmacy stocked only part of the order — so only a repeat of the same
`drug_code` inside the re-use window is a duplicate. The drug code comes from
the batch being dispensed, not from the image: the transcribed drug list agreed
on 1 of 16 re-readings, while a drug code is exact.

The split between blocking and warning follows how reliable the signal is:
blocks are what the page states plainly; warnings are what the reading might
have got wrong.
"""
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Optional, Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models.enums import (
    PrescriptionAnalysisStatusEnum,
    PrescriptionDateSourceEnum,
    ScheduleClassEnum,
)
from models.prescription import (
    Prescription,
    PrescriptionMatchKey,
    PrescriptionUse,
    PrescriptionValidityRule,
)
from services.preflight import Preflight

# Below this, the extraction is still shown but the pharmacist is asked to
# confirm it. Fresh prescriptions in the sample set came back at 0.8 and above;
# the ones under 0.6 were archived, stamped paper where the reading was in fact
# partly wrong, so the threshold separates those two populations.
LOW_CONFIDENCE = 0.60

# Used when no rule row exists for the schedule, so a missing row can never
# silently disable the expiry check.
DEFAULT_VALID_DAYS = 30
DEFAULT_REUSE_GAP_DAYS = 15

# Warn this many days before validity runs out.
NEAR_EXPIRY_DAYS = 5


@dataclass(frozen=True)
class ValidityRule:
    valid_days: int
    reuse_gap_days: int


@dataclass(frozen=True)
class PriorUse:
    """A dispense already recorded against this prescription, or against one
    that matched it."""

    prescription_id: str
    drug_code: str
    dispensed_at: datetime
    same_prescription: bool
    #: Which three fields agreed, when this came from a different row.
    matched_on: Optional[str] = None


def _fmt(value: date | datetime | None) -> str:
    if value is None:
        return ""
    return (value.date() if isinstance(value, datetime) else value).strftime("%d %b %Y")


async def load_validity_rule(
    db: AsyncSession, schedule_class: ScheduleClassEnum | str | None,
) -> ValidityRule:
    key = getattr(schedule_class, "value", schedule_class)
    row = None
    if key:
        row = await db.scalar(
            select(PrescriptionValidityRule).where(
                PrescriptionValidityRule.schedule_class == key
            )
        )
    if row is None:
        return ValidityRule(DEFAULT_VALID_DAYS, DEFAULT_REUSE_GAP_DAYS)
    return ValidityRule(row.valid_days, row.reuse_gap_days)


# ── Layer 1: what the page says ──────────────────────────────────────────────

async def find_matching_prescriptions(
    db: AsyncSession,
    *,
    digests: dict[str, str],
    exclude_prescription_id: Optional[str] = None,
) -> dict[str, str]:
    """Prescriptions whose digests agree with these, as {id: which combination}.

    Each stored digest covers three of the four fields, so one matching digest
    means three fields agreed. That makes this a single indexed lookup instead
    of scoring every prescription in the window.
    """
    if not digests:
        return {}
    stmt = select(
        PrescriptionMatchKey.prescription_id, PrescriptionMatchKey.kind,
    ).where(PrescriptionMatchKey.digest.in_(list(digests.values())))
    if exclude_prescription_id:
        stmt = stmt.where(PrescriptionMatchKey.prescription_id != exclude_prescription_id)

    found: dict[str, str] = {}
    for row in await db.execute(stmt.limit(50)):
        found.setdefault(row.prescription_id, row.kind)
    return found


async def find_prior_uses(
    db: AsyncSession,
    *,
    prescription_id: Optional[str],
    matched_ids: dict[str, str],
    drug_code: str,
    rule: ValidityRule,
    now: Optional[datetime] = None,
) -> list[PriorUse]:
    """Dispenses of this drug, against this prescription or one matching it.

    The window is the prescription's whole validity, not just the re-use gap:
    a dispense older than the gap no longer blocks, but the pharmacist should
    still be told it happened. `evaluate` decides which of the two it is.
    """
    ids = [pid for pid in (prescription_id, *matched_ids) if pid]
    if not ids:
        return []
    now = now or datetime.now(UTC)
    since = now - timedelta(days=max(rule.valid_days, rule.reuse_gap_days))

    rows = await db.execute(
        select(PrescriptionUse)
        .where(
            PrescriptionUse.prescription_id.in_(ids),
            PrescriptionUse.drug_code == drug_code,
            PrescriptionUse.dispensed_at >= since,
        )
        .order_by(PrescriptionUse.dispensed_at.desc())
        .limit(20)
    )
    return [
        PriorUse(
            prescription_id=use.prescription_id,
            drug_code=use.drug_code,
            dispensed_at=use.dispensed_at,
            same_prescription=use.prescription_id == prescription_id,
            matched_on=matched_ids.get(use.prescription_id),
        )
        for use in rows.scalars()
    ]


# ── Layer 2: what is on the page ─────────────────────────────────────────────

async def count_sharing_stamp(
    db: AsyncSession, *, stamp_digest: Optional[str],
    exclude_prescription_id: Optional[str] = None,
) -> int:
    """How many other prescriptions carry this same stamp.

    A stamp blocks on its own, so this is not what decides the sale. It answers
    whether the stamp is unique: one pad stamped in bulk shows up as many
    prescriptions sharing a digest, which is worth an inspector's attention.
    """
    if not stamp_digest:
        return 0
    stmt = select(Prescription.prescription_id).where(
        Prescription.stamp_digest == stamp_digest
    )
    if exclude_prescription_id:
        stmt = stmt.where(Prescription.prescription_id != exclude_prescription_id)
    return len((await db.execute(stmt.limit(50))).all())


# ── The rules ────────────────────────────────────────────────────────────────

def evaluate(
    pf: Preflight,
    prescription: Prescription,
    *,
    rule: ValidityRule,
    prior_uses: Sequence[PriorUse] = (),
    drug_name: Optional[str] = None,
    read_drug_names: Optional[Sequence[str]] = None,
    stamp_shared_with: int = 0,
    today: Optional[date] = None,
) -> None:
    """Apply every prescription rule, recording issues on the preflight.

    Ordered most decisive first: on the save path the first block raises, so the
    pharmacist is told the reason that actually settles it rather than a side
    issue.
    """
    today = today or date.today()

    if prescription.analysis_status in (
        PrescriptionAnalysisStatusEnum.FAILED,
        PrescriptionAnalysisStatusEnum.TIMED_OUT,
    ):
        pf.warn("RX_ANALYSIS_UNAVAILABLE",
                "The prescription could not be read automatically. Check the date and "
                "that it has not already been dispensed before you continue.")

    if prescription.is_prescription is False:
        pf.block("RX_NOT_A_PRESCRIPTION",
                 "The attached document does not look like a prescription. Attach the "
                 "prescription itself, not a bill or a discharge summary.",
                 field="prescription_doc_s3_key")

    # Layer 2. The page says it has already been filled, which catches a
    # dispense made outside this system entirely.
    if prescription.dispensed_stamp_detected:
        stamped_on = _fmt(prescription.dispensed_stamp_date)
        pf.block("RX_ALREADY_DISPENSED",
                 "This prescription is marked as already dispensed"
                 + (f" on {stamped_on}" if stamped_on else "")
                 + ". It cannot be used again.",
                 field="prescription_doc_s3_key",
                 params={"date": stamped_on})
        if stamp_shared_with:
            pf.warn("RX_STAMP_NOT_UNIQUE",
                    f"The same dispensing stamp appears on {stamp_shared_with} other "
                    "prescription(s) on record.",
                    params={"count": stamp_shared_with})

    rx_date = prescription.prescription_date
    if rx_date is None:
        # A date found in the page text rather than returned as the model's
        # answer. It is offered, never applied: the pharmacist sends it back
        # as the prescription date if it matches the paper, and the block
        # below stands until they do. Warning first so the preview shows the
        # suggestion beside the thing it answers.
        if prescription.date_candidate:
            pf.warn("RX_DATE_FOUND_ON_PAGE",
                    f"{_fmt(prescription.date_candidate)} appears on the prescription "
                    "but was not read as its date. Check it against the paper and "
                    "confirm it to continue.",
                    field="prescription_date",
                    params={"date": _fmt(prescription.date_candidate)})
        # Without a date neither the validity nor the re-use rule can run, so
        # this blocks until someone types it in. `date_source` then records
        # that a human, not the reading, supplied it.
        pf.block("RX_DATE_REQUIRED",
                 "The prescription date could not be read. Enter the date written on "
                 "the prescription to continue.",
                 field="prescription_date")
    elif rx_date > today:
        pf.block("RX_DATE_IN_FUTURE",
                 f"The prescription is dated {_fmt(rx_date)}, which is in the future. "
                 "Check the date written on the prescription.",
                 field="prescription_date",
                 params={"date": _fmt(rx_date)})
    else:
        age = (today - rx_date).days
        if age > rule.valid_days:
            pf.block("RX_EXPIRED",
                     f"The prescription is dated {_fmt(rx_date)}, {age} days ago, and is "
                     f"valid for {rule.valid_days} days. Ask the patient for a current "
                     "prescription.",
                     field="prescription_date",
                     params={"date": _fmt(rx_date), "age_days": age,
                             "valid_days": rule.valid_days})
        elif age > rule.valid_days - NEAR_EXPIRY_DAYS:
            left = rule.valid_days - age
            pf.warn("RX_NEAR_EXPIRY",
                    f"The prescription is dated {_fmt(rx_date)} and stops being valid in "
                    f"{left} day(s).",
                    field="prescription_date",
                    params={"date": _fmt(rx_date), "days_left": left})

    if prescription.date_source == PrescriptionDateSourceEnum.OCR_OVERRIDDEN:
        pf.warn("RX_DATE_OVERRIDDEN",
                f"The prescription date was corrected by hand to {_fmt(rx_date)}. "
                "The original reading is kept on record.",
                field="prescription_date",
                params={"date": _fmt(rx_date)})

    _check_reuse(pf, prior_uses, rule=rule, drug_name=drug_name, today=today)

    if prescription.legibility == "poor":
        pf.warn("RX_POOR_LEGIBILITY",
                "The prescription image is hard to read. Check the details against the "
                "paper in front of you.")
    if prescription.confidence is not None and float(prescription.confidence) < LOW_CONFIDENCE:
        pf.warn("RX_LOW_CONFIDENCE",
                "Some details were read with low confidence. Confirm the date and the "
                "drug before you dispense.",
                params={"confidence": float(prescription.confidence)})

    if not _drug_is_listed(read_drug_names, drug_name):
        pf.warn("RX_DRUG_NOT_LISTED",
                f"{drug_name} was not found among the drugs read off this prescription. "
                "Check that the prescription covers it.",
                field="drug_code",
                params={"drug": drug_name or ""})


def _drug_is_listed(
    read_drug_names: Optional[Sequence[str]], drug_name: Optional[str],
) -> bool:
    """Does the transcription mention the drug being dispensed?

    Works from the reading in hand, not from anything stored: the drug list is
    read for this dispense, used for this warning, and never written down.

    Deliberately generous - a shared four-letter stem counts, because a
    prescription says "Alprax 0.5" where the product master says "Alprazolam
    Tablets 0.5mg". It only ever warns, so a miss costs the pharmacist a glance
    rather than a blocked sale, and nothing transcribed at all stays silent:
    unreadable is not evidence the drug is absent.
    """
    if not drug_name or not read_drug_names:
        return True
    wanted = {w[:4] for w in _tokens(drug_name)}
    if not wanted:
        return True
    for listed in read_drug_names:
        if any(word[:4] in wanted for word in _tokens(listed)):
            return True
    return False


def _tokens(value: str) -> list[str]:
    cleaned = "".join(c if c.isalnum() else " " for c in (value or "").lower())
    return [word for word in cleaned.split() if len(word) >= 4]


def _check_reuse(
    pf: Preflight,
    prior_uses: Sequence[PriorUse],
    *,
    rule: ValidityRule,
    drug_name: Optional[str],
    today: date,
) -> None:
    """This drug dispensed against this prescription too recently.

    Scoped to the drug, so a second dispense of something else on the same
    prescription is allowed through — which is what makes a multi-drug
    prescription usable at more than one pharmacy.
    """
    if not prior_uses:
        return
    latest = max(prior_uses, key=lambda use: use.dispensed_at)
    last = latest.dispensed_at.date()
    gap = (today - last).days
    drug = drug_name or "This drug"
    if gap >= rule.reuse_gap_days:
        pf.warn("RX_REUSED",
                f"{drug} was dispensed against this prescription on {_fmt(last)}.",
                params={"date": _fmt(last), "drug": drug_name or ""})
        return

    wait = rule.reuse_gap_days - gap
    if latest.same_prescription:
        pf.block("RX_REUSED_TOO_SOON",
                 f"{drug} was already dispensed against this prescription on "
                 f"{_fmt(last)}. It cannot be dispensed again for another "
                 f"{wait} day(s).",
                 field="prescription_doc_s3_key",
                 params={"date": _fmt(last), "gap_days": rule.reuse_gap_days,
                         "wait_days": wait, "drug": drug_name or ""})
    else:
        pf.block("RX_DUPLICATE_PRESCRIPTION",
                 f"A prescription with the same details was already used to dispense "
                 f"{drug} on {_fmt(last)}. It cannot be used again for another "
                 f"{wait} day(s).",
                 field="prescription_doc_s3_key",
                 params={"date": _fmt(last), "wait_days": wait,
                         "drug": drug_name or "", "matched_on": latest.matched_on or ""})
