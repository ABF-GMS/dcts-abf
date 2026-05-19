"""geography_district — table + seed Punjab districts

Revision ID: b8c9d0e1f2a3
Revises: a7b8c9d0e1f2
Create Date: 2026-05-19
"""
import uuid
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b8c9d0e1f2a3"
down_revision: Union[str, Sequence[str], None] = "a7b8c9d0e1f2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# Punjab districts as of 2023 (23 total). Source: official Punjab Revenue dept.
PUNJAB_DISTRICTS: list[str] = [
    "Amritsar",
    "Barnala",
    "Bathinda",
    "Faridkot",
    "Fatehgarh Sahib",
    "Fazilka",
    "Ferozepur",
    "Gurdaspur",
    "Hoshiarpur",
    "Jalandhar",
    "Kapurthala",
    "Ludhiana",
    "Malerkotla",
    "Mansa",
    "Moga",
    "Pathankot",
    "Patiala",
    "Rupnagar",
    "Sahibzada Ajit Singh Nagar",
    "Sangrur",
    "Shaheed Bhagat Singh Nagar",
    "Sri Muktsar Sahib",
    "Tarn Taran",
]


def upgrade() -> None:
    op.create_table(
        "geography_district",
        sa.Column("district_id", sa.String(36), primary_key=True),
        sa.Column("state", sa.String(100), nullable=False, server_default="Punjab"),
        sa.Column("name", sa.String(150), nullable=False),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True),
            nullable=False, server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("state", "name", name="uq_geography_state_district"),
    )

    # Seed Punjab districts
    rows = [
        {"district_id": str(uuid.uuid4()), "state": "Punjab", "name": d, "is_active": True}
        for d in PUNJAB_DISTRICTS
    ]
    if rows:
        op.bulk_insert(
            sa.table(
                "geography_district",
                sa.column("district_id", sa.String),
                sa.column("state", sa.String),
                sa.column("name", sa.String),
                sa.column("is_active", sa.Boolean),
            ),
            rows,
        )


def downgrade() -> None:
    op.drop_table("geography_district")
