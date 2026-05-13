"""wave3: two-phase destruction — new enum values, rename columns, add doc/phase2 fields

Revision ID: d1e2f3a4b5c6
Revises: c1d2e3f4a5b6
Create Date: 2026-05-13

Changes to stock_destruction:
  1. Add new enum values: CANCELLED, DOC_PENDING, COMPLETED, DOC_REJECTED
  2. Rename reviewed_by/reviewed_at/review_notes → phase1_reviewed_by/at/notes
  3. Add phase2_reviewed_by, phase2_reviewed_at, phase2_review_notes
  4. Add doc_s3_key, doc_submitted_at
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d1e2f3a4b5c6"
down_revision: Union[str, Sequence[str], None] = "c1d2e3f4a5b6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Add new enum values (PostgreSQL requires ALTER TYPE)
    op.execute("ALTER TYPE destruction_status_enum ADD VALUE IF NOT EXISTS 'CANCELLED'")
    op.execute("ALTER TYPE destruction_status_enum ADD VALUE IF NOT EXISTS 'DOC_PENDING'")
    op.execute("ALTER TYPE destruction_status_enum ADD VALUE IF NOT EXISTS 'COMPLETED'")
    op.execute("ALTER TYPE destruction_status_enum ADD VALUE IF NOT EXISTS 'DOC_REJECTED'")

    # 2. Rename existing Phase 1 review columns
    op.execute("ALTER TABLE stock_destruction RENAME COLUMN reviewed_by   TO phase1_reviewed_by")
    op.execute("ALTER TABLE stock_destruction RENAME COLUMN reviewed_at   TO phase1_reviewed_at")
    op.execute("ALTER TABLE stock_destruction RENAME COLUMN review_notes  TO phase1_review_notes")

    # 3. Add Phase 2 review columns
    op.add_column("stock_destruction", sa.Column(
        "phase2_reviewed_by", sa.String(50),
        sa.ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=True,
    ))
    op.add_column("stock_destruction", sa.Column(
        "phase2_reviewed_at", sa.DateTime(timezone=True), nullable=True
    ))
    op.add_column("stock_destruction", sa.Column(
        "phase2_review_notes", sa.Text, nullable=True
    ))

    # 4. Add document fields
    op.add_column("stock_destruction", sa.Column("doc_s3_key", sa.Text, nullable=True))
    op.add_column("stock_destruction", sa.Column(
        "doc_submitted_at", sa.DateTime(timezone=True), nullable=True
    ))


def downgrade() -> None:
    op.drop_column("stock_destruction", "doc_submitted_at")
    op.drop_column("stock_destruction", "doc_s3_key")
    op.drop_column("stock_destruction", "phase2_review_notes")
    op.drop_column("stock_destruction", "phase2_reviewed_at")
    op.drop_column("stock_destruction", "phase2_reviewed_by")
    op.execute("ALTER TABLE stock_destruction RENAME COLUMN phase1_reviewed_by  TO reviewed_by")
    op.execute("ALTER TABLE stock_destruction RENAME COLUMN phase1_reviewed_at  TO reviewed_at")
    op.execute("ALTER TABLE stock_destruction RENAME COLUMN phase1_review_notes TO review_notes")
    # Note: PostgreSQL does not support removing enum values — downgrade cannot undo ADD VALUE
