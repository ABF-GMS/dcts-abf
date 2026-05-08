from typing import Optional
from datetime import datetime

from sqlalchemy import (
    String, Text, DateTime, ForeignKey,
    CheckConstraint, Enum as SAEnum,
)
from sqlalchemy.dialects.postgresql import INET
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base
from .enums import TxnStatusEnum, AckReasonCodeEnum


class TransactionAcknowledgement(Base):
    """
    Records every state transition on a transaction_log row:
    INITIATED → CONFIRMED, REJECTED, or CANCELLED.

    APPEND-ONLY (same fn_block_mutation trigger as transaction_log).
    The transaction_log row itself never changes; this side table is
    the auditable history of what each party did with a movement.

    Relationship rules (enforced in service layer):
      * CONFIRMED / REJECTED → acted_by_node_id MUST equal txn.to_node_id
      * CANCELLED            → acted_by_node_id MUST equal txn.from_node_id
      * Only one terminal acknowledgement per txn (enforced via partial
        unique index in the migration)
      * REJECTED / CANCELLED → reason_code is required
      * CONFIRMED            → reason_code MUST be NULL
    """
    __tablename__ = "transaction_acknowledgement"

    __table_args__ = (
        # CONFIRMED has no reason_code; REJECTED/CANCELLED must have one.
        CheckConstraint(
            "(new_status = 'CONFIRMED' AND reason_code IS NULL) "
            "OR (new_status IN ('REJECTED','CANCELLED') AND reason_code IS NOT NULL)",
            name="chk_ack_reason_required",
        ),
        # INITIATED is not a terminal state and should never be written here.
        CheckConstraint(
            "new_status IN ('CONFIRMED','REJECTED','CANCELLED')",
            name="chk_ack_status_terminal",
        ),
    )

    ack_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    txn_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("transaction_log.txn_id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    new_status: Mapped[TxnStatusEnum] = mapped_column(
        SAEnum(TxnStatusEnum, name="txn_status_enum"),
        nullable=False,
    )

    acted_by_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    acted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    reason_code: Mapped[Optional[AckReasonCodeEnum]] = mapped_column(
        SAEnum(AckReasonCodeEnum, name="ack_reason_code_enum"),
        nullable=True,
    )
    reason_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    ip_address: Mapped[str] = mapped_column(INET, nullable=False)

    # ── Relationships ────────────────────────────────────────
    transaction: Mapped["TransactionLog"] = relationship(
        "TransactionLog",
        back_populates="acknowledgements",
    )
    acted_by_node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry",
        foreign_keys=[acted_by_node_id],
    )
