"""
The prescription rules: already dispensed, expired, re-used too soon.

Each rule is exercised on both sides of its boundary, because the boundary is
the part a regulator will ask about: 30 days passes, 31 does not; a re-use on
day 15 is allowed, on day 14 it is not.

The vision model is never called here. `evaluate` reads a Prescription row, so
the tests build rows directly and the reading stays a separate concern.
"""
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import HTTPException

from models.enums import (
    PrescriptionAnalysisStatusEnum,
    PrescriptionDateSourceEnum,
)
from models.prescription import Prescription
from services import prescription_rules as rules
from services.preflight import Preflight

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 10, 28)
RULE = rules.ValidityRule(valid_days=30, reuse_gap_days=15)
DRUG = "MOL-012"


def _rx(**overrides) -> Prescription:
    """A clean, readable prescription dated today, before overrides."""
    defaults = dict(
        prescription_id="test-rx-1",
        sha256="0" * 64,
        analysis_status=PrescriptionAnalysisStatusEnum.OK,
        is_prescription=True,
        legibility="good",
        confidence=0.92,
        prescription_date=TODAY,
        date_source=PrescriptionDateSourceEnum.OCR,
        dispensed_stamp_detected=False,
        use_count=0,
        first_seen_by_node_id="test-retailer",
    )
    defaults.update(overrides)
    return Prescription(**defaults)


def _use(days_ago: int, *, same_prescription: bool = True, drug: str = DRUG) -> rules.PriorUse:
    return rules.PriorUse(
        prescription_id="test-rx-1" if same_prescription else "test-rx-other",
        drug_code=drug,
        dispensed_at=datetime(TODAY.year, TODAY.month, TODAY.day, 10, tzinfo=UTC)
        - timedelta(days=days_ago),
        same_prescription=same_prescription,
        matched_on=None if same_prescription else "PATIENT_DATE_DOCTOR",
    )


def _run(prescription: Prescription, **kwargs) -> Preflight:
    pf = Preflight(collect=True)
    rules.evaluate(pf, prescription, rule=RULE, today=TODAY, **kwargs)
    return pf


def _codes(issues) -> set[str]:
    return {issue.code for issue in issues}


# ── A clean prescription passes ──────────────────────────────────────────────

async def test_readable_current_prescription_raises_nothing():
    pf = _run(_rx(), drug_name="Alprazolam", read_drug_names=["Alprazolam 0.5mg"])
    assert pf.ok
    assert pf.warnings == []


# ── Layer 2: the stamp ───────────────────────────────────────────────────────

async def test_dispensed_stamp_blocks_with_the_stamped_date():
    pf = _run(_rx(
        dispensed_stamp_detected=True,
        dispensed_stamp_date=date(2026, 7, 24),
    ))
    issue = next(e for e in pf.errors if e.code == "RX_ALREADY_DISPENSED")
    # The pharmacist is told when, so they can check it against the paper.
    assert "24 Jul 2026" in issue.message
    assert issue.params["date"] == "24 Jul 2026"


async def test_dispensed_stamp_without_a_date_still_blocks():
    pf = _run(_rx(dispensed_stamp_detected=True))
    assert "RX_ALREADY_DISPENSED" in _codes(pf.errors)


async def test_a_stamp_seen_on_other_prescriptions_is_reported():
    """One pad stamped in bulk is an inspector's problem, not a second block."""
    pf = _run(_rx(dispensed_stamp_detected=True), stamp_shared_with=4)
    assert "RX_ALREADY_DISPENSED" in _codes(pf.errors)
    warning = next(w for w in pf.warnings if w.code == "RX_STAMP_NOT_UNIQUE")
    assert warning.params["count"] == 4


async def test_an_unstamped_prescription_says_nothing_about_stamps():
    pf = _run(_rx(), stamp_shared_with=0)
    assert "RX_STAMP_NOT_UNIQUE" not in _codes(pf.warnings)


async def test_a_document_that_is_not_a_prescription_blocks():
    pf = _run(_rx(is_prescription=False))
    assert "RX_NOT_A_PRESCRIPTION" in _codes(pf.errors)


# ── Validity window ──────────────────────────────────────────────────────────

