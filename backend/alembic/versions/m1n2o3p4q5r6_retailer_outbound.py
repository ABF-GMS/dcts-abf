"""retailer outbound — HOSPITAL/DE_ADDICTION_CENTER node types + customer_sale

Adds:
  - DE_ADDICTION_CENTER to node_type_enum (HOSPITAL already present)
  - node_registry.gstin made nullable (GST-exempt healthcare establishments)
  - customer_sale table (terminal retailer → end-consumer sales)

Revision ID: m1n2o3p4q5r6
Revises: l0m1n2o3p4q5
Create Date: 2026-06-16
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "m1n2o3p4q5r6"
down_revision: Union[str, None] = "l0m1n2o3p4q5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ── New node type. HOSPITAL already exists in the enum from the original
    # definition; only DE_ADDICTION_CENTER is new. ADD VALUE is idempotent-safe
    # with IF NOT EXISTS and cannot run inside a transaction block on older PG,
    # so emit it on autocommit.
    with op.get_context().autocommit_block():
        op.execute(
            "ALTER TYPE node_type_enum ADD VALUE IF NOT EXISTS 'DE_ADDICTION_CENTER'"
        )

    # ── GSTIN optional for healthcare establishments ────────────────────────
    op.alter_column(
        "node_registry", "gstin",
        existing_type=sa.String(length=15),
        nullable=True,
    )

    # ── Customer sale (terminal, single-phase) ──────────────────────────────
    op.create_table(
        "customer_sale",
        sa.Column("sale_id", sa.String(length=36), primary_key=True),
        sa.Column("retailer_node_id", sa.String(length=50), nullable=False),
        sa.Column("batch_id", sa.String(length=36), nullable=False),
        sa.Column("drug_code", sa.String(length=20), nullable=False),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("customer_name", sa.String(length=255), nullable=False),
        sa.Column("invoice_no", sa.String(length=100), nullable=False),
        sa.Column("invoice_date", sa.Date(), nullable=False),
        sa.Column("logged_by", sa.String(length=50), nullable=False),
        sa.Column("sold_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ip_address", postgresql.INET(), nullable=False),
        sa.ForeignKeyConstraint(["retailer_node_id"], ["node_registry.node_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["batch_id"], ["batch_registry.batch_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["drug_code"], ["product_master.drug_code"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["logged_by"], ["node_registry.node_id"], ondelete="RESTRICT"),
        sa.CheckConstraint("qty > 0", name="chk_customer_sale_qty_positive"),
        sa.UniqueConstraint(
            "retailer_node_id", "invoice_no", "invoice_date",
            name="uq_customer_sale_invoice",
        ),
    )
    op.create_index("ix_customer_sale_retailer", "customer_sale", ["retailer_node_id"])
    op.create_index("ix_customer_sale_batch", "customer_sale", ["batch_id"])


def downgrade() -> None:
    op.drop_index("ix_customer_sale_batch", table_name="customer_sale")
    op.drop_index("ix_customer_sale_retailer", table_name="customer_sale")
    op.drop_table("customer_sale")

    op.alter_column(
        "node_registry", "gstin",
        existing_type=sa.String(length=15),
        nullable=False,
    )
    # NOTE: PostgreSQL cannot drop a value from an enum type, so
    # DE_ADDICTION_CENTER is intentionally left in node_type_enum on downgrade.
