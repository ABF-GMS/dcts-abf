from datetime import datetime
from typing import Optional

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base
from .enums import DestructionStatusEnum


class StockDestruction(Base):
    """
    Two-phase stock destruction workflow.

    Phase 1 (intent):
        Manufacturer submits request → inspector approves/rejects.
        On APPROVED the stock is NOT yet written off — just locked from dispatch.

    Phase 2 (proof):
        Manufacturer uploads a destruction certificate (letterhead + images).
        The same Phase 1 inspector reviews → COMPLETED (stock written off) or
        DOC_REJECTED (manufacturer re-uploads, no new request needed).

    Status flow:
        PENDING
          ├─ CANCELLED    (manufacturer cancels before Phase 1 decision)
          ├─ REJECTED     (inspector Phase 1 rejects — terminal)
          └─ APPROVED
               └─ DOC_PENDING  (manufacturer uploads destruction certificate)
                    ├─ COMPLETED    (inspector Phase 2 approves — stock written off)
                    └─ DOC_REJECTED (inspector Phase 2 rejects — manufacturer re-uploads)
                         └─ DOC_PENDING  (re-upload loop, same request)
    """
    __tablename__ = "stock_destruction"

    __table_args__ = (
        CheckConstraint("qty_to_destroy > 0", name="chk_destruction_qty_positive"),
    )

    destruction_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    batch_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("batch_registry.batch_id", ondelete="RESTRICT"),
        nullable=False,
    )

    qty_to_destroy: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)

    status: Mapped[DestructionStatusEnum] = mapped_column(
        SAEnum(DestructionStatusEnum, name="destruction_status_enum"),
        nullable=False,
        default=DestructionStatusEnum.PENDING,
        server_default="PENDING",
    )

    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ip_address: Mapped[str] = mapped_column(String(45), nullable=False)

    # ── Phase 1 review (inspector approve/reject intent) ──────────────────
    phase1_reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=True,
    )
    phase1_reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    phase1_review_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Destruction certificate (uploaded by manufacturer after Phase 1) ──
    doc_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    doc_submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # ── Phase 2 review (same inspector approves/rejects proof doc) ────────
    phase2_reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=True,
    )
    phase2_reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    phase2_review_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Relationships ─────────────────────────────────────────────────────
    node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry",
        foreign_keys=[node_id],
        primaryjoin="StockDestruction.node_id == NodeRegistry.node_id",
        back_populates="destruction_requests",
        lazy="select",
    )
    batch: Mapped["BatchRegistry"] = relationship(
        "BatchRegistry",
        foreign_keys=[batch_id],
        primaryjoin="StockDestruction.batch_id == BatchRegistry.batch_id",
        lazy="select",
    )
