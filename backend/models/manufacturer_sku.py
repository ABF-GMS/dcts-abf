"""Per-manufacturer SKU — a (dosage_form, strength_value, strength_unit) variant
under a molecule approval.

SKUs are MFR-managed: once the parent approval is ACTIVE, the MFR can add
or remove variants freely without inspector review. Batches reference a
specific SKU, and the batch-creation / outward-dispatch gates walk up to
the parent approval to check ACTIVE status.
"""
from decimal import Decimal

from sqlalchemy import (
    Enum as SAEnum,
    ForeignKey,
    Numeric,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import DosageFormEnum, StrengthUnitEnum


class ManufacturerSku(Base, TimestampMixin):
    __tablename__ = "manufacturer_sku"

    __table_args__ = (
        # Same dosage + strength + unit cannot exist twice under one approval.
        UniqueConstraint(
            "approval_id", "dosage_form", "strength_value", "strength_unit",
            name="uq_mfr_sku_combo",
        ),
    )

    sku_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    approval_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("manufacturer_molecule_approval.approval_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    dosage_form: Mapped[DosageFormEnum] = mapped_column(
        SAEnum(DosageFormEnum, name="dosage_form_enum"),
        nullable=False,
    )
    strength_value: Mapped[Decimal] = mapped_column(
        Numeric(12, 4), nullable=False
    )
    strength_unit: Mapped[StrengthUnitEnum] = mapped_column(
        SAEnum(StrengthUnitEnum, name="strength_unit_enum"),
        nullable=False,
    )

    # ── Relationships ────────────────────────────────────────────────────────
    approval: Mapped["ManufacturerMoleculeApproval"] = relationship(  # noqa: F821
        "ManufacturerMoleculeApproval",
        back_populates="skus",
    )
    batches: Mapped[list["BatchRegistry"]] = relationship(  # noqa: F821
        "BatchRegistry",
        back_populates="sku",
        lazy="select",
    )