async def test_prescription_on_the_last_valid_day_passes():
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=30)))
    assert pf.ok


async def test_prescription_one_day_past_validity_blocks():
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=31)))
    issue = next(e for e in pf.errors if e.code == "RX_EXPIRED")
    assert issue.params["age_days"] == 31
    assert issue.params["valid_days"] == 30
    assert issue.field == "prescription_date"


async def test_prescription_close_to_expiry_warns_but_does_not_block():
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=28)))
    assert pf.ok
    assert next(w for w in pf.warnings if w.code == "RX_NEAR_EXPIRY").params["days_left"] == 2


async def test_validity_is_read_from_the_rule_not_hardcoded():
    """A schedule configured at 7 days expires a three-week-old prescription."""
    pf = Preflight(collect=True)
    rules.evaluate(pf, _rx(prescription_date=TODAY - timedelta(days=21)),
                   rule=rules.ValidityRule(valid_days=7, reuse_gap_days=15), today=TODAY)
    assert "RX_EXPIRED" in _codes(pf.errors)


async def test_missing_date_blocks_so_someone_must_type_it_in():
    pf = _run(_rx(prescription_date=None, date_source=None))
    assert next(e for e in pf.errors if e.code == "RX_DATE_REQUIRED").field == "prescription_date"
    # Without a date the validity rule cannot run, so it must not pretend to
    # have passed by reporting nothing else about the date.
    assert "RX_EXPIRED" not in _codes(pf.errors)


async def test_a_date_found_on_the_page_is_offered_but_still_blocks():
    """The scan found a date the model would not return. It is reported so the
    pharmacist can confirm it, and the sale stays blocked until they do: an
    unchecked date must not decide a thirty-day expiry."""
    found = TODAY - timedelta(days=4)
    pf = _run(_rx(prescription_date=None, date_source=None, date_candidate=found))

    assert "RX_DATE_REQUIRED" in _codes(pf.errors)
    warning = next(w for w in pf.warnings if w.code == "RX_DATE_FOUND_ON_PAGE")
    assert warning.field == "prescription_date"
    assert warning.params["date"] == "24 Oct 2026"


async def test_nothing_is_offered_when_the_scan_found_nothing():
    """A page with no date and one whose date we recovered call for different
    things from the pharmacist."""
    pf = _run(_rx(prescription_date=None, date_source=None))

    assert "RX_DATE_REQUIRED" in _codes(pf.errors)
    assert "RX_DATE_FOUND_ON_PAGE" not in _codes(pf.warnings)


async def test_a_read_date_is_not_second_guessed_by_a_candidate():
    """Once there is a date to run on, there is nothing to confirm."""
    pf = _run(_rx(date_candidate=TODAY - timedelta(days=9)))

    assert "RX_DATE_FOUND_ON_PAGE" not in _codes(pf.warnings)
    assert pf.ok


async def test_the_save_path_rejects_an_unconfirmed_candidate():
    """The preview reports it; the save refuses it. A pharmacist who never
    looked at the suggestion cannot dispense on it."""
    pf = Preflight(collect=False)
    with pytest.raises(HTTPException) as raised:
        rules.evaluate(
            pf,
            _rx(prescription_date=None, date_source=None,
                date_candidate=TODAY - timedelta(days=4)),
            rule=RULE, today=TODAY,
        )

    assert raised.value.detail["code"] == "RX_DATE_REQUIRED"


async def test_future_date_blocks():
    pf = _run(_rx(prescription_date=TODAY + timedelta(days=1)))
    assert "RX_DATE_IN_FUTURE" in _codes(pf.errors)


async def test_hand_corrected_date_is_reported_but_allowed():
    pf = _run(_rx(date_source=PrescriptionDateSourceEnum.OCR_OVERRIDDEN))
    assert pf.ok
    assert "RX_DATE_OVERRIDDEN" in _codes(pf.warnings)


# ── Layer 1: re-use, scoped to the drug ──────────────────────────────────────

async def test_the_same_drug_inside_the_gap_blocks():
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=20)),
              prior_uses=[_use(14)], drug_name="Alprazolam")
    issue = next(e for e in pf.errors if e.code == "RX_REUSED_TOO_SOON")
    assert issue.params["wait_days"] == 1
    assert issue.params["drug"] == "Alprazolam"


