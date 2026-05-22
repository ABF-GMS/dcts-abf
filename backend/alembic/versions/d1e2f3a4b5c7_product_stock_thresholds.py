"""product_master — low/high stock thresholds

State-wide per-molecule thresholds set by admin. Drive the LOW / HIGH
alerts on the admin dashboard. Nullable: a NULL threshold means "no
alert configured for this drug".

Revision ID: d1e2f3a4b5c7
Revises: c9d0e1f2a3b4
Create Date: 2026-05-20
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d1e2f3a4b5c7"
down_revision: Union[str, Sequence[str], None] = "c9d0e1f2a3b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "product_master",
        sa.Column("low_stock_threshold", sa.Integer(), nullable=True),
    )
    op.add_column(
        "product_master",
        sa.Column("high_stock_threshold", sa.Integer(), nullable=True),
    )
    op.create_check_constraint(
        "chk_product_thresholds_non_negative",
        "product_master",
        "(low_stock_threshold IS NULL OR low_stock_threshold >= 0) "
        "AND (high_stock_threshold IS NULL OR high_stock_threshold >= 0)",
    )
    op.create_check_constraint(
        "chk_product_thresholds_ordered",
        "product_master",
        "low_stock_threshold IS NULL "
        "OR high_stock_threshold IS NULL "
        "OR low_stock_threshold < high_stock_threshold",
    )


def downgrade() -> None:
    op.drop_constraint("chk_product_thresholds_ordered", "product_master", type_="check")
    op.drop_constraint("chk_product_thresholds_non_negative", "product_master", type_="check")
    op.drop_column("product_master", "high_stock_threshold")
    op.drop_column("product_master", "low_stock_threshold")
