from typing import Optional
from datetime import datetime
from sqlalchemy import String, Text, DateTime, ForeignKey, Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB, INET
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base
from .enums import AuditActionEnum


class AuditLog(Base):
    """
    Immutable record of every meaningful action in the system.

    APPEND-ONLY — DB trigger blocks UPDATE and DELETE.

    old_value / new_value are JSONB — they store a snapshot of
    the affected row before and after the action. This means
    you can reconstruct the exact state of any entity at any
    point in time by replaying the audit log.

    No TimestampMixin — logged_at is immutable and set once.
    No updated_at because this table never changes.
    """
    __tablename__ = "audit_log"

    log_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    # Who performed the action — references the node (firm/inspector/admin)
    node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )

    action: Mapped[AuditActionEnum] = mapped_column(
        SAEnum(AuditActionEnum, name="audit_action_enum"),
        nullable=False,
    )

    # Which table and which row was affected
    entity_type: Mapped[str] = mapped_column(
        String(50), nullable=False   # e.g. 'node_registry', 'batch_registry'
    )
    entity_id: Mapped[str] = mapped_column(
        String(100), nullable=False  # PK of the affected row
    )

    # Snapshot of state before and after — JSONB for flexibility
    old_value: Mapped[Optional[dict]] = mapped_column(JSONB, nullable=True)  # NULL on CREATE
    new_value: Mapped[Optional[dict]] = mapped_column(JSONB, nullable=True)

    # Request context
    ip_address: Mapped[str] = mapped_column(INET, nullable=False)
    user_agent: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    logged_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # ── Relationships ────────────────────────────────────────
    node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry",
        foreign_keys=[node_id],
        lazy="select",
    )
