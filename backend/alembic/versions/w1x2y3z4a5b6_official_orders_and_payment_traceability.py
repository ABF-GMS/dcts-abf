"""Official orders and payment traceability.

Revision ID: w1x2y3z4a5b6
Revises: v0w1x2y3z4a
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "w1x2y3z4a5b6"
down_revision: Union[str, Sequence[str], None] = "v0w1x2y3z4a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "official_order",
        sa.Column("order_id", sa.String(length=36), primary_key=True),
        sa.Column("node_id", sa.String(length=50), nullable=False),
        sa.Column("order_no", sa.String(length=100), nullable=False),
        sa.Column("issuing_authority", sa.String(length=255), nullable=False),
        sa.Column("expires_at", sa.Date(), nullable=False),
        sa.Column("doc_s3_key", sa.Text(), nullable=False),
        sa.Column(
            "status",
            postgresql.ENUM(name="mfr_formulation_status_enum", create_type=False),
            nullable=False,
            server_default="PENDING",
        ),
        sa.Column("reviewed_by", sa.String(length=50), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["node_id"], ["node_registry.node_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["reviewed_by"], ["node_registry.node_id"], ondelete="SET NULL"),
    )
    op.create_index("ix_official_order_node_id", "official_order", ["node_id"])
    op.create_table(
        "official_order_drug",
        sa.Column("order_drug_id", sa.String(length=36), primary_key=True),
        sa.Column("order_id", sa.String(length=36), nullable=False),
        sa.Column("drug_code", sa.String(length=20), nullable=False),
        sa.ForeignKeyConstraint(["order_id"], ["official_order.order_id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["drug_code"], ["product_master.drug_code"], ondelete="RESTRICT"),
        sa.UniqueConstraint("order_id", "drug_code", name="uq_official_order_drug"),
    )
    op.create_index("ix_official_order_drug_order_id", "official_order_drug", ["order_id"])
    op.create_index("ix_official_order_drug_drug_code", "official_order_drug", ["drug_code"])
    op.add_column("transaction_log", sa.Column("payment_mode", sa.String(length=30), nullable=True))
    op.add_column("transaction_log", sa.Column("payment_reference", sa.String(length=150), nullable=True))
    op.add_column("transaction_log", sa.Column("payment_proof_s3_key", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("transaction_log", "payment_proof_s3_key")
    op.drop_column("transaction_log", "payment_reference")
    op.drop_column("transaction_log", "payment_mode")
    op.drop_table("official_order_drug")
    op.drop_table("official_order")
