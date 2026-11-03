from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    CheckConstraint, Date, DateTime, ForeignKey, Integer, String, Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import INET
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base


class CustomerSale(Base):
    """
    Terminal sale from a RETAILER to an end consumer (a "customer").

    Unlike movements between registered firms, a customer has no UFID and no
    account, so there is nothing to acknowledge — this is a single-phase event.
    On insert the retailer's stock_ledger row is decremented immediately and the
    goods leave the tracked supply chain for good.

    This is deliberately NOT modelled on transaction_log: that table is the
    two-phase escrow ledger (non-null to_node_id, from≠to, acknowledgement
    lifecycle), none of which applies to a counter sale. Keeping customer sales
    in their own append-only table preserves batch genealogy (batch_id is
    recorded) without bending the escrow invariants.
    """
    __tablename__ = "customer_sale"

    __table_args__ = (
        CheckConstraint("qty > 0", name="chk_customer_sale_qty_positive"),
        # Double-submit guard: a retailer cannot reuse an invoice number on the
        # same date. Mirrors uq_txn_sender_invoice on transaction_log.
        UniqueConstraint(
            "retailer_node_id", "invoice_no", "invoice_date",
            name="uq_customer_sale_invoice",
        ),
    )

    sale_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    retailer_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    batch_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("batch_registry.batch_id", ondelete="RESTRICT"),
        nullable=False,
    )
    drug_code: Mapped[str] = mapped_column(
        String(20),
        ForeignKey("product_master.drug_code", ondelete="RESTRICT"),
        nullable=False,
    )

    # ── Sale details ─────────────────────────────────────────────────────
    qty: Mapped[int] = mapped_column(Integer, nullable=False)  # atomic units
    customer_name: Mapped[str] = mapped_column(String(255), nullable=False)
    patient_mobile_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    patient_aadhaar_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    prescriber_name: Mapped[str] = mapped_column(String(255), nullable=False, server_default="")
    prescriber_registration_no: Mapped[str] = mapped_column(String(100), nullable=False, server_default="")
    prescription_doc_s3_key: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # The analysed prescription this dispense was made against. Nullable
    # because historical rows predate prescription analysis.
    prescription_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("prescription.prescription_id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )

    invoice_no: Mapped[str] = mapped_column(String(100), nullable=False)
    invoice_date: Mapped[date] = mapped_column(Date, nullable=False)

    # ── Audit context (immutable) ────────────────────────────────────────
    logged_by: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    sold_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ip_address: Mapped[str] = mapped_column(INET, nullable=False)

    # ── Relationships ────────────────────────────────────────────────────
    retailer: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry",
        foreign_keys=[retailer_node_id],
        lazy="select",
    )
    batch: Mapped["BatchRegistry"] = relationship(  # noqa: F821
        "BatchRegistry",
        foreign_keys=[batch_id],
        lazy="select",
    )
    prescription: Mapped[Optional["Prescription"]] = relationship(  # noqa: F821
        "Prescription",
        back_populates="sales",
        lazy="select",
    )
