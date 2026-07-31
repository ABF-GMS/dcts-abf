from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base


class SuspiciousMovementAlert(Base):
    """Immutable alert created when an accepted shipment crosses a stock cap."""

    __tablename__ = "suspicious_movement_alert"
    __table_args__ = (UniqueConstraint("txn_id", name="uq_suspicious_movement_alert_txn"),)

    alert_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    txn_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("transaction_log.txn_id", ondelete="RESTRICT"), nullable=False, index=True
    )
    recipient_node_id: Mapped[str] = mapped_column(
        String(50), ForeignKey("node_registry.node_id", ondelete="RESTRICT"), nullable=False, index=True
    )
    drug_code: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    stock_limit: Mapped[int] = mapped_column(Integer, nullable=False)
    qty_before: Mapped[int] = mapped_column(Integer, nullable=False)
    qty_after: Mapped[int] = mapped_column(Integer, nullable=False)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
