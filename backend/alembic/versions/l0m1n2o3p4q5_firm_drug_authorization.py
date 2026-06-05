"""firm_drug_authorization — per-drug authorization for wholesalers/retailers

Revision ID: l0m1n2o3p4q5
Revises: k9j0k1l2m3n4
Create Date: 2026-06-05
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "l0m1n2o3p4q5"
down_revision: Union[str, None] = "k9j0k1l2m3n4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Reuse the existing mfr_formulation_status_enum type — do NOT recreate it.
    status_enum = postgresql.ENUM(
        "PENDING", "ACTIVE", "EXPIRED", "SUSPENDED", "REJECTED",
        name="mfr_formulation_status_enum",
        create_type=False,
    )
    op.create_table(
        "firm_drug_authorization",
        sa.Column("authorization_id", sa.String(length=36), primary_key=True),
        sa.Column("node_id", sa.String(length=50), nullable=False),
        sa.Column("drug_code", sa.String(length=20), nullable=False),
        sa.Column("doc_s3_key", sa.Text(), nullable=False),
        sa.Column("doc_expires_at", sa.Date(), nullable=False),
        sa.Column("status", status_enum, nullable=False, server_default="PENDING"),
        sa.Column("reviewed_by", sa.String(length=50), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["node_id"], ["node_registry.node_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["drug_code"], ["product_master.drug_code"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["reviewed_by"], ["node_registry.node_id"], ondelete="SET NULL"),
        sa.UniqueConstraint("node_id", "drug_code", name="uq_firm_drug_authorization_combo"),
    )
    op.create_index("ix_firm_drug_authorization_node", "firm_drug_authorization", ["node_id"])
    op.create_index("ix_firm_drug_authorization_drug", "firm_drug_authorization", ["drug_code"])


def downgrade() -> None:
    op.drop_index("ix_firm_drug_authorization_drug", table_name="firm_drug_authorization")
    op.drop_index("ix_firm_drug_authorization_node", table_name="firm_drug_authorization")
    op.drop_table("firm_drug_authorization")
    # The shared mfr_formulation_status_enum type is left intact.
