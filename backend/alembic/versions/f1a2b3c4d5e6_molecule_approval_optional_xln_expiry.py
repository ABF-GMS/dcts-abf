"""molecule-approval: XLN ID removed, doc expiry optional

Revision ID: f1a2b3c4d5e6
Revises: m1n2o3p4q5r6
Create Date: 2026-07-01

Regulator feedback: the XLN ID is no longer required for a manufacturer molecule
approval, and the document expiry must be optional rather than mandatory.

  - xln_id            NOT NULL + UNIQUE  ->  NULLABLE, unique constraint dropped.
                      Column is retained (nullable) so historical rows keep their
                      value; new approvals leave it NULL.
  - doc_expires_at    NOT NULL           ->  NULLABLE.
"""
from typing import Sequence, Union

from alembic import op


revision: str = "f1a2b3c4d5e6"
down_revision: Union[str, None] = "m1n2o3p4q5r6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint(
        "uq_mfr_molecule_approval_xln_id",
        "manufacturer_molecule_approval",
        type_="unique",
    )
    op.alter_column(
        "manufacturer_molecule_approval", "xln_id", nullable=True,
    )
    op.alter_column(
        "manufacturer_molecule_approval", "doc_expires_at", nullable=True,
    )


def downgrade() -> None:
    # Backfill placeholders so the NOT NULL / UNIQUE constraints can be restored.
    op.execute(
        "UPDATE manufacturer_molecule_approval "
        "SET xln_id = 'LEGACY-' || approval_id WHERE xln_id IS NULL"
    )
    op.execute(
        "UPDATE manufacturer_molecule_approval "
        "SET doc_expires_at = DATE '2099-12-31' WHERE doc_expires_at IS NULL"
    )
    op.alter_column(
        "manufacturer_molecule_approval", "doc_expires_at", nullable=False,
    )
    op.alter_column(
        "manufacturer_molecule_approval", "xln_id", nullable=False,
    )
    op.create_unique_constraint(
        "uq_mfr_molecule_approval_xln_id",
        "manufacturer_molecule_approval",
        ["xln_id"],
    )
