from typing import Optional
from datetime import date, datetime
from sqlalchemy import (
    String, Integer, Date, Text,
    DateTime, ForeignKey,
    CheckConstraint, Enum as SAEnum
)
from sqlalchemy.dialects.postgresql import INET
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base
from .enums import TxnTypeEnum, TxnStatusEnum


class TransactionLog(Base):
    """
    The core audit table. Every drug movement in the system.

    APPEND-ONLY — this table is immutable once written.
    A DB-level trigger blocks any UPDATE or DELETE.

    Corrections are handled by inserting a new row with:
        txn_type = ADJUSTMENT
        original_txn_id = <the txn being corrected>

    No updated_at here intentionally — this table never changes.
    logged_at is the immutable timestamp of when it was created.
    """
    __tablename__ = "transaction_log"

    __table_args__ = (
        # Sender and receiver must be different nodes
        CheckConstraint(
            "from_node_id <> to_node_id",
            name="chk_txn_different_nodes"
        ),
        # ADJUSTMENT type must always reference an original transaction
        CheckConstraint(
            "txn_type <> 'ADJUSTMENT' OR original_txn_id IS NOT NULL",
            name="chk_adjustment_ref"
        ),
    )

    txn_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    from_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    to_node_id: Mapped[str] = mapped_column(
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

    # Movement details
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    invoice_no: Mapped[str] = mapped_column(String(100), nullable=False)
    invoice_date: Mapped[date] = mapped_column(Date, nullable=False)
    challan_ref: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    txn_type: Mapped[TxnTypeEnum] = mapped_column(
        SAEnum(TxnTypeEnum, name="txn_type_enum"),
        nullable=False,
    )
    status: Mapped[TxnStatusEnum] = mapped_column(
        SAEnum(TxnStatusEnum, name="txn_status_enum"),
        nullable=False,
        default=TxnStatusEnum.INITIATED,
        server_default=TxnStatusEnum.INITIATED.value,
    )

    # Correction reference — only set when txn_type = ADJUSTMENT
    original_txn_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("transaction_log.txn_id", ondelete="RESTRICT"),
        nullable=True,
    )
    adjustment_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Who logged this, from where — immutable audit context
    logged_by: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    logged_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    confirmed_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=True,
    )
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # IP stored as PostgreSQL native INET type — validates IP format at DB level
    ip_address: Mapped[str] = mapped_column(INET, nullable=False)

    # ── Relationships ────────────────────────────────────────
    from_node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry",
        foreign_keys=[from_node_id],
        back_populates="outbound_transactions",
    )
    to_node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry",
        foreign_keys=[to_node_id],
        back_populates="inbound_transactions",
    )
    batch: Mapped["BatchRegistry"] = relationship(
        "BatchRegistry", back_populates="transactions"
    )
    original_txn: Mapped[Optional["TransactionLog"]] = relationship(
        "TransactionLog",
        foreign_keys=[original_txn_id],
        remote_side="TransactionLog.txn_id",
    )
    stock_ledger_ref: Mapped[Optional["StockLedger"]] = relationship(
        "StockLedger",
        foreign_keys="StockLedger.last_txn_id",
        back_populates="last_transaction",
        lazy="select",
    )
