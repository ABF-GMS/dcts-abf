"""license renewal requests — table + enum

Revision ID: a7b8c9d0e1f2
Revises: e5a1b2c3d4f6
Create Date: 2026-05-18
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "a7b8c9d0e1f2"
down_revision: Union[str, Sequence[str], None] = "e5a1b2c3d4f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# create_type=False so op.create_table won't try to re-create the type via the
# before_create event. We create it explicitly in upgrade() with checkfirst=True.
_STATUS_ENUM = postgresql.ENUM(
    "PENDING", "APPROVED", "REJECTED", "CANCELLED",
    name="license_renewal_status_enum",
    create_type=False,
)


def upgrade() -> None:
    _STATUS_ENUM.create(op.get_bind(), checkfirst=True)

    op.create_table(
        "license_renewal_request",
        sa.Column("renewal_id", sa.String(36), primary_key=True),
        sa.Column(
            "node_id", sa.String(50),
            sa.ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
            nullable=False, index=True,
        ),

        sa.Column("new_license_no",        sa.String(100), nullable=False),
        sa.Column("new_license_authority", sa.String(255), nullable=False),
        sa.Column("new_license_validity",  sa.Date,        nullable=False),
        sa.Column("new_doc_s3_key",        sa.Text,        nullable=False),

        sa.Column("old_license_no",        sa.String(100), nullable=False),
        sa.Column("old_license_authority", sa.String(255), nullable=False),
        sa.Column("old_license_validity",  sa.Date,        nullable=False),
        sa.Column("old_doc_s3_key",        sa.Text,        nullable=True),

        sa.Column("status", _STATUS_ENUM, nullable=False, server_default="PENDING"),

        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("submitted_ip", sa.String(45), nullable=False),

        sa.Column(
            "reviewed_by", sa.String(50),
            sa.ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
            nullable=True,
        ),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_notes", sa.Text, nullable=True),
    )

    # Only one PENDING renewal per firm at a time.
    op.create_index(
        "ix_one_pending_renewal_per_firm",
        "license_renewal_request",
        ["node_id"],
        unique=True,
        postgresql_where=sa.text("status = 'PENDING'"),
    )


def downgrade() -> None:
    op.drop_index("ix_one_pending_renewal_per_firm", table_name="license_renewal_request")
    op.drop_table("license_renewal_request")
    _STATUS_ENUM.drop(op.get_bind(), checkfirst=True)
