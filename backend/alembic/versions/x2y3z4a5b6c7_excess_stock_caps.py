"""Admin-managed excess-stock caps.

Revision ID: x2y3z4a5b6c7
Revises: w1x2y3z4a5b6
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "x2y3z4a5b6c7"
down_revision: Union[str, Sequence[str], None] = "w1x2y3z4a5b6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "excess_stock_cap",
        sa.Column(
            "node_type",
            postgresql.ENUM(name="node_type_enum", create_type=False),
            primary_key=True,
        ),
        sa.Column("cap", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint("cap > 0", name="chk_excess_stock_cap_positive"),
    )
    op.bulk_insert(
        sa.table(
            "excess_stock_cap",
            sa.column("node_type", postgresql.ENUM(name="node_type_enum", create_type=False)),
            sa.column("cap", sa.Integer()),
        ),
        [
            {"node_type": "RETAILER", "cap": 500},
            {"node_type": "WHOLESALER", "cap": 5000},
            {"node_type": "CF_AGENT", "cap": 50000},
        ],
    )


def downgrade() -> None:
    op.drop_table("excess_stock_cap")
