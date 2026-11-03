"""
Recognising a prescription that has been presented before, without keeping
anything about the patient.

Nothing legible is stored. What a prescription says is reduced to digests, and
two prescriptions are the same when enough of those digests agree. The page
itself is never kept, so these digests are all there is to match on.

Four fields are read off the image: patient, date, drugs, doctor. Measured on
the project's sample prescriptions, each read three times (as supplied, turned
sideways, photographed again):

    doctor (printed on the letterhead)   16/16 readings agreed
    clinic (printed)                     14/16
    patient (handwritten)                 8/12
    date (handwritten)                    8/12
    drug list                             1/16

A single hash of all four matched 0 of 16 re-presentations, because one
differing field changes the hash and the drug list almost always differs. So a
match is 3 of the 4 agreeing, which caught 6 of 16 with no false matches. Two
of four was tempting (12 of 16) but unsafe: two patients seen by one doctor on
one day already share two fields.

To keep that an indexed lookup rather than a scan, every three-field
combination is stored separately — "3 of 4 agree" is then "one of these four
digests matches". A combination is only produced when all three of its parts
were readable, which is why a page with two readable fields never matches.

Digests are HMAC, not a bare hash: a patient name, a date or a clinic name is
small enough to enumerate, so an unkeyed digest of one would be reversible by
anyone who obtained the table. The key lives in configuration and never in the
database. The cost of that choice is that it can never be rotated, because the
plaintext it was computed from is gone.
"""
import hashlib
import hmac
import re
from datetime import date
from typing import Iterable, Mapping, Optional

from core.config import get_settings

settings = get_settings()

# Each word is cut to this many characters before hashing, so that one letter
# misread does not change the digest. It made no measurable difference on the
# sample - the failures there were whole fields, not single letters - but it
# costs nothing and covers the case the sample happens not to contain.
STEM = 4

# The three-field combinations of (patient, date, drugs, doctor). Storing all
# four is what turns "3 of 4 agree" into an equality lookup.
COMBINATIONS: dict[str, tuple[str, ...]] = {
    "PATIENT_DATE_DRUGS": ("patient", "date", "drugs"),
    "PATIENT_DATE_DOCTOR": ("patient", "date", "doctor"),
    "PATIENT_DRUGS_DOCTOR": ("patient", "drugs", "doctor"),
    "DATE_DRUGS_DOCTOR": ("date", "drugs", "doctor"),
}


def file_sha256(data: bytes) -> str:
    """The exact bytes. Identifies a re-upload, and keys the stored reading so
    the same document is never sent to the model twice."""
    return hashlib.sha256(data).hexdigest()


# ── Reducing what was read to something comparable ───────────────────────────

def _fold(value: Optional[str]) -> str:
    """Lower case, punctuation and runs of spaces removed."""
    return " ".join(re.sub(r"[^a-z0-9]+", " ", (value or "").lower()).split())


def normalise_person(value: Optional[str]) -> str:
    """A person's name as a sorted set of word stems.

    Sorted because two readings of one page put the words in a different order
    often enough to matter; stemmed because handwriting read twice comes back
    "Mukhtar" and "Mukhter". Words shorter than three characters are dropped,
    which removes initials and honorifics that one reading includes and
    another does not.
    """
    return " ".join(sorted({w[:STEM] for w in _fold(value).split() if len(w) >= 3}))


def normalise_drugs(names: Optional[Iterable[str]]) -> str:
    """The drugs on the page, as a sorted set of stems of their first words.

    "Alprax 0.5" and "Alprazolam Tablets 0.5mg" both reduce to "alpr", so
    strengths, pack sizes and brand suffixes drop out. Even so this field
    agreed on only 1 of 16 re-readings - it is the least reliable part of the
    key and is never the only part a match rests on.
    """
    first_words = set()
    for name in names or ():
        words = _fold(name).split()
        if words:
            first_words.add(words[0][:STEM])
    return " ".join(sorted(first_words))


def normalise_date(value: Optional[date]) -> str:
    return value.isoformat() if value else ""


# ── Digests ──────────────────────────────────────────────────────────────────

def _pepper() -> bytes:
    return (settings.prescription_hash_pepper or "").encode("utf-8")


def digest(*parts: str) -> str:
    """A keyed digest of the given parts, in the order supplied."""
    return hmac.new(
        _pepper(), "|".join(parts).encode("utf-8"), hashlib.sha256,
    ).hexdigest()


def match_digests(
    *,
    patient_name: Optional[str],
    prescription_date: Optional[date],
    drug_names: Optional[Iterable[str]],
    prescriber_name: Optional[str],
) -> dict[str, str]:
    """Every three-field combination that could be built from this reading.

    A combination whose parts were not all readable is left out rather than
    filled with a blank, which would make unrelated prescriptions collide on
    whatever they both failed to read.
    """
    fields: Mapping[str, str] = {
        "patient": normalise_person(patient_name),
        "date": normalise_date(prescription_date),
        "drugs": normalise_drugs(drug_names),
        "doctor": normalise_person(prescriber_name),
    }
    built: dict[str, str] = {}
    for kind, names in COMBINATIONS.items():
        values = [fields[name] for name in names]
        if all(values):
            built[kind] = digest(kind, *values)
    return built


def stamp_digest(
    pharmacy: Optional[str], stamped_on: Optional[date],
) -> Optional[str]:
    """Identifies one dispensing event from the stamp it left on the page.

    Two prescriptions carrying this same digest were stamped by the same
    pharmacy on the same day; many sharing one digest is a sign of a pad being
    stamped in bulk, which is worth an inspector's attention rather than an
    automatic block.
    """
    pharmacy_part = normalise_person(pharmacy)
    date_part = normalise_date(stamped_on)
    if not (pharmacy_part or date_part):
        return None
    return digest("STAMP", pharmacy_part, date_part)
