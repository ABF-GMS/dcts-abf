"""
What comes back from the model is untrusted text.

No network here: these exercise the parsing between the model's reply and the
database. Every value is bounded to its column, anything unparseable becomes
None rather than an exception, and a reply with no usable content is reported
as a failure instead of crashing the sale.
"""
from datetime import date

import pytest

from models.enums import PrescriptionAnalysisStatusEnum
from services import prescription_analysis as analysis

pytestmark = pytest.mark.asyncio


def _reply(payload: dict) -> dict:
    """A Vertex response carrying one JSON part."""
    import json
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]}


async def test_a_full_reading_maps_across():
    result = analysis._build_result({
        "is_prescription": True,
        "patient_name": "Harpreet Kaur",
        "patient_age": "34 yrs",
        "prescriber_name": "Dr A Singh",
        "prescriber_registration_no": "PMC-12345",
        "prescription_date": "2026-10-20",
        "drugs": [{"name": "Alprazolam", "strength": "0.5mg", "quantity": "10"}],
        "dispensed_stamp_present": False,
        "legibility": "good",
        "confidence": 0.93,
    }, model="gemini-2.5-flash")

    assert result.status == PrescriptionAnalysisStatusEnum.OK
    assert result.prescription_date == date(2026, 10, 20)
    assert result.drugs == [{"name": "Alprazolam", "strength": "0.5mg", "quantity": "10"}]
    assert result.confidence == 0.93


async def test_long_values_are_cut_to_their_column_width():
    result = analysis._build_result({
        "patient_name": "A" * 900,
        "prescriber_registration_no": "B" * 400,
        "dispensed_stamp_text": "C" * 900,
        "patient_age": "D" * 90,
    }, model="m")
    assert len(result.patient_name) == 255
    assert len(result.prescriber_reg_no) == 100
    assert len(result.dispensed_stamp_text) == 255
    assert len(result.patient_age) == 20


async def test_an_empty_field_becomes_none_not_an_empty_string():
    result = analysis._build_result(
        {"patient_name": "   ", "prescriber_registration_no": ""}, model="m")
    assert result.patient_name is None
    assert result.prescriber_reg_no is None


@pytest.mark.parametrize("value", ["", "   ", "not a date", "2026-13-45", None])
async def test_an_unreadable_date_becomes_none(value):
    assert analysis._parse_date(value) is None


async def test_a_day_first_date_is_readable():
    """"20/10/2026" was on the unreadable list above while the parser took
    ISO only. It is an ordinary Indian date and is now read as one; the
    formats are covered in full in test_prescription_dates.py."""
    assert analysis._parse_date("20/10/2026") == date(2026, 10, 20)


async def test_an_implausible_year_is_treated_as_a_misreading():
    """A stray "1900" would otherwise expire the sale for the wrong reason."""
    assert analysis._parse_date("1900-01-01") is None
    assert analysis._parse_date("2026-10-20") == date(2026, 10, 20)


async def test_a_datetime_is_accepted_as_its_date():
    assert analysis._parse_date("2026-10-20T00:00:00Z") == date(2026, 10, 20)


@pytest.mark.parametrize("value,expected", [
    (1.4, 1.0), (-2, 0.0), ("0.92", 0.92), ("rubbish", None), (None, None),
])
async def test_confidence_is_clamped_to_zero_one(value, expected):
    assert analysis._parse_confidence(value) == expected


async def test_junk_in_the_drug_list_is_dropped():
    drugs = analysis._parse_drugs([
        {"name": "Alprazolam", "strength": "0.5mg"},
        {"strength": "no name here"},
        "a bare string",
        {"name": "   "},
        {"name": "Tramadol", "quantity": "X" * 400},
    ])
    assert [d["name"] for d in drugs] == ["Alprazolam", "Tramadol"]
    assert len(drugs[1]["quantity"]) == 120


async def test_a_long_drug_list_is_capped():
    drugs = analysis._parse_drugs([{"name": f"Drug {i}"} for i in range(50)])
    assert len(drugs) == analysis._MAX_DRUGS


async def test_an_empty_drug_list_is_none_not_an_empty_list():
    """None means "nothing was read", which must not read as "no drugs on it"."""
    assert analysis._parse_drugs([]) is None
    assert analysis._parse_drugs("not a list") is None


async def test_legibility_outside_the_three_values_is_dropped():
    assert analysis._parse_legibility("GOOD") == "good"
    assert analysis._parse_legibility("illegible") is None


async def test_the_json_part_is_found_in_a_normal_reply():
    assert analysis._first_json_part(_reply({"a": 1})) == {"a": 1}


@pytest.mark.parametrize("response", [
    {},
    {"candidates": []},
    {"candidates": [{}]},
    {"candidates": [{"content": {}}]},
    {"candidates": [{"content": {"parts": []}}]},
    {"candidates": [{"content": {"parts": [{"text": "not json"}]}}]},
    {"candidates": [{"content": {"parts": [{"text": "[1, 2]"}]}}]},
    {"candidates": [{"finishReason": "SAFETY"}]},
])
async def test_a_reply_without_usable_content_is_reported_not_raised(response):
    assert analysis._first_json_part(response) is None


async def test_the_first_usable_part_wins_over_an_unusable_one():
    response = {"candidates": [{"content": {"parts": [
        {"text": ""}, {"text": "not json"}, {"text": '{"ok": true}'},
    ]}}]}
    assert analysis._first_json_part(response) == {"ok": True}


async def test_an_unconfigured_analyser_skips_rather_than_failing():
    analyser = analysis.PrescriptionAnalyser()
    analyser._project = ""
    result = await analyser.analyse(b"bytes", "image/jpeg")
    assert result.status == PrescriptionAnalysisStatusEnum.SKIPPED
    assert not result.ok


async def test_an_unsupported_file_type_is_not_sent():
    analyser = analysis.PrescriptionAnalyser()
    analyser._project = "some-project"
    result = await analyser.analyse(b"bytes", "image/heic")
    assert result.status == PrescriptionAnalysisStatusEnum.SKIPPED


async def test_an_oversized_document_is_not_sent():
    analyser = analysis.PrescriptionAnalyser()
    analyser._project = "some-project"
    oversized = b"0" * (analysis.MAX_DOCUMENT_BYTES + 1)
    result = await analyser.analyse(oversized, "image/jpeg")
    assert result.status == PrescriptionAnalysisStatusEnum.SKIPPED


async def test_the_endpoint_is_built_for_the_configured_region():
    analyser = analysis.PrescriptionAnalyser()
    analyser._project, analyser._location = "proj-1", "asia-south1"
    analyser._model = "gemini-2.5-flash"
    assert analyser.endpoint == (
        "https://asia-south1-aiplatform.googleapis.com/v1/projects/proj-1"
        "/locations/asia-south1/publishers/google/models/gemini-2.5-flash"
        ":generateContent"
    )
