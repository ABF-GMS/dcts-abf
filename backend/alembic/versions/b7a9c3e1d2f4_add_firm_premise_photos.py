"""add firm premise photos

Revision ID: b7a9c3e1d2f4
Revises: e9a3b2d41c87
Create Date: 2026-05-06
"""
from typing import Sequence, Union

from alembic import op

revision: str = "b7a9c3e1d2f4"
down_revision: Union[str, Sequence[str], None] = "e9a3b2d41c87"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE firm_premise_photos (
            photo_id   VARCHAR(36) PRIMARY KEY,
            node_id    VARCHAR(50) NOT NULL
                REFERENCES node_registry(node_id) ON DELETE CASCADE,
            s3_key     TEXT        NOT NULL,
            caption    VARCHAR(150),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX ix_firm_premise_photos_node_id ON firm_premise_photos(node_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS firm_premise_photos")
