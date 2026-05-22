"""firm-registered notification kind + CIN document upload

Adds:
  * `FIRM_REGISTERED` value on `notification_kind_enum` — used to ping
    admins when a new firm self-registers.
  * `node_registry.cin_doc_s3_key` (nullable VARCHAR) — S3 key of the
    Certificate of Incorporation document uploaded at registration.
    Required for company-type firms (MFR/CFA) once the front-end is updated;
    nullable here to keep existing rows valid.

Revision ID: e2f3a4b5c6d8
Revises: d1e2f3a4b5c7
Create Date: 2026-05-21
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e2f3a4b5c6d8"
down_revision: Union[str, Sequence[str], None] = "d1e2f3a4b5c7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ── New notification kind ────────────────────────────────────────────
    # Postgres ALTER TYPE ... ADD VALUE must run outside a transaction block
    # in older versions, but Alembic's default per-migration transaction is
    # fine on PG 16. Use IF NOT EXISTS for re-run safety.
    op.execute("ALTER TYPE notification_kind_enum ADD VALUE IF NOT EXISTS 'FIRM_REGISTERED'")

    # ── CIN document column ──────────────────────────────────────────────
    op.add_column(
        "node_registry",
        sa.Column("cin_doc_s3_key", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("node_registry", "cin_doc_s3_key")
    # Postgres does not support removing a single enum value cleanly without
    # recreating the type. Leave FIRM_REGISTERED in place on downgrade.
