"""notifications — table + enum

Revision ID: c9d0e1f2a3b4
Revises: b8c9d0e1f2a3
Create Date: 2026-05-19
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "c9d0e1f2a3b4"
down_revision: Union[str, Sequence[str], None] = "b8c9d0e1f2a3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


_KIND_ENUM = postgresql.ENUM(
    "TXN_RECEIVED",
    "TXN_CONFIRMED",
    "TXN_REJECTED",
    "TXN_CANCELLED",
    "DESTRUCTION_APPROVED",
    "DESTRUCTION_REJECTED",
    "DESTRUCTION_COMPLETED",
    "DESTRUCTION_DOC_REJECTED",
    "RENEWAL_APPROVED",
    "RENEWAL_REJECTED",
    "FIRM_APPROVED",
    "FIRM_REJECTED",
    name="notification_kind_enum",
    create_type=False,
)


def upgrade() -> None:
    _KIND_ENUM.create(op.get_bind(), checkfirst=True)

    op.create_table(
        "notification",
        sa.Column("notification_id", sa.String(36), primary_key=True),
        sa.Column(
            "node_id", sa.String(50),
            sa.ForeignKey("node_registry.node_id", ondelete="CASCADE"),
            nullable=False, index=True,
        ),
        sa.Column("kind", _KIND_ENUM, nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("link", sa.String(255), nullable=True),
        sa.Column("is_read", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_index(
        "ix_notification_node_unread",
        "notification",
        ["node_id", "is_read", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_notification_node_unread", table_name="notification")
    op.drop_table("notification")
    _KIND_ENUM.drop(op.get_bind(), checkfirst=True)
