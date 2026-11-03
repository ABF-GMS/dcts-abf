"""
The digests that stand in for what a prescription says.

Two properties matter and neither is obvious from reading the code: two
readings of one page must produce the same digests despite the ways OCR
differs, and two different prescriptions must not. The cases below are the
ones measured on the project's sample prescriptions - word order changing
between readings, a name with an initial in one reading and not the other, a
brand name against a molecule name.

The third property is that nothing legible survives: a digest must not be
reversible by anyone holding the table, which is why these are keyed.
"""
from datetime import date

import pytest

from services import prescription_identity as identity

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 10, 28)


def _digests(**overrides):
    defaults = dict(
        patient_name="Harpreet Kaur",
        prescription_date=TODAY,
        drug_names=["Alprazolam 0.5mg"],
        prescriber_name="Dr A Singh",
    )
    defaults.update(overrides)
    return identity.match_digests(**defaults)


# ── What the digests cover ───────────────────────────────────────────────────

async def test_every_three_field_combination_is_built():
    """Storing all four is what turns "3 of 4 agree" into an equality lookup."""
    assert set(_digests()) == {
        "PATIENT_DATE_DRUGS", "PATIENT_DATE_DOCTOR",
        "PATIENT_DRUGS_DOCTOR", "DATE_DRUGS_DOCTOR",
    }


async def test_an_unreadable_field_drops_only_the_combinations_using_it():
    """The point of four combinations: one unreadable field still leaves one."""
    assert set(_digests(patient_name=None)) == {"DATE_DRUGS_DOCTOR"}
    assert set(_digests(prescription_date=None)) == {"PATIENT_DRUGS_DOCTOR"}


async def test_two_unreadable_fields_leave_nothing_to_match_on():
    """Rather than hashing blanks, which would make every poorly-read
    prescription match every other one."""
    assert _digests(patient_name=None, prescription_date=None) == {}


async def test_a_blank_field_is_not_hashed_as_a_blank():
    assert _digests(patient_name="   ") == _digests(patient_name=None)


# ── Surviving a second reading ───────────────────────────────────────────────

async def test_case_and_punctuation_do_not_change_the_digests():
    assert _digests(patient_name="HARPREET  KAUR.") == _digests()


async def test_word_order_does_not_change_the_digests():
    """Two readings of one page put the words in different orders often
    enough to matter."""
    assert _digests(patient_name="Kaur Harpreet") == _digests()


async def test_an_initial_in_one_reading_only_does_not_change_the_digests():
    """Words under three characters are dropped, so "Dr A Singh" and
    "Dr Singh" agree."""
    assert _digests(prescriber_name="Dr Singh") == _digests()


async def test_one_misread_letter_does_not_change_the_digests():
    """Handwriting read twice comes back "Mukhtar" and "Mukhter"."""
    assert _digests(patient_name="Mukhtar Gill") == _digests(patient_name="Mukhter Gill")


async def test_a_brand_name_and_a_molecule_name_agree():
    """"Alprax 0.5" and "Alprazolam Tablets 0.5mg" both reduce to one stem."""
    assert _digests(drug_names=["Alprax 0.5"]) == _digests()


async def test_the_order_of_the_drugs_does_not_matter():
    assert (_digests(drug_names=["Tramadol", "Alprazolam"])
            == _digests(drug_names=["Alprazolam", "Tramadol"]))


# ── Telling prescriptions apart ──────────────────────────────────────────────

async def test_a_different_patient_changes_every_digest_that_uses_them():
    other = _digests(patient_name="Gurpreet Kaur")
    base = _digests()
    assert other["PATIENT_DATE_DOCTOR"] != base["PATIENT_DATE_DOCTOR"]
    # The one combination that does not use the patient is unchanged, which is
    # how two patients of one doctor on one day still share a single digest -
    # and why one shared digest is a match but is scoped to the drug.
    assert other["DATE_DRUGS_DOCTOR"] == base["DATE_DRUGS_DOCTOR"]


async def test_a_different_date_changes_the_digests_that_use_it():
    other = _digests(prescription_date=date(2026, 10, 27))
    assert other["PATIENT_DATE_DOCTOR"] != _digests()["PATIENT_DATE_DOCTOR"]


async def test_a_different_doctor_changes_the_digests_that_use_them():
    other = _digests(prescriber_name="Dr B Kumar")
    assert other["PATIENT_DATE_DOCTOR"] != _digests()["PATIENT_DATE_DOCTOR"]


async def test_an_extra_drug_changes_the_drug_digests():
    other = _digests(drug_names=["Alprazolam 0.5mg", "Tramadol"])
    base = _digests()
    assert other["PATIENT_DATE_DRUGS"] != base["PATIENT_DATE_DRUGS"]
    assert other["PATIENT_DATE_DOCTOR"] == base["PATIENT_DATE_DOCTOR"]


async def test_each_combination_has_its_own_digest():
    """Mixing them up would let a patient+date+drugs digest match a
    date+drugs+doctor one."""
    assert len(set(_digests().values())) == 4


# ── Keyed, not merely hashed ─────────────────────────────────────────────────

async def test_the_digest_depends_on_the_pepper(monkeypatch):
    """A patient name is small enough to enumerate, so an unkeyed digest of one
    would be reversible by anyone holding the table."""
    before = _digests()
    monkeypatch.setattr(identity.settings, "prescription_hash_pepper", "a-different-key")
    assert _digests() != before


async def test_nothing_legible_appears_in_a_digest():
    for value in _digests().values():
        assert len(value) == 64
        assert all(c in "0123456789abcdef" for c in value)
        assert "harpreet" not in value


# ── The stamp ────────────────────────────────────────────────────────────────

async def test_one_stamp_gives_one_digest():
    assert (identity.stamp_digest("Nanak Pharmaceuticals", TODAY)
            == identity.stamp_digest("nanak  pharmaceuticals.", TODAY))


async def test_stamps_from_different_days_differ():
    assert (identity.stamp_digest("Nanak Pharmaceuticals", TODAY)
            != identity.stamp_digest("Nanak Pharmaceuticals", date(2026, 10, 27)))


async def test_a_stamp_with_a_date_but_no_pharmacy_still_identifies_something():
    assert identity.stamp_digest(None, TODAY) is not None


async def test_an_unreadable_stamp_has_no_digest():
    assert identity.stamp_digest(None, None) is None
    assert identity.stamp_digest("  ", None) is None


# ── The file itself ──────────────────────────────────────────────────────────

async def test_the_same_bytes_hash_the_same_way():
    assert identity.file_sha256(b"abc") == identity.file_sha256(b"abc")
    assert identity.file_sha256(b"abc") != identity.file_sha256(b"abd")
