"""Add shared C&F drug licence metadata to per-drug authorizations."""

from alembic import op
import sqlalchemy as sa


revision = "u9v0w1x2y3z4"
down_revision = "t8u9v0w1x2y3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "firm_drug_authorization",
        sa.Column("license_group_id", sa.String(length=36), nullable=True),
    )
    op.add_column(
        "firm_drug_authorization",
        sa.Column("license_no", sa.String(length=100), nullable=True),
    )
    op.add_column(
        "firm_drug_authorization",
        sa.Column("license_authority", sa.String(length=255), nullable=True),
    )
    op.create_index(
        "ix_firm_drug_authorization_license_group_id",
        "firm_drug_authorization", ["license_group_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_firm_drug_authorization_license_group_id", table_name="firm_drug_authorization")
    op.drop_column("firm_drug_authorization", "license_authority")
    op.drop_column("firm_drug_authorization", "license_no")
    op.drop_column("firm_drug_authorization", "license_group_id")
