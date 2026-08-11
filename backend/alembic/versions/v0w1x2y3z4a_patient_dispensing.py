"""Expand terminal customer sales into prescription-backed patient dispensing.

Existing retailer records remain valid: retailer_node_id continues to identify
the dispensing firm for historical rows, and is also populated for new
hospital/de-addiction-centre records.
"""

from alembic import op
import sqlalchemy as sa


revision = "v0w1x2y3z4a"
down_revision = "u9v0w1x2y3z4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("customer_sale", sa.Column("patient_mobile_encrypted", sa.Text(), nullable=True))
    op.add_column("customer_sale", sa.Column("patient_aadhaar_encrypted", sa.Text(), nullable=True))
    op.add_column(
        "customer_sale",
        sa.Column("prescriber_name", sa.String(length=255), nullable=False, server_default=""),
    )
    op.add_column(
        "customer_sale",
        sa.Column("prescriber_registration_no", sa.String(length=100), nullable=False, server_default=""),
    )
    op.add_column("customer_sale", sa.Column("prescription_doc_s3_key", sa.String(length=500), nullable=True))
    op.create_index("ix_customer_sale_invoice_date", "customer_sale", ["invoice_date"])


def downgrade() -> None:
    op.drop_index("ix_customer_sale_invoice_date", table_name="customer_sale")
    op.drop_column("customer_sale", "prescription_doc_s3_key")
    op.drop_column("customer_sale", "prescriber_registration_no")
    op.drop_column("customer_sale", "prescriber_name")
    op.drop_column("customer_sale", "patient_aadhaar_encrypted")
    op.drop_column("customer_sale", "patient_mobile_encrypted")
