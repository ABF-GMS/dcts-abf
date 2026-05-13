"""wave3: stock_destruction table and enum

Revision ID: c1d2e3f4a5b6
Revises: b1c2d3e4f5a6
Create Date: 2026-05-12
"""
from typing import Sequence, Union

from alembic import op

revision: str = "c1d2e3f4a5b6"
down_revision: Union[str, Sequence[str], None] = "b1c2d3e4f5a6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'destruction_status_enum') THEN
                CREATE TYPE destruction_status_enum AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
            END IF;
        END $$;
    """)

    op.execute("""
        CREATE TABLE IF NOT EXISTS stock_destruction (
            destruction_id  VARCHAR(36)                  PRIMARY KEY,
            node_id         VARCHAR(50)                  NOT NULL
                                REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            batch_id        VARCHAR(36)                  NOT NULL
                                REFERENCES batch_registry(batch_id) ON DELETE RESTRICT,
            qty_to_destroy  INTEGER                      NOT NULL,
            reason          TEXT                         NOT NULL,
            status          destruction_status_enum      NOT NULL DEFAULT 'PENDING',
            requested_at    TIMESTAMPTZ                  NOT NULL,
            ip_address      VARCHAR(45)                  NOT NULL,
            reviewed_by     VARCHAR(50)                  REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            reviewed_at     TIMESTAMPTZ,
            review_notes    TEXT,
            CONSTRAINT chk_destruction_qty_positive CHECK (qty_to_destroy > 0)
        )
    """)

    op.execute("CREATE INDEX IF NOT EXISTS ix_stock_destruction_node_id  ON stock_destruction(node_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_stock_destruction_batch_id ON stock_destruction(batch_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_stock_destruction_status   ON stock_destruction(status)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS stock_destruction")
    op.execute("DROP TYPE IF EXISTS destruction_status_enum")
