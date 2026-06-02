"""cf_wholesaler_link — two-sided C&F ↔ Wholesaler partnerships

Revision ID: k9j0k1l2m3n4
Revises: j8h9i0j1k2l3
Create Date: 2026-06-02
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "k9j0k1l2m3n4"
down_revision: Union[str, None] = "j8h9i0j1k2l3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "cf_wholesaler_link",
        sa.Column("link_id", sa.String(length=50), primary_key=True),
        sa.Column("cf_node_id", sa.String(length=50), nullable=False),
        sa.Column("wholesaler_node_id", sa.String(length=50), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "PENDING", "APPROVED", "REJECTED",
                name="cf_wholesaler_link_status_enum",
            ),
            nullable=False,
            server_default="PENDING",
        ),
        sa.Column("requested_by_node_id", sa.String(length=50), nullable=True),
        sa.Column(
            "requested_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("response_note", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.ForeignKeyConstraint(["cf_node_id"], ["node_registry.node_id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["wholesaler_node_id"], ["node_registry.node_id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["requested_by_node_id"], ["node_registry.node_id"], ondelete="SET NULL"),
        sa.UniqueConstraint("cf_node_id", "wholesaler_node_id", name="uq_cf_wholesaler_pair"),
    )
    op.create_index("ix_cf_wholesaler_link_cf", "cf_wholesaler_link", ["cf_node_id"])
    op.create_index(
        "ix_cf_wholesaler_link_wholesaler", "cf_wholesaler_link", ["wholesaler_node_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_cf_wholesaler_link_wholesaler", table_name="cf_wholesaler_link")
    op.drop_index("ix_cf_wholesaler_link_cf", table_name="cf_wholesaler_link")
    op.drop_table("cf_wholesaler_link")
    op.execute("DROP TYPE IF EXISTS cf_wholesaler_link_status_enum")
