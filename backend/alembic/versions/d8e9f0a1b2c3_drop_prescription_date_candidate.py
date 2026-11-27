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
`prescription_date_source_enum`. It is unreachable once the column is gone and
no row can hold it: the column was never written outside tests.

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
    op.drop_column("prescription", "date_candidate")


def downgrade() -> None:
    op.add_column(
        "prescription",
        sa.Column("date_candidate", sa.Date(), nullable=True),
    )
