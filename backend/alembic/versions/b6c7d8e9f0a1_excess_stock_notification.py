"""EXCESS_STOCK value on notification_kind_enum

Dashboard alerts for firms holding more than their licensee-category cap.

Revision ID: b6c7d8e9f0a1
Revises: a5b6c7d8e9f0
Create Date: 2026-11-03
"""
from typing import Sequence, Union

from alembic import op


revision: str = "b6c7d8e9f0a1"
down_revision: Union[str, None] = "a5b6c7d8e9f0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        "ALTER TYPE notification_kind_enum ADD VALUE IF NOT EXISTS 'EXCESS_STOCK'"
    )


def downgrade() -> None:
    # Postgres cannot drop a value from an enum type. Rows carrying it would
    # have to be rewritten first, so this is deliberately a no-op — the same
    # stance the FIRM_REGISTERED migration takes.
    pass
