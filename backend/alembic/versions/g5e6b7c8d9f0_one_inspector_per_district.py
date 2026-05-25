"""one inspector per district

Revision ID: g5e6b7c8d9f0
Revises: f4d5a6b7c8e9
Create Date: 2026-05-25

Phase 2 of the inspector-routing rework. Each district has at most one
inspector — enforced at the DB layer via a partial unique index on
(district_id) WHERE node_type='INSPECTOR'.

Manufacturers and C&F agents can still share a district freely; the
constraint only applies to inspector rows.
"""
from typing import Sequence, Union

from alembic import op


revision: str = "g5e6b7c8d9f0"
down_revision: Union[str, None] = "f4d5a6b7c8e9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        CREATE UNIQUE INDEX uq_node_registry_inspector_district
        ON node_registry (district_id)
        WHERE node_type = 'INSPECTOR'
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_node_registry_inspector_district")
