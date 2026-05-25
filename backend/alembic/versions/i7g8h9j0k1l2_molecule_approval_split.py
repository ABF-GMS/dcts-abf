"""molecule-approval split: per-molecule doc/XLN + child SKUs

Revision ID: i7g8h9j0k1l2
Revises: h6f7g8h9j0k1
Create Date: 2026-05-25

Phase 3.1. The Phase 3 design put the regulatory document + expiry on every
(mfr, drug, dosage, strength) combination. In reality the document and XLN
ID are issued per molecule — dosage and strength are SKU-level manufacturing
details under the same approval.

This migration replaces `manufacturer_formulation` with two tables:

  manufacturer_molecule_approval  -- one row per (mfr, drug); carries XLN,
                                    doc, expiry, status, review trail.
  manufacturer_sku                -- (dosage, strength) variants under one
                                    approval; MFR-managed, no per-row review.

batch_registry.mfr_formulation_id is replaced by mfr_sku_id (FK → manufacturer_sku).
The status enum is reused unchanged.

Wipe-and-reseed approved — the migration TRUNCATEs batch_registry and the
cascading data tables so the FK pivot is unambiguous.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "i7g8h9j0k1l2"
down_revision: Union[str, None] = "h6f7g8h9j0k1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ── Wipe dependent data ───────────────────────────────────────────────
    # Wipe batch/stock/transaction data + the old per-SKU formulation table.
    # Same wipe-and-reseed rule that applied to h6f7g8h9j0k1.
    op.execute(
        "TRUNCATE TABLE transaction_acknowledgement, transaction_log, "
        "stock_destruction, stock_ledger, batch_registry, "
        "manufacturer_formulation RESTART IDENTITY CASCADE"
    )

    # ── Drop old FK on batch_registry and the old table ───────────────────
    with op.batch_alter_table("batch_registry") as batch_op:
        batch_op.drop_constraint(
            "batch_registry_mfr_formulation_id_fkey", type_="foreignkey"
        )
        batch_op.drop_index("ix_batch_registry_mfr_formulation_id")
    op.drop_column("batch_registry", "mfr_formulation_id")
    op.drop_table("manufacturer_formulation")

    # ── New: manufacturer_molecule_approval (parent) ──────────────────────
    # Reuses dosage_form_enum / strength_unit_enum / mfr_formulation_status_enum
    # created in h6f7g8h9j0k1 — no need to recreate them.
    mfr_status = postgresql.ENUM(
        "PENDING", "ACTIVE", "EXPIRED", "SUSPENDED", "REJECTED",
        name="mfr_formulation_status_enum",
        create_type=False,
    )
    op.create_table(
        "manufacturer_molecule_approval",
        sa.Column("approval_id", sa.String(36), primary_key=True),
        sa.Column("mfr_node_id", sa.String(50), nullable=False, index=True),
        sa.Column("drug_code", sa.String(20), nullable=False, index=True),
        sa.Column("xln_id", sa.String(100), nullable=False),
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
        sa.UniqueConstraint("mfr_node_id", "drug_code",
                            name="uq_mfr_molecule_approval_combo"),
        sa.UniqueConstraint("xln_id", name="uq_mfr_molecule_approval_xln_id"),
    )

    # ── New: manufacturer_sku (child) ─────────────────────────────────────
    dosage_form = postgresql.ENUM(
        "TABLET", "CAPSULE", "SYRUP", "SUSPENSION", "INJECTION",
        "VIAL", "AMPOULE", "DROPS", "OINTMENT", "CREAM",
        "POWDER", "INHALER", "PATCH",
        name="dosage_form_enum",
        create_type=False,
    )
    strength_unit = postgresql.ENUM(
        "MG", "MCG", "G", "ML", "IU",
        "MG_PER_ML", "MCG_PER_ML", "MG_PER_G", "PERCENT",
        name="strength_unit_enum",
        create_type=False,
    )
    op.create_table(
        "manufacturer_sku",
        sa.Column("sku_id", sa.String(36), primary_key=True),
        sa.Column("approval_id", sa.String(36), nullable=False, index=True),
        sa.Column("dosage_form", dosage_form, nullable=False),
        sa.Column("strength_value", sa.Numeric(12, 4), nullable=False),
        sa.Column("strength_unit", strength_unit, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["approval_id"], ["manufacturer_molecule_approval.approval_id"],
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "approval_id", "dosage_form", "strength_value", "strength_unit",
            name="uq_mfr_sku_combo",
        ),
    )

    # ── Add mfr_sku_id to batch_registry ─────────────────────────────────
    op.add_column(
        "batch_registry",
        sa.Column("mfr_sku_id", sa.String(36), nullable=False),
    )
    op.create_foreign_key(
        "batch_registry_mfr_sku_id_fkey",
        "batch_registry", "manufacturer_sku",
        ["mfr_sku_id"], ["sku_id"], ondelete="RESTRICT",
    )
    op.create_index("ix_batch_registry_mfr_sku_id", "batch_registry", ["mfr_sku_id"])


def downgrade() -> None:
    # Best-effort downgrade — the wipe-and-reseed approach means we don't try
    # to reconstruct the per-SKU formulation rows. Re-add the old column and
    # let the seed script rebuild from scratch.
    op.drop_index("ix_batch_registry_mfr_sku_id", table_name="batch_registry")
    op.drop_constraint("batch_registry_mfr_sku_id_fkey", "batch_registry",
                       type_="foreignkey")
    op.drop_column("batch_registry", "mfr_sku_id")
    op.drop_table("manufacturer_sku")
    op.drop_table("manufacturer_molecule_approval")

    mfr_status = postgresql.ENUM(
        "PENDING", "ACTIVE", "EXPIRED", "SUSPENDED", "REJECTED",
        name="mfr_formulation_status_enum", create_type=False,
    )
    dosage_form = postgresql.ENUM(name="dosage_form_enum", create_type=False)
    strength_unit = postgresql.ENUM(name="strength_unit_enum", create_type=False)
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
            "mfr_node_id", "drug_code", "dosage_form",
            "strength_value", "strength_unit",
            name="uq_mfr_formulation_combo",
        ),
    )
    op.add_column(
        "batch_registry",
        sa.Column("mfr_formulation_id", sa.String(36), nullable=False),
    )
    op.create_foreign_key(
        "batch_registry_mfr_formulation_id_fkey",
        "batch_registry", "manufacturer_formulation",
        ["mfr_formulation_id"], ["formulation_id"], ondelete="RESTRICT",
    )
    op.create_index("ix_batch_registry_mfr_formulation_id",
                    "batch_registry", ["mfr_formulation_id"])
