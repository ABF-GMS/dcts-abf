"""sku custom dosage and strength strings

Revision ID: p4q5r6s7t8u9
Revises: o3p4q5r6s7t8
Create Date: 2026-07-14
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "p4q5r6s7t8u9"
down_revision: Union[str, None] = "o3p4q5r6s7t8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    dosage_form_enum = postgresql.ENUM(name="dosage_form_enum", create_type=False)
    strength_unit_enum = postgresql.ENUM(name="strength_unit_enum", create_type=False)
    op.alter_column(
        "manufacturer_sku",
        "dosage_form",
        existing_type=dosage_form_enum,
        existing_nullable=False,
        type_=sa.String(length=50),
        postgresql_using="dosage_form::text",
    )
    op.alter_column(
        "manufacturer_sku",
        "strength_unit",
        existing_type=strength_unit_enum,
        existing_nullable=False,
        type_=sa.String(length=30),
        postgresql_using="strength_unit::text",
    )


def downgrade() -> None:
    dosage_form_enum = postgresql.ENUM(name="dosage_form_enum", create_type=False)
    strength_unit_enum = postgresql.ENUM(name="strength_unit_enum", create_type=False)
    op.alter_column(
        "manufacturer_sku",
        "strength_unit",
        existing_type=sa.String(length=30),
        existing_nullable=False,
        type_=strength_unit_enum,
        postgresql_using="strength_unit::strength_unit_enum",
    )
    op.alter_column(
        "manufacturer_sku",
        "dosage_form",
        existing_type=sa.String(length=50),
        existing_nullable=False,
        type_=dosage_form_enum,
        postgresql_using="dosage_form::dosage_form_enum",
    )
