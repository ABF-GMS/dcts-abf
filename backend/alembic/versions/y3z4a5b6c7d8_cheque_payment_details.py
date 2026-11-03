"""Cheque payment details on a stock movement.

Adds the cheque instrument number and a photo of the cheque, linked to the
transaction that was paid for. A CHECK constraint keeps the two columns empty
for every non-cheque payment mode; the reverse rule (a CHEQUE must carry both)
lives in the request schema, because transaction_log is append-only and rows
written before cheque capture existed cannot be backfilled.

Revision ID: y3z4a5b6c7d8
Revises: x2y3z4a5b6c7
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "y3z4a5b6c7d8"
down_revision: Union[str, Sequence[str], None] = "x2y3z4a5b6c7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "transaction_log",
        sa.Column("cheque_no", sa.String(length=50), nullable=True),
    )
    op.add_column(
        "transaction_log",
        sa.Column("cheque_image_s3_key", sa.Text(), nullable=True),
    )
    op.create_check_constraint(
        "chk_txn_cheque_details",
        "transaction_log",
        "payment_mode = 'CHEQUE' "
        "OR (cheque_no IS NULL AND cheque_image_s3_key IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint("chk_txn_cheque_details", "transaction_log", type_="check")
    op.drop_column("transaction_log", "cheque_image_s3_key")
    op.drop_column("transaction_log", "cheque_no")
