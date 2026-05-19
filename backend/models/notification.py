from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base
from .enums import NotificationKindEnum


class Notification(Base):
    """In-app notification for a single firm (node).

    Notifications are append-only and ephemeral — old read ones may be pruned
    by a future housekeeping job. `link` is a frontend path the user lands on
    when they click the row (e.g. `/dashboard/inventory?tab=inbound`).
    """
    __tablename__ = "notification"
    __table_args__ = (
        Index("ix_notification_node_unread", "node_id", "is_read", "created_at"),
    )

    notification_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    kind: Mapped[NotificationKindEnum] = mapped_column(
        SAEnum(NotificationKindEnum, name="notification_kind_enum"),
        nullable=False,
    )

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    link: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    is_read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry", foreign_keys=[node_id], lazy="select"
    )
