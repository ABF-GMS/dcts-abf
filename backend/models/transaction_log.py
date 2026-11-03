from typing import Optional
from datetime import date, datetime
from sqlalchemy import (
    String, Integer, Date, Text,
    DateTime, ForeignKey,
    CheckConstraint, UniqueConstraint, Enum as SAEnum
)
from sqlalchemy.dialects.postgresql import INET
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base
from .enums import TxnTypeEnum, TxnStatusEnum


class TransactionLog(Base):
    """
    The core audit table. Every drug movement in the system.

    APPEND-ONLY — this table is immutable once written. A DB-level trigger
    blocks any UPDATE or DELETE. State transitions on the txn (accept /
    reject / cancel) are recorded in transaction_acknowledgement, never by
    mutating this row.

    The `status` column carries the lifecycle for read convenience and is
    updated by the same trigger that writes the acknowledgement row,
    inside the same transaction. It mirrors the latest acknowledgement.

    Corrections (post-CONFIRMED accounting fixes) are handled by inserting
    a new row with txn_type = ADJUSTMENT and original_txn_id pointing at
    the row being corrected.

    No updated_at here — logged_at is the immutable creation timestamp.
    """
    __tablename__ = "transaction_log"

    __table_args__ = (
        CheckConstraint(
            "from_node_id <> to_node_id",
            name="chk_txn_different_nodes",
        ),
        # original_txn_id is meaningful only for ADJUSTMENT and RETURN.
        # ADJUSTMENT MUST set it; RETURN MAY set it; everything else MUST NOT.
        CheckConstraint(
            "(txn_type = 'ADJUSTMENT' AND original_txn_id IS NOT NULL) "
            "OR (txn_type = 'RETURN') "
            "OR (txn_type NOT IN ('ADJUSTMENT','RETURN') AND original_txn_id IS NULL)",
            name="chk_original_txn_ref",
        ),
        # Idempotency / double-submit guard: a sender cannot legally reuse
        # an invoice number for the same invoice date.
        UniqueConstraint(
            "from_node_id", "invoice_no", "invoice_date",
            name="uq_txn_sender_invoice",
        ),
        # Cheque details belong to a cheque payment and nothing else. The
        # reverse (a CHEQUE row must carry both) is enforced in the request
        # schema rather than here: this table is append-only, so a stricter
        # constraint could not be satisfied by rows written before cheque
        # capture existed.
        CheckConstraint(
            "payment_mode = 'CHEQUE' "
            "OR (cheque_no IS NULL AND cheque_image_s3_key IS NULL)",
            name="chk_txn_cheque_details",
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
    vehicle_no: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    logistics_partner: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    logistics_phone: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)

    # Document uploads (set at dispatch time; immutable once written)
    invoice_doc_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    eway_bill_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    payment_mode: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    payment_reference: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    payment_proof_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Cheque-only: the instrument number and a photo of the cheque itself.
    cheque_no: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    cheque_image_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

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

    # Reference to the originating txn for ADJUSTMENT (required) and RETURN
    # (optional — free-form returns are allowed; if set, must point at a SALE
    # from the destination back to this sender for the same batch).
    original_txn_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("transaction_log.txn_id", ondelete="RESTRICT"),
        nullable=True,
    )
    # Free-text note. For ADJUSTMENT: explanation of the correction.
    # For RETURN: optional context provided by the returning node at dispatch
    # (the structured reason_code lives on transaction_acknowledgement).
    reason_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Who logged this, from where — immutable audit context
    logged_by: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    logged_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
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
    acknowledgements: Mapped[list["TransactionAcknowledgement"]] = relationship(
        "TransactionAcknowledgement",
        back_populates="transaction",
        order_by="TransactionAcknowledgement.acted_at",
        lazy="select",
    )