async def test_the_same_drug_on_the_gap_boundary_is_allowed_but_reported():
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=20)),
              prior_uses=[_use(15)], drug_name="Alprazolam")
    assert pf.ok
    assert "RX_REUSED" in _codes(pf.warnings)


async def test_a_prescription_with_no_prior_use_of_this_drug_passes():
    """The caller scopes the lookup by drug, so another molecule never
    reaches the rule - which is what lets one prescription be dispensed at two
    pharmacies for two different drugs."""
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=5)), prior_uses=[])
    assert pf.ok
    assert "RX_REUSED_TOO_SOON" not in _codes(pf.errors)


async def test_a_matching_prescription_blocks_as_a_duplicate():
    """Three of the four fields agreed with a different record, and that record
    was used for this drug two days ago."""
    pf = _run(_rx(), prior_uses=[_use(2, same_prescription=False)],
              drug_name="Alprazolam")
    issue = next(e for e in pf.errors if e.code == "RX_DUPLICATE_PRESCRIPTION")
    assert issue.params["wait_days"] == 13
    assert issue.params["matched_on"] == "PATIENT_DATE_DOCTOR"


async def test_the_most_recent_use_decides():
    pf = _run(_rx(), prior_uses=[_use(20), _use(3)], drug_name="Alprazolam")
    issue = next(e for e in pf.errors if e.code == "RX_REUSED_TOO_SOON")
    assert issue.params["wait_days"] == 12


async def test_an_expired_prescription_used_before_blocks_on_both_counts():
    """Both reasons are collected, so the preview shows the whole picture."""
    pf = _run(_rx(prescription_date=TODAY - timedelta(days=40)), prior_uses=[_use(3)])
    assert {"RX_EXPIRED", "RX_REUSED_TOO_SOON"} <= _codes(pf.errors)


async def test_the_save_path_raises_on_the_first_block():
    """collect=False keeps the existing error-envelope behaviour."""
    pf = Preflight(collect=False)
    with pytest.raises(HTTPException) as exc:
        rules.evaluate(pf, _rx(dispensed_stamp_detected=True), rule=RULE, today=TODAY)
    assert exc.value.detail["code"] == "RX_ALREADY_DISPENSED"


# ── Advisory signals ─────────────────────────────────────────────────────────

async def test_low_confidence_warns_without_blocking():
    pf = _run(_rx(confidence=0.42))
    assert pf.ok
    assert "RX_LOW_CONFIDENCE" in _codes(pf.warnings)


async def test_failed_analysis_warns_and_the_missing_date_blocks():
    pf = _run(_rx(
        analysis_status=PrescriptionAnalysisStatusEnum.TIMED_OUT,
        is_prescription=None, prescription_date=None, date_source=None,
        confidence=None, legibility=None,
    ))
    assert "RX_ANALYSIS_UNAVAILABLE" in _codes(pf.warnings)
    assert "RX_DATE_REQUIRED" in _codes(pf.errors)


async def test_poor_legibility_warns():
    pf = _run(_rx(legibility="poor"))
    assert pf.ok
    assert "RX_POOR_LEGIBILITY" in _codes(pf.warnings)


async def test_a_drug_missing_from_the_prescription_warns():
    pf = _run(_rx(), drug_name="Tramadol Capsules 50mg",
              read_drug_names=["Alprazolam 0.5mg"])
    assert pf.ok
    assert "RX_DRUG_NOT_LISTED" in _codes(pf.warnings)


async def test_a_brand_name_on_the_paper_still_matches_the_molecule():
    """"Alprax" against "Alprazolam Tablets" must not cry wolf."""
    pf = _run(_rx(), drug_name="Alprazolam Tablets 0.5mg", read_drug_names=["Alprax 0.5"])
    assert "RX_DRUG_NOT_LISTED" not in _codes(pf.warnings)


async def test_an_unreadable_drug_list_does_not_warn_about_the_drug():
    """Nothing transcribed is not evidence the drug is absent."""
    pf = _run(_rx(), drug_name="Tramadol Capsules 50mg", read_drug_names=[])
    assert "RX_DRUG_NOT_LISTED" not in _codes(pf.warnings)
