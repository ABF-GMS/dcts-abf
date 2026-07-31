"""Per-firm drug authorization for resellers and C&F agents.

A wholesaler or retailer registers one authorization **per drug (molecule)**,
carrying a proof document and its expiry. Unlike the manufacturer's molecule
approval there are no SKUs, strength, or XLN ID — a reseller deals in finished
goods, so the authorization is simply "this firm is cleared to handle this
drug".

Lifecycle (`MfrFormulationStatusEnum`, reused):
  PENDING → ACTIVE → EXPIRED / SUSPENDED
                 ↘ REJECTED

When the authorization is in any non-ACTIVE state, the firm cannot:
  - receive (accept) an inbound shipment of that drug
  - dispatch existing stock of that drug

Returns upstream are NOT gated — a firm whose authorization lapsed must still
be able to send stock it can no longer trade back to its supplier.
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


class FirmDrugAuthorization(Base, TimestampMixin):
    __tablename__ = "firm_drug_authorization"

    __table_args__ = (
        # A firm holds exactly one authorization per drug. Re-uploads update
        # the same row; they do not create new ones.
        UniqueConstraint(
            "node_id", "drug_code",
            name="uq_firm_drug_authorization_combo",
        ),
    )

    authorization_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    node_id: Mapped[str] = mapped_column(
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

    doc_s3_key: Mapped[str] = mapped_column(Text, nullable=False)
    doc_expires_at: Mapped[date] = mapped_column(Date, nullable=False)
    # A C&F licence may cover multiple drugs.  Rows created from one upload
    # share this value so document renewals remain in sync.
    license_group_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True, index=True)
    license_no: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    license_authority: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    status: Mapped[MfrFormulationStatusEnum] = mapped_column(
        SAEnum(MfrFormulationStatusEnum, name="mfr_formulation_status_enum",
               create_type=False),
        nullable=False,
        default=MfrFormulationStatusEnum.PENDING,
        server_default=MfrFormulationStatusEnum.PENDING.value,
    )

    # Review trail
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
    firm: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry",
        foreign_keys=[node_id],
    )
    drug: Mapped["ProductMaster"] = relationship(  # noqa: F821
        "ProductMaster",
        foreign_keys=[drug_code],
    )
