from typing import Optional
from sqlalchemy import String, Boolean, Integer, Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base, TimestampMixin
from .enums import ScheduleClassEnum


class ProductMaster(Base, TimestampMixin):
    """
    The 21 notified molecules as directed by the State Drugs Controller.

    This is SEEDED data — never created by end users.
    Manufacturers register batches against these drug_codes.
    Changing a molecule's schedule_class here affects all future
    transaction validations automatically.
    """
    __tablename__ = "product_master"

    drug_code: Mapped[str] = mapped_column(
        String(20), primary_key=True   # e.g. MOL-001 through MOL-021
    )
    generic_name: Mapped[str] = mapped_column(String(255), nullable=False)
    brand_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    formulation: Mapped[str] = mapped_column(String(255), nullable=False)  # Tablet, Injection etc.
    strength: Mapped[str] = mapped_column(String(100), nullable=False)     # 0.25mg, 10mg/ml etc.
    pack_size: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    schedule_class: Mapped[ScheduleClassEnum] = mapped_column(
        SAEnum(ScheduleClassEnum, name="schedule_class_enum"),
        nullable=False,
    )

    # Always True for these 21 molecules — kept for future extensibility
    controlled_flag: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )

    # State-wide stock alert thresholds, admin-managed.
    # NULL = no alert configured. Enforced low < high via CHECK constraint.
    low_stock_threshold: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    high_stock_threshold: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # ── Relationships ────────────────────────────────────────
    batches: Mapped[list["BatchRegistry"]] = relationship(
        "BatchRegistry", back_populates="drug", lazy="select"
    )
