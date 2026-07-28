"""Per-manufacturer molecule approval â€” Phase 3.1.

A manufacturer registers one regulatory approval **per molecule**, carrying
an XLN ID, the proof document, and its expiry. Specific dosage/strength
variants (SKUs) live in `manufacturer_sku` and are appended freely under
an ACTIVE approval â€” no per-SKU inspector review.

Lifecycle (`MfrFormulationStatusEnum`, reused):
  PENDING â†’ ACTIVE â†’ EXPIRED / SUSPENDED
                 â†˜ REJECTED

When the approval is in any non-ACTIVE state, the MFR cannot:
  - register new batches against any of its SKUs
  - dispatch existing stock of any of its SKUs

So an EXPIRED / SUSPENDED molecule freezes the whole portfolio under it
until the MFR re-uploads a fresh doc and the inspector re-approves.
"""
from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import MfrFormulationStatusEnum


class ManufacturerMoleculeApproval(Base, TimestampMixin):
    __tablename__ = "manufacturer_molecule_approval"

    __table_args__ = (
        # A manufacturer holds exactly one approval per molecule. Re-uploads
        # update the same row; they do not create new ones.
        UniqueConstraint(
            "mfr_node_id", "drug_code",
            name="uq_mfr_molecule_approval_combo",
        ),
    )

    approval_id: Mapped[str] = mapped_column(String(36), primary_key=True)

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

    # Legacy XLN-issued regulatory identifier. No longer collected â€” retained
    # nullable so historical rows keep their value. New approvals leave it NULL.
    xln_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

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

    # â”€â”€ Relationships â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    manufacturer: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry",
        foreign_keys=[mfr_node_id],
    )
    drug: Mapped["ProductMaster"] = relationship(  # noqa: F821
        "ProductMaster",
        foreign_keys=[drug_code],
    )
    skus: Mapped[list["ManufacturerSku"]] = relationship(  # noqa: F821
        "ManufacturerSku",
        back_populates="approval",
        cascade="all, delete-orphan",
        lazy="select",
    )
