"""
Recovering a prescription date from the page text when the model returns none.

Measured on the project's fourteen sample prescriptions, four came back OK with
`prescription_date` empty — the model read the page, saw the date and declined
to commit to it. Those four are a blocked sale and a hand-typed date each, for
a date that is printed on the paper.

So the model is now also asked for the date exactly as printed and for the page
lines a date sits on, and those are scanned. The scan is held to a stricter bar
than the parser, because its input is page noise rather than an answer to a
question: it must find exactly one date, and that date must be a shape nothing
else could be. Everything it is unsure about falls back to asking the
pharmacist, which is what happened before it existed.

Nothing it finds is the prescription's date. It is a suggestion the pharmacist
confirms against the paper — see `test_prescription_service_dates`.
"""
from datetime import date

import pytest

from services.prescription_analysis import _build_result, _scan_for_date

pytestmark = pytest.mark.asyncio

EXPECTED = date(2026, 10, 24)


def _read(**payload):
    return _build_result({"is_prescription": True, **payload}, model="test")


# ── Finding the date that is there ───────────────────────────────────────────

async def test_a_date_in_a_page_line_is_found():
    """The case this exists for: the model would not answer, but it
    transcribed the line the date is on."""
    result = _read(
        prescription_date="",
        date_candidate_lines=["Patient: R. Kaur   Age: 42/F",
                              "Date: 24-Oct-2026"],
    )

    assert result.prescription_date is None
    assert result.date_candidate == EXPECTED


async def test_the_printed_field_is_scanned():
    result = _read(prescription_date="", prescription_date_printed="24-Oct-2026")

    assert result.date_candidate == EXPECTED


async def test_a_date_wrapped_in_words_is_recovered():
    """The model answered, but wrapped the date in enough prose that the
    parser rejected the whole string. The characters were right all along."""
    result = _read(prescription_date="dated 24.10.2026 (OPD)")

    assert result.prescription_date is None
    assert result.date_candidate == EXPECTED


@pytest.mark.parametrize("line", [
    "Date 24/10/2026",
    "Dt. 24-Oct-2026",
    "24th October 2026",
    "October 24, 2026",
    "Consultation on 2026-10-24 at OPD 3",
])
async def test_the_shapes_a_date_is_printed_in(line):
    assert _scan_for_date(line) == EXPECTED


# ── Not guessing ─────────────────────────────────────────────────────────────

async def test_two_different_dates_find_nothing():
    """"11/10/2026" read two ways is a month apart and the expiry window is
    thirty days, so an ambiguity has to fail rather than pick."""
    result = _read(
        prescription_date="",
        date_candidate_lines=["Date: 24-Oct-2026", "Review on 02-Nov-2026"],
    )

    assert result.date_candidate is None


async def test_the_same_date_twice_is_not_an_ambiguity():
    """A date printed on the letterhead and again beside the patient is one
    date, not two."""
    assert _scan_for_date(["Date: 24-Oct-2026", "24/10/2026"]) == EXPECTED


async def test_a_page_with_no_date_finds_nothing():
    result = _read(
        prescription_date="",
        date_candidate_lines=["Tab Alprax 0.5mg", "Reg No 45123"],
    )

    assert result.date_candidate is None


@pytest.mark.parametrize("noise", [
    "Tab Alprax 0.5mg 1-0-1 x 10 days",   # a dosage, not the 1st of January
    "Cap Gabapentin 1-1-25",              # nor a course
    "Bill No 1/2/26",                     # nor a bill number
    "Ph: 0172-234-5678",
    "BP 120/80 mmHg",
    "Age 42/F",
    "Reg No 45123 MCI",
    "Mobile 9876543210",
])
async def test_what_is_not_a_date_is_not_read_as_one(noise):
    """Each of these is a real line off a real prescription. A date offered to
    a pharmacist pre-filled is accepted far more readily than a blank box, so
    a wrong one is worse than none."""
    assert _scan_for_date(noise) is None


