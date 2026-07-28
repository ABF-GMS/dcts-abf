"""require molecule approval document expiry

Revision ID: s7t8u9v0w1x2
Revises: r6s7t8u9v0w1
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "s7t8u9v0w1x2"
down_revision: Union[str, None] = "r6s7t8u9v0w1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Records without an expiry cannot remain valid. Mark them expired so the
    # manufacturer must re-upload a dated approval document.
    op.execute("""
        UPDATE manufacturer_molecule_approval
        SET doc_expires_at = CURRENT_DATE - INTERVAL '1 day',
            status = CASE
                WHEN status IN ('PENDING', 'ACTIVE') THEN 'EXPIRED'
                ELSE status
            END
        WHERE doc_expires_at IS NULL
    """)
    op.alter_column(
        "manufacturer_molecule_approval",
        "doc_expires_at",
        existing_type=sa.Date(),
        existing_nullable=True,
        nullable=False,
    )


def downgrade() -> None:
    op.alter_column(
        "manufacturer_molecule_approval",
        "doc_expires_at",
        existing_type=sa.Date(),
        existing_nullable=False,
        nullable=True,
    )
