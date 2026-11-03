"""Prescription identity, validity and re-use tracking.

Point 3 of Phase I: stop a prescription being dispensed twice, after it has
expired, or again too soon. Identity is global across firms so the same paper
presented at two pharmacies is caught.

Nothing legible about the patient is stored. What the page says is reduced to
digests in `prescription_match_key`, one per three-field combination of
patient, date, drugs and doctor — three of four agreeing is a match, and
storing every combination makes that an indexed equality lookup instead of a
scan. The image is read and then deleted, so there is no `doc_s3_key` here.

`prescription_use` records a dispense per drug rather than per prescription:
a second dispense of a different molecule is ordinary practice, and only a
repeat of the same drug inside the re-use window is a duplicate.

`prescription_validity_rule` is seeded at 30 days validity and a 15-day re-use
gap for every schedule, which is the regulator's instruction; whether those
differ by schedule was left open, so they are configurable rather than fixed.

Revision ID: a5b6c7d8e9f0
Revises: z4a5b6c7d8e9
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a5b6c7d8e9f0"
down_revision: Union[str, Sequence[str], None] = "z4a5b6c7d8e9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Created explicitly below, so the column definitions must not emit CREATE TYPE
# a second time inside create_table.
DATE_SOURCE_NAME = "prescription_date_source_enum"
ANALYSIS_STATUS_NAME = "prescription_analysis_status_enum"
DATE_SOURCE = postgresql.ENUM(
    "OCR", "OCR_OVERRIDDEN", "MANUAL", name=DATE_SOURCE_NAME, create_type=False,
)
ANALYSIS_STATUS = postgresql.ENUM(
    "OK", "FAILED", "TIMED_OUT", "SKIPPED", name=ANALYSIS_STATUS_NAME, create_type=False,
)


def upgrade() -> None:
    bind = op.get_bind()
    postgresql.ENUM("OCR", "OCR_OVERRIDDEN", "MANUAL",
                    name=DATE_SOURCE_NAME).create(bind, checkfirst=True)
    postgresql.ENUM("OK", "FAILED", "TIMED_OUT", "SKIPPED",
                    name=ANALYSIS_STATUS_NAME).create(bind, checkfirst=True)

    op.create_table(
        "prescription",
        sa.Column("prescription_id", sa.String(length=36), primary_key=True),

        # The exact file: identifies a re-upload, and keys the stored reading
        # so the same document is never sent to the model twice.
        sa.Column("sha256", sa.String(length=64), nullable=False),

        # How the reading went. None of this identifies anyone.
        sa.Column("analysis_status", ANALYSIS_STATUS, nullable=False,
                  server_default="SKIPPED"),
        sa.Column("is_prescription", sa.Boolean(), nullable=True),
        sa.Column("legibility", sa.String(length=10), nullable=True),
        sa.Column("confidence", sa.Numeric(3, 2), nullable=True),
        sa.Column("model", sa.String(length=100), nullable=True),
        sa.Column("analysed_at", sa.DateTime(timezone=True), nullable=True),

        # Kept in the clear: expiry is date arithmetic, and a date on its own
        # identifies nobody.
        sa.Column("prescription_date", sa.Date(), nullable=True),
        sa.Column("date_source", DATE_SOURCE, nullable=True),

        # The page says it was already filled elsewhere.
        sa.Column("dispensed_stamp_detected", sa.Boolean(), nullable=False,
                  server_default=sa.false()),
        sa.Column("stamp_digest", sa.String(length=64), nullable=True),
        sa.Column("dispensed_stamp_date", sa.Date(), nullable=True),

        sa.Column("use_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("first_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),

        sa.Column("first_seen_by_node_id", sa.String(length=50), nullable=False),

        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),

        sa.ForeignKeyConstraint(["first_seen_by_node_id"], ["node_registry.node_id"],
                                ondelete="RESTRICT"),
        sa.UniqueConstraint("sha256", name="uq_prescription_sha256"),
        sa.CheckConstraint("use_count >= 0", name="chk_prescription_use_count"),
        sa.CheckConstraint("use_count = 0 OR first_used_at IS NOT NULL",
                           name="chk_prescription_first_use"),
    )
    op.create_index("ix_prescription_sha256", "prescription", ["sha256"])
    op.create_index("ix_prescription_stamp_digest", "prescription", ["stamp_digest"])

    op.create_table(
        "prescription_match_key",
        sa.Column("match_key_id", sa.String(length=36), primary_key=True),
        sa.Column("prescription_id", sa.String(length=36), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["prescription_id"], ["prescription.prescription_id"],
                                ondelete="CASCADE"),
        sa.UniqueConstraint("prescription_id", "kind", name="uq_match_key_kind"),
    )
    op.create_index("ix_match_key_digest", "prescription_match_key", ["digest"])

    op.create_table(
        "prescription_use",
        sa.Column("use_id", sa.String(length=36), primary_key=True),
        sa.Column("prescription_id", sa.String(length=36), nullable=False),
        sa.Column("drug_code", sa.String(length=20), nullable=False),
        sa.Column("dispensed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("dispensing_node_id", sa.String(length=50), nullable=False),
        sa.Column("sale_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["prescription_id"], ["prescription.prescription_id"],
                                ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["drug_code"], ["product_master.drug_code"]),
        sa.ForeignKeyConstraint(["dispensing_node_id"], ["node_registry.node_id"],
                                ondelete="RESTRICT"),
    )
    op.create_index("ix_prescription_use_lookup", "prescription_use",
                    ["prescription_id", "drug_code"])

    op.create_table(
        "prescription_validity_rule",
        sa.Column("schedule_class", sa.String(length=5), primary_key=True),
        sa.Column("valid_days", sa.Integer(), nullable=False, server_default="30"),
        sa.Column("reuse_gap_days", sa.Integer(), nullable=False, server_default="15"),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("valid_days > 0", name="chk_prescription_valid_days"),
        sa.CheckConstraint("reuse_gap_days >= 0", name="chk_prescription_reuse_gap"),
    )
    op.execute(
        "INSERT INTO prescription_validity_rule (schedule_class, valid_days, reuse_gap_days) "
        "VALUES ('H', 30, 15), ('H1', 30, 15), ('X', 30, 15)"
    )

    op.add_column(
        "customer_sale",
        sa.Column("prescription_id", sa.String(length=36), nullable=True),
    )
    op.create_foreign_key(
        "fk_customer_sale_prescription", "customer_sale", "prescription",
        ["prescription_id"], ["prescription_id"], ondelete="RESTRICT",
    )
    op.create_index("ix_customer_sale_prescription_id", "customer_sale",
                    ["prescription_id"])


def downgrade() -> None:
    op.drop_index("ix_customer_sale_prescription_id", table_name="customer_sale")
    op.drop_constraint("fk_customer_sale_prescription", "customer_sale", type_="foreignkey")
    op.drop_column("customer_sale", "prescription_id")

    op.drop_table("prescription_validity_rule")
    op.drop_index("ix_prescription_use_lookup", table_name="prescription_use")
    op.drop_table("prescription_use")
    op.drop_index("ix_match_key_digest", table_name="prescription_match_key")
    op.drop_table("prescription_match_key")
    op.drop_index("ix_prescription_stamp_digest", table_name="prescription")
    op.drop_index("ix_prescription_sha256", table_name="prescription")
    op.drop_table("prescription")

    bind = op.get_bind()
    postgresql.ENUM(name=ANALYSIS_STATUS_NAME).drop(bind, checkfirst=True)
    postgresql.ENUM(name=DATE_SOURCE_NAME).drop(bind, checkfirst=True)
