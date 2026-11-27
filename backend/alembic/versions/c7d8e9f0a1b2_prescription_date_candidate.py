"""A date scanned off the page, pending the pharmacist's confirmation.

The model returns no date for a sizeable share of real prescriptions even when
one is plainly printed on them. `prescription.date_candidate` holds a date
recovered from the page text in that case. It is deliberately not
`prescription_date`: the expiry rule and the duplicate digests must not run on
a date nobody has checked, so the candidate is only ever shown to the
pharmacist, and becomes the prescription's date when they confirm it.

`OCR_SCANNED` records that provenance. Postgres cannot remove a value from an
enum type, so the downgrade drops the column and leaves the value in place —
harmless, since no row can reference it once the column is gone.

Revision ID: c7d8e9f0a1b2
Revises: b6c7d8e9f0a1
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c7d8e9f0a1b2"
down_revision: Union[str, Sequence[str], None] = "b6c7d8e9f0a1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

DATE_SOURCE_NAME = "prescription_date_source_enum"


def upgrade() -> None:
    # Allowed inside a transaction since Postgres 12, as long as the new value
    # is not also used in it. Nothing here writes a row.
    op.execute(
        f"ALTER TYPE {DATE_SOURCE_NAME} ADD VALUE IF NOT EXISTS 'OCR_SCANNED'"
    )
    op.add_column(
        "prescription",
        sa.Column("date_candidate", sa.Date(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("prescription", "date_candidate")
