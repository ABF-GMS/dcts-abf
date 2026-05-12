"""wave1: invoice/eway doc keys on transaction_log

Revision ID: a1b2c3d4e5f6
Revises: f3c4a8d72516
Create Date: 2026-05-12

Changes:
  1. transaction_log: add invoice_doc_s3_key (Text, nullable)
     S3 key of the uploaded invoice PDF. Required for SALE dispatches but
     enforced at application layer, not DB, to keep the constraint flexible.

  2. transaction_log: add eway_bill_s3_key (Text, nullable)
     S3 key of the uploaded e-way bill PDF. Optional (sub-₹50k shipments
     may not require one).

Note: node_registry.created_by_node_id was already added by a prior migration
that is no longer tracked in this repo (revision a59b763caffd). The column
exists in the DB; this migration skips it to avoid a duplicate-column error.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, Sequence[str], None] = "f3c4a8d72516"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "transaction_log",
        sa.Column("invoice_doc_s3_key", sa.Text, nullable=True),
    )
    op.add_column(
        "transaction_log",
        sa.Column("eway_bill_s3_key", sa.Text, nullable=True),
    )


def downgrade() -> None:
    op.drop_column("transaction_log", "eway_bill_s3_key")
    op.drop_column("transaction_log", "invoice_doc_s3_key")
