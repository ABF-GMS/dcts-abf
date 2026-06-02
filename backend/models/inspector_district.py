"""
Inspector ↔ district assignment.

Each district can be held by at most one inspector (district_id is the
primary key — that enforces exclusivity at the DB layer). One inspector
may own multiple districts (no constraint on inspector_node_id).
"""
from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base


class InspectorDistrict(Base):
    __tablename__ = "inspector_district"

    district_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("geography_district.district_id", ondelete="RESTRICT"),
        primary_key=True,
    )
    inspector_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Who assigned this district to this inspector, and when.
    assigned_by_node_id: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="SET NULL"),
        nullable=True,
    )
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    district: Mapped["GeographyDistrict"] = relationship(  # noqa: F821
        "GeographyDistrict", foreign_keys=[district_id], lazy="select"
    )
    inspector: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry", foreign_keys=[inspector_node_id], lazy="select"
    )
