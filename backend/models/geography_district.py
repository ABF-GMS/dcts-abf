from datetime import datetime

from sqlalchemy import Boolean, DateTime, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base


class GeographyDistrict(Base):
    """
    Admin-managed list of districts firms can register from.
    Currently Punjab-only; the state column exists so the master can expand
    to other states later without a schema change.

    Future retailer/end-agent registration flows source their district
    dropdown from this table. Manufacturer/CF-Agent flows remain free-text.
    """
    __tablename__ = "geography_district"

    __table_args__ = (
        UniqueConstraint("state", "name", name="uq_geography_state_district"),
    )

    district_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    state: Mapped[str] = mapped_column(String(100), nullable=False, default="Punjab", server_default="Punjab")
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
