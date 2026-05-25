"""node_registry — switch district from free-text to FK on geography_district

Revision ID: f4d5a6b7c8e9
Revises: e2f3a4b5c6d8
Create Date: 2026-05-25

Phase 1 of the inspector-routing rework. Districts become the routing unit
(one inspector per district), so the firm's district must reference the
geography master.

Denormalised approach: the `district` string column stays (legacy queries
and display code keep working untouched) and a new `district_id` FK column
is added alongside. Writes are expected to set both together.

Backfill strategy:
  1. For firms whose district name matches an existing geography_district row
     by (state, name), set district_id from that match.
  2. For unmatched rows (typo'd dev data or outside-state firms), pick the
     first Punjab district as a placeholder. The user opted into wipe-and-
     reseed, so this is acceptable for dev.
  3. After backfill, district_id is made NOT NULL.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f4d5a6b7c8e9"
down_revision: Union[str, Sequence[str], None] = "e2f3a4b5c6d8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Add nullable FK column.
    op.add_column(
        "node_registry",
        sa.Column("district_id", sa.String(36), nullable=True),
    )
    op.create_foreign_key(
        "fk_node_registry_district",
        "node_registry",
        "geography_district",
        ["district_id"],
        ["district_id"],
        ondelete="RESTRICT",
    )

    # 2. Backfill via name match (state-scoped).
    op.execute(
        """
        UPDATE node_registry AS nr
        SET district_id = gd.district_id
        FROM geography_district AS gd
        WHERE gd.state = nr.state
          AND LOWER(gd.name) = LOWER(nr.district)
          AND nr.district_id IS NULL
        """
    )

    # 3. Fallback for anything still unmatched — pick a deterministic Punjab
    #    district. Dev data only; user has opted into wipe-and-reseed.
    op.execute(
        """
        UPDATE node_registry
        SET district_id = (
            SELECT district_id FROM geography_district
            WHERE state = 'Punjab'
            ORDER BY name ASC
            LIMIT 1
        )
        WHERE district_id IS NULL
        """
    )

    # 4. Lock down district_id to NOT NULL. The legacy `district` string
    #    column stays in place (denormalised display field).
    op.alter_column("node_registry", "district_id", nullable=False)


def downgrade() -> None:
    op.drop_constraint("fk_node_registry_district", "node_registry", type_="foreignkey")
    op.drop_column("node_registry", "district_id")
