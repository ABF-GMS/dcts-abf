"""Drop the scanned-date candidate column again.

`c7d8e9f0a1b2` added `prescription.date_candidate` to hold a date recovered
from the page text when the model returned none. Measured against real
uploads the scan never once produced a usable date: on the first sample set
it offered four candidates and all four were wrong — two invoice dates off
pharmacy bills, a download date off an Aadhaar card, and a follow-up date
twenty-five days after the dispensing it was meant to describe. On the second
set, fifteen prescriptions where the model misread two dates, it offered
nothing at all. The feature is removed rather than left dormant; the
pharmacist is asked for the date by hand, which is what happened before it
existed and what happened throughout its life.

That revision is already pushed, so it is superseded here rather than edited.
Postgres cannot remove a value from an enum type, so `OCR_SCANNED` stays in
`prescription_date_source_enum` and becomes unreachable.

Any row that already holds it has to be moved first. The Python enum no
longer defines the value, and SQLAlchemy raises LookupError rather than
returning None when a column comes back with a label it does not know, so a
single stranded row would break every read of that prescription - the
dispensing screen included. Those rows become MANUAL, which is what they
were: a pharmacist compared the date with the paper and entered it. The only
thing lost is that the box was pre-filled when they did.

Revision ID: d8e9f0a1b2c3
Revises: c7d8e9f0a1b2
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d8e9f0a1b2c3"
down_revision: Union[str, Sequence[str], None] = "c7d8e9f0a1b2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Before the column goes, so a deployment that ran c7d8e9f0a1b2 and took
    # even one confirmation does not strand a row the application cannot read.
    #
    # Compared as text, not as the enum. env.py wraps the whole chain in one
    # transaction, so on a database new enough to run c7d8e9f0a1b2 in that
    # same transaction, Postgres refuses to parse 'OCR_SCANNED' as an enum
    # literal - the value is not committed yet - and the deployment dies here
    # rather than on the one row this exists for. Casting the column sidesteps
    # the literal entirely, and matches nothing on exactly the databases where
    # there is nothing to match.
    op.execute(
        "UPDATE prescription SET date_source = 'MANUAL' "
        "WHERE date_source::text = 'OCR_SCANNED'"
    )
    op.drop_column("prescription", "date_candidate")


def downgrade() -> None:
    op.add_column(
        "prescription",
        sa.Column("date_candidate", sa.Date(), nullable=True),
    )
