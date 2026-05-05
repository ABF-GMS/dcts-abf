"""add ufid and license fields

Revision ID: c4d1e7f82b3a
Revises: af2e52155794
Create Date: 2026-05-05

Changes:
  node_registry:
    - ufid          VARCHAR(20) UNIQUE NULLABLE   set at approval, not registration
    - license_authority VARCHAR(100) NOT NULL      body that issued the drug license
    - license_validity  DATE        NOT NULL       expiry date of the drug license
    - password field removed from scope (app-layer only, never stored)
"""
from alembic import op

revision = "c4d1e7f82b3a"
down_revision = "af2e52155794"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN ufid VARCHAR(20) NULL"
    )
    op.execute(
        "ALTER TABLE node_registry ADD CONSTRAINT uq_node_registry_ufid UNIQUE (ufid)"
    )
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN license_authority VARCHAR(100) NOT NULL DEFAULT ''"
    )
    op.execute(
        "ALTER TABLE node_registry ALTER COLUMN license_authority DROP DEFAULT"
    )
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN license_validity DATE NOT NULL DEFAULT '1970-01-01'"
    )
    op.execute(
        "ALTER TABLE node_registry ALTER COLUMN license_validity DROP DEFAULT"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE node_registry DROP CONSTRAINT IF EXISTS uq_node_registry_ufid")
    op.execute("ALTER TABLE node_registry DROP COLUMN IF EXISTS ufid")
    op.execute("ALTER TABLE node_registry DROP COLUMN IF EXISTS license_authority")
    op.execute("ALTER TABLE node_registry DROP COLUMN IF EXISTS license_validity")
