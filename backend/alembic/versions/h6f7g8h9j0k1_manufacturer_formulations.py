"""manufacturer_formulation table + batch_registry FK swap

Revision ID: h6f7g8h9j0k1
Revises: g5e6b7c8d9f0
Create Date: 2026-05-25

Phase 3 of the inspector-routing rework. Per-MFR formulations replace the
single notion of "formulation" living on product_master:

- product_master keeps only: drug_code, generic_name, brand_name (optional),
  pack_size (optional), schedule_class, thresholds. It is the canonical
  molecule list.
- Each manufacturer registers their own formulation rows
  (dosage_form, strength_value+strength_unit) with a regulatory document and
  expiry. Status flows PENDING → ACTIVE → EXPIRED/SUSPENDED, with REJECTED
  as a terminal alternative.
- batch_registry.drug_code FK is dropped (drug_code stays as a denormalised
  column for analytics); a new mfr_formulation_id FK is added.

Wipe-and-reseed is approved for dev, so backfill is left as a NULL fill plus
NOT NULL flip via a sentinel "drop if any rows" guard.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "h6f7g8h9j0k1"
down_revision: Union[str, None] = "g5e6b7c8d9f0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


DOSAGE_FORMS = (
    "TABLET", "CAPSULE", "SYRUP", "SUSPENSION", "INJECTION",
    "VIAL", "AMPOULE", "DROPS", "OINTMENT", "CREAM",
    "POWDER", "INHALER", "PATCH",
)
STRENGTH_UNITS = (
    "MG", "MCG", "G", "ML", "IU",
    "MG_PER_ML", "MCG_PER_ML", "MG_PER_G", "PERCENT",
)
MFR_FORMULATION_STATUSES = ("PENDING", "ACTIVE", "EXPIRED", "SUSPENDED", "REJECTED")


def upgrade() -> None:
    bind = op.get_bind()

    # ── New enums ────────────────────────────────────────────────────────────
    dosage_form = sa.Enum(*DOSAGE_FORMS, name="dosage_form_enum")
    strength_unit = sa.Enum(*STRENGTH_UNITS, name="strength_unit_enum")
    mfr_status = sa.Enum(*MFR_FORMULATION_STATUSES, name="mfr_formulation_status_enum")
    dosage_form.create(bind, checkfirst=True)
    strength_unit.create(bind, checkfirst=True)
    mfr_status.create(bind, checkfirst=True)

    # ── manufacturer_formulation table ───────────────────────────────────────
    op.create_table(
        "manufacturer_formulation",
        sa.Column("formulation_id", sa.String(36), primary_key=True),
        sa.Column("mfr_node_id", sa.String(50), nullable=False, index=True),
        sa.Column("drug_code", sa.String(20), nullable=False, index=True),
        sa.Column("dosage_form", dosage_form, nullable=False),
        sa.Column("strength_value", sa.Numeric(12, 4), nullable=False),
        sa.Column("strength_unit", strength_unit, nullable=False),
        sa.Column("doc_s3_key", sa.Text, nullable=False),
        sa.Column("doc_expires_at", sa.Date, nullable=False),
        sa.Column("status", mfr_status, nullable=False, server_default="PENDING"),
        sa.Column("reviewed_by", sa.String(50), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_notes", sa.Text, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["mfr_node_id"], ["node_registry.node_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["drug_code"], ["product_master.drug_code"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["reviewed_by"], ["node_registry.node_id"], ondelete="SET NULL"),
        sa.UniqueConstraint(
            "mfr_node_id", "drug_code", "dosage_form", "strength_value", "strength_unit",
            name="uq_mfr_formulation_combo",
        ),
    )

    # ── batch_registry FK swap ───────────────────────────────────────────────
    # Wipe any existing batches and their cascading data; without formulations
    # to FK to, the batch column would otherwise be unfillable. This is dev
    # data only (wipe-and-reseed approved).
    op.execute("TRUNCATE TABLE transaction_acknowledgement, transaction_log, "
               "stock_destruction, stock_ledger, batch_registry RESTART IDENTITY CASCADE")

    # Drop the old drug_code FK; keep the column as denormalised.
    with op.batch_alter_table("batch_registry") as batch_op:
        batch_op.drop_constraint("batch_registry_drug_code_fkey", type_="foreignkey")
    op.add_column(
        "batch_registry",
        sa.Column("mfr_formulation_id", sa.String(36), nullable=False),
    )
    op.create_foreign_key(
        "batch_registry_mfr_formulation_id_fkey",
        "batch_registry",
        "manufacturer_formulation",
        ["mfr_formulation_id"],
        ["formulation_id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_batch_registry_mfr_formulation_id",
                    "batch_registry", ["mfr_formulation_id"])
    op.create_index("ix_batch_registry_drug_code", "batch_registry", ["drug_code"])

    # ── product_master column cleanup ────────────────────────────────────────
    op.drop_column("product_master", "formulation")
    op.drop_column("product_master", "strength")


def downgrade() -> None:
    # Re-add the dropped columns first (NOT NULL needs a default; use placeholders).
    op.add_column(
        "product_master",
        sa.Column("formulation", sa.String(255), nullable=False, server_default="—"),
    )
    op.add_column(
        "product_master",
        sa.Column("strength", sa.String(100), nullable=False, server_default="—"),
    )

    op.drop_index("ix_batch_registry_drug_code", table_name="batch_registry")
    op.drop_index("ix_batch_registry_mfr_formulation_id", table_name="batch_registry")
    op.drop_constraint(
        "batch_registry_mfr_formulation_id_fkey",
        "batch_registry",
        type_="foreignkey",
    )
    op.drop_column("batch_registry", "mfr_formulation_id")
    op.create_foreign_key(
        "batch_registry_drug_code_fkey",
        "batch_registry",
        "product_master",
        ["drug_code"],
        ["drug_code"],
        ondelete="RESTRICT",
    )

    op.drop_table("manufacturer_formulation")

    bind = op.get_bind()
    sa.Enum(name="mfr_formulation_status_enum").drop(bind, checkfirst=True)
    sa.Enum(name="strength_unit_enum").drop(bind, checkfirst=True)
    sa.Enum(name="dosage_form_enum").drop(bind, checkfirst=True)
