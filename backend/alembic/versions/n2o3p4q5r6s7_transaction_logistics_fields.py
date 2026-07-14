"""transaction logistics fields

Revision ID: n2o3p4q5r6s7
Revises: f1a2b3c4d5e6
Create Date: 2026-07-10
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "n2o3p4q5r6s7"
down_revision: Union[str, None] = "f1a2b3c4d5e6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "transaction_log",
        sa.Column("vehicle_no", sa.String(length=30), nullable=True),
    )
    op.add_column(
        "transaction_log",
        sa.Column("logistics_partner", sa.String(length=150), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("transaction_log", "logistics_partner")
    op.drop_column("transaction_log", "vehicle_no")