async def test_a_two_digit_year_in_page_noise_is_not_trusted():
    """"4/10/26" is a date, and is also indistinguishable from half the
    numbers on a prescription. The model's own date field still accepts it -
    there it is an answer, not something found lying around."""
    assert _scan_for_date("4/10/26") is None
    assert _read(prescription_date="4/10/26").prescription_date == date(2026, 10, 4)


async def test_an_impossible_date_is_not_offered():
    assert _scan_for_date("Date: 32/13/2026") is None


# ── The stamp's date is not the prescription's ───────────────────────────────

async def test_the_stamp_date_is_not_offered_as_the_prescription_date():
    """It is on the page, it parses, and it is the wrong date. Worse, it would
    read as the day the prescription was written."""
    result = _read(
        prescription_date="",
        dispensed_stamp_present=True,
        dispensed_stamp_date="2026-10-23",
        date_candidate_lines=["Dispensed 23-Oct-2026 Apollo Pharmacy"],
    )

    assert result.dispensed_stamp_date == date(2026, 10, 23)
    assert result.date_candidate is None


async def test_a_stamp_date_does_not_hide_the_prescription_date():
    """Dropping the stamp's date must not also drop a real date beside it, nor
    turn the pair into an ambiguity."""
    result = _read(
        prescription_date="",
        dispensed_stamp_present=True,
        dispensed_stamp_date="2026-10-23",
        date_candidate_lines=["Date: 24-Oct-2026",
                              "Dispensed 23-Oct-2026 Apollo Pharmacy"],
    )

    assert result.date_candidate == EXPECTED


# ── Bounds, because this input is a photograph ───────────────────────────────

async def test_only_the_first_lines_are_scanned():
    """A model returning a thousand lines must not make this loop over a
    thousand lines. The date here sits past the limit and is not reached."""
    from services.prescription_analysis import _MAX_DATE_LINES

    lines = ["Tab Alprax 0.5mg"] * (_MAX_DATE_LINES + 4)
    lines[-1] = "Date: 24-Oct-2026"

    assert _read(prescription_date="", date_candidate_lines=lines).date_candidate is None


async def test_a_line_is_truncated():
    from services.prescription_analysis import _MAX_DATE_LINE

    padded = "x" * (_MAX_DATE_LINE + 10) + " 24-Oct-2026"

    assert _read(prescription_date="", date_candidate_lines=[padded]).date_candidate is None


@pytest.mark.parametrize("lines", [None, "not a list", [], [""], [None], [123]])
async def test_a_malformed_lines_field_is_ignored(lines):
    """It comes from the model, so it can be anything."""
    assert _read(prescription_date="", date_candidate_lines=lines).date_candidate is None


# ── It only runs when it is needed ───────────────────────────────────────────

async def test_nothing_is_scanned_on_a_document_that_is_not_a_prescription():
    """Measured on the samples: a pharmacy bill offers its invoice date and an
    Aadhaar card its download date, both of which parse perfectly. The rules
    reject these documents, so a date read off one is noise at best - and the
    preview would be asking the pharmacist to confirm a date on a page it is
    simultaneously refusing."""
    result = _build_result(
        {"is_prescription": False,
         "prescription_date": "",
         "date_candidate_lines": ["TAX INVOICE", "Dated : 24-10-2026"]},
        model="test",
    )

    assert result.date_candidate is None



async def test_nothing_is_scanned_when_the_date_was_read():
    """The model's answer wins. A second date elsewhere on the page does not
    get to contradict it."""
    result = _read(
        prescription_date="24-Oct-2026",
        date_candidate_lines=["Review on 02-Nov-2026"],
    )

    assert result.prescription_date == EXPECTED
    assert result.date_candidate is None


async def test_the_preview_still_gets_the_raw_text():
    """Both can be true: a string that defeated the parser, and a date found
    inside it. The panel shows what was read as well as what to confirm."""
    result = _read(prescription_date="dated 24.10.2026 (OPD)")

    assert result.prescription_date_text == "dated 24.10.2026 (OPD)"
    assert result.date_candidate == EXPECTED


async def test_the_printed_field_stands_in_for_an_empty_one():
    result = _read(prescription_date="", prescription_date_printed="see overleaf")

    assert result.prescription_date_text == "see overleaf"
    assert result.date_candidate is None
