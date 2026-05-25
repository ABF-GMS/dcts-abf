"""Per-manufacturer formulation registration.

A manufacturer registers a specific formulation (dosage form + strength) of
a notified molecule once. The submission carries a regulatory document
(e.g. the formulation-approval certificate) and an expiry date. Batch
creation requires an ACTIVE formulation.

Lifecycle (see `MfrFormulationStatusEnum`):
  PENDING → ACTIVE → EXPIRED / SUSPENDED
                 ↘ REJECTED

Routing on submission and re-submission follows the same district-inspector
rules as firm registrations (see `firm_service.reviewer_node_ids`).
"""
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import (
    DosageFormEnum,
    MfrFormulationStatusEnum,
    StrengthUnitEnum,
)


class ManufacturerFormulation(Base, TimestampMixin):
    __tablename__ = "manufacturer_formulation"

    __table_args__ = (
        # A manufacturer can only register the same (drug, dosage form, strength)
        # combination once. Different strengths or dosage forms of the same
        # molecule are separate rows.
        UniqueConstraint(
            "mfr_node_id", "drug_code", "dosage_form",
            "strength_value", "strength_unit",
            name="uq_mfr_formulation_combo",
        ),
    )

    formulation_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    mfr_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    drug_code: Mapped[str] = mapped_column(
        String(20),
        ForeignKey("product_master.drug_code", ondelete="RESTRICT"),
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

    # Regulatory document (e.g. formulation-approval certificate) + expiry.
    doc_s3_key: Mapped[str] = mapped_column(Text, nullable=False)
    doc_expires_at: Mapped[date] = mapped_column(Date, nullable=False)

    status: Mapped[MfrFormulationStatusEnum] = mapped_column(
        SAEnum(MfrFormulationStatusEnum, name="mfr_formulation_status_enum"),
        nullable=False,
        default=MfrFormulationStatusEnum.PENDING,
        server_default=MfrFormulationStatusEnum.PENDING.value,
    )

    # Approval trail
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    review_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Relationships ────────────────────────────────────────────────────────
    manufacturer: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry",
        foreign_keys=[mfr_node_id],
    )
    drug: Mapped["ProductMaster"] = relationship(  # noqa: F821
        "ProductMaster",
        foreign_keys=[drug_code],
    )
    batches: Mapped[list["BatchRegistry"]] = relationship(  # noqa: F821
        "BatchRegistry",
        back_populates="formulation",
        lazy="select",
    )
