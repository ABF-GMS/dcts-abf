"""inspector_district join table — one inspector can hold many districts

Revision ID: j8h9i0j1k2l3
Revises: i7g8h9j0k1l2
Create Date: 2026-06-02

Phase 3 of the inspector-routing rework.

Previous state (g5e6b7c8d9f0): one inspector per district AND one
district per inspector — enforced by a partial unique index on
`node_registry(district_id) WHERE node_type='INSPECTOR'`.

New state: each district may still be held by at most one inspector
(exclusivity preserved), but one inspector can own multiple districts.
The mapping moves to a dedicated join table where `district_id` is the
primary key — that's what enforces exclusivity now.

The legacy `node_registry.district_id` column is kept on inspector rows
as the inspector's "primary / home district" for backwards-compatible
display and for the address line. Service code that gates by district
moves to read from this join table.

Backfill: every existing inspector row is copied into the new table.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "j8h9i0j1k2l3"
down_revision: Union[str, None] = "i7g8h9j0k1l2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "inspector_district",
        sa.Column("district_id", sa.String(length=36), nullable=False),
        sa.Column("inspector_node_id", sa.String(length=50), nullable=False),
        sa.Column("assigned_by_node_id", sa.String(length=50), nullable=True),
        sa.Column(
            "assigned_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.PrimaryKeyConstraint("district_id"),
        sa.ForeignKeyConstraint(
            ["district_id"],
            ["geography_district.district_id"],
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["inspector_node_id"],
            ["node_registry.node_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["assigned_by_node_id"],
            ["node_registry.node_id"],
            ondelete="SET NULL",
        ),
    )
    op.create_index(
        "ix_inspector_district_inspector",
        "inspector_district",
        ["inspector_node_id"],
    )

    # Backfill from existing inspector rows.
    op.execute(
        """
        INSERT INTO inspector_district (district_id, inspector_node_id, assigned_at)
        SELECT district_id, node_id, COALESCE(approved_at, created_at, now())
        FROM node_registry
        WHERE node_type = 'INSPECTOR'
        ON CONFLICT (district_id) DO NOTHING
        """
    )

    # The new PK on district_id supersedes the partial unique index.
    op.execute("DROP INDEX IF EXISTS uq_node_registry_inspector_district")


def downgrade() -> None:
    op.execute(
        """
        CREATE UNIQUE INDEX uq_node_registry_inspector_district
        ON node_registry (district_id)
        WHERE node_type = 'INSPECTOR'
        """
    )
    op.drop_index("ix_inspector_district_inspector", table_name="inspector_district")
    op.drop_table("inspector_district")
