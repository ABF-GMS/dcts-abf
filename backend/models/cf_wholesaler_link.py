"""
C&F ↔ Wholesaler partnership link.

Either party can initiate; the other side must accept before the link
is APPROVED and usable for transactions. Only one active row per
(cf_node_id, wholesaler_node_id) — rejected or withdrawn rows are
deleted, not kept around, so a fresh request can be sent.
"""
from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, String, Text, UniqueConstraint, Enum as SAEnum, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import CfWholesalerLinkStatusEnum


class CfWholesalerLink(Base, TimestampMixin):
    __tablename__ = "cf_wholesaler_link"

    link_id: Mapped[str] = mapped_column(String(50), primary_key=True)

    cf_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    wholesaler_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    status: Mapped[CfWholesalerLinkStatusEnum] = mapped_column(
        SAEnum(CfWholesalerLinkStatusEnum, name="cf_wholesaler_link_status_enum"),
        nullable=False,
        default=CfWholesalerLinkStatusEnum.PENDING,
        server_default=CfWholesalerLinkStatusEnum.PENDING.value,
    )

    # Who kicked off the request — used to drive the inbound/outbound UI on each side.
    requested_by_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="SET NULL"),
        nullable=True,
    )
    requested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    responded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    response_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    cf: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry", foreign_keys=[cf_node_id], lazy="select"
    )
    wholesaler: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry", foreign_keys=[wholesaler_node_id], lazy="select"
    )

    __table_args__ = (
        UniqueConstraint(
            "cf_node_id", "wholesaler_node_id", name="uq_cf_wholesaler_pair"
        ),
    )
