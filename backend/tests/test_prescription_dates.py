"""
Reading a date off a prescription, in whatever shape it was written.

The prompt asks the model for ISO and it usually obliges, but it sometimes
echoes what is printed on the page. The parser used to be `fromisoformat`
alone, so a real prescription dated "24-Oct-2026" was discarded without a
trace and the pharmacist was asked to type a date that had been read
correctly all along.

Every case below resolves to the same day, 24 October 2026, so a failure
names the format that broke rather than an arithmetic slip.
"""
from datetime import date

import pytest

from services.prescription_analysis import _build_result, _parse_date

pytestmark = pytest.mark.asyncio

EXPECTED = date(2026, 10, 24)


# ── Shapes a prescription is printed in ──────────────────────────────────────

@pytest.mark.parametrize("text", [
    "2026-10-24",            # ISO, the shape the prompt asks for
    "2026/10/24",
    "2026.10.24",
    "24-10-2026",
    "24/10/2026",
    "24.10.2026",
    "24 10 2026",
    "24-10-26",              # two-digit year
    "24-Oct-2026",           # the format that prompted all this
    "24-OCT-2026",
    "24 Oct 2026",
    "24 October 2026",
    "24th October 2026",     # ordinal suffix
    "Oct 24, 2026",          # month first, written out
    "October 24 2026",
    "24-OCT-26",
])
async def test_common_formats_all_read_as_the_same_day(text):
    assert _parse_date(text) == EXPECTED


@pytest.mark.parametrize("text", [
    "2026-10-24 06:47 PM",
    "24-Oct-2026 06:47 PM",
    "24-Oct-2026 06:47pm",
    "24/10/2026 18:47",
    "24-10-2026, 18:47:30",
])
async def test_a_time_of_day_is_ignored(text):
    """Prescriptions are often stamped "Date & Time"; only the date matters."""
    assert _parse_date(text) == EXPECTED


# ── Day-first, and when to override it ───────────────────────────────────────

async def test_an_ambiguous_date_is_read_day_first():
    """03/04 is 3 April here, not 4 March. Indian prescriptions are written
    day-first, and the preview shows the result for the pharmacist to check."""
    assert _parse_date("03/04/2026") == date(2026, 4, 3)


async def test_a_month_first_date_is_still_understood():
    """Day-first is impossible when the first number exceeds 12, so the two
    are swapped rather than the date being thrown away."""
    assert _parse_date("10/24/2026") == EXPECTED


async def test_a_four_digit_year_in_front_wins_over_day_first():
    assert _parse_date("2026-03-04") == date(2026, 3, 4)


async def test_a_month_name_removes_the_ambiguity():
    assert _parse_date("04-Mar-2026") == date(2026, 3, 4)
    assert _parse_date("Mar 4, 2026") == date(2026, 3, 4)


# ── What must not be accepted ────────────────────────────────────────────────

@pytest.mark.parametrize("text", [
    "", "   ", None, "not a date", "see overleaf", "24", "10/2026",
    "99/99/9999", "24-13-2026", "32-10-2026", "2026-02-30",
])
async def test_nonsense_is_refused(text):
    assert _parse_date(text) is None


async def test_an_implausibly_old_date_is_refused():
    """A stray 1900 is a misreading, not a very old prescription. Letting it
    through would expire the sale for the wrong reason."""
    assert _parse_date("01-01-1900") is None


async def test_an_implausibly_distant_date_is_refused():
    """Likewise 2126: better reported as unreadable than as a prescription
    written a century from now, which points the pharmacist at the wrong
    problem."""
    assert _parse_date("24-10-2126") is None


async def test_next_year_is_still_accepted():
    """The upper bound has to leave room for a clock or timezone edge."""
    assert _parse_date(f"24-10-{date.today().year + 1}") is not None


# ── The stamp date goes through the same parser ──────────────────────────────

async def test_the_dispensing_stamp_date_is_parsed_too():
    """Layer 2 keys its digest on (pharmacy, date). A stamp date that would
    not parse used to leave that digest resting on the pharmacy alone."""
    result = _build_result(
        {"is_prescription": True, "dispensed_stamp_present": True,
         "dispensed_stamp_date": "24-Oct-2026"},
        model="test",
    )
    assert result.dispensed_stamp_date == EXPECTED


# ── What the preview is told ─────────────────────────────────────────────────

async def test_an_unreadable_date_keeps_the_raw_text_for_the_preview():
    """So the panel can say what was read rather than a bare "not read" — a
    page with no date and one whose date defeated us need different things
    from the pharmacist."""
    result = _build_result(
        {"is_prescription": True, "prescription_date": "see overleaf"},
        model="test",
    )
    assert result.prescription_date is None
    assert result.prescription_date_text == "see overleaf"


async def test_a_date_that_parsed_keeps_no_raw_text():
    """Nothing to show, and nothing identifying kept beyond the request."""
    result = _build_result(
        {"is_prescription": True, "prescription_date": "24-Oct-2026"},
        model="test",
    )
    assert result.prescription_date == EXPECTED
    assert result.prescription_date_text is None


async def test_a_missing_date_keeps_no_raw_text():
    result = _build_result(
        {"is_prescription": True, "prescription_date": ""}, model="test",
    )
    assert result.prescription_date is None
    assert result.prescription_date_text is None
