from typing import Optional
from datetime import datetime
from sqlalchemy import (
    String, Integer, DateTime,
    ForeignKey, UniqueConstraint, CheckConstraint
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base


class StockLedger(Base):
    """
    Real-time stock position: one row per node per batch.

    Updated automatically by a DB trigger on every INSERT
    into transaction_log. Never manually written to by the
    application — the trigger owns this table.

    qty_in_hand >= 0 enforced at DB level.
    The trigger will RAISE EXCEPTION before letting stock go negative.

    No TimestampMixin — last_updated serves the same purpose
    and is more semantically precise here.
    """
    __tablename__ = "stock_ledger"

    __table_args__ = (
        # One ledger entry per node per batch — not per transaction
        UniqueConstraint("node_id", "batch_id", name="uq_ledger_node_batch"),
        # Stock cannot be negative — physically impossible
        CheckConstraint("qty_in_hand >= 0", name="chk_stock_non_negative"),
    )

    ledger_id: Mapped[str] = mapped_column(String(36), primary_key=True)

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
    drug_code: Mapped[str] = mapped_column(
        String(20),
        ForeignKey("product_master.drug_code", ondelete="RESTRICT"),
        nullable=False,
    )

    qty_in_hand: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    # Which transaction last touched this ledger row
    last_txn_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("transaction_log.txn_id", ondelete="RESTRICT"),
        nullable=True,
    )
    # Mapped to DB column `updated_at` (created in initial migration). The
    # attribute is named last_updated for semantic clarity — this column is
    # written explicitly by the inventory service on every ledger movement,
    # not an auto-onupdate timestamp.
    last_updated: Mapped[datetime] = mapped_column(
        "updated_at",
        DateTime(timezone=True), nullable=False,
    )

    # ── Relationships ────────────────────────────────────────
    node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry", back_populates="stock_ledger"
    )
    batch: Mapped["BatchRegistry"] = relationship(
        "BatchRegistry", back_populates="stock_ledger_entries"
    )
    last_transaction: Mapped[Optional["TransactionLog"]] = relationship(
        "TransactionLog",
        foreign_keys=[last_txn_id],
        back_populates="stock_ledger_ref",
    )
