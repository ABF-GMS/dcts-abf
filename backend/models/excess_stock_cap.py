"""Admin-managed excess-stock caps for regulated licensee categories."""
from sqlalchemy import CheckConstraint, Enum as SAEnum, Integer
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, TimestampMixin
from .enums import NodeTypeEnum


class ExcessStockCap(Base, TimestampMixin):
    """One current cap per licensee category subject to excess-stock alerts."""

    __tablename__ = "excess_stock_cap"
    __table_args__ = (
        CheckConstraint("cap > 0", name="chk_excess_stock_cap_positive"),
    )

    node_type: Mapped[NodeTypeEnum] = mapped_column(
        SAEnum(NodeTypeEnum, name="node_type_enum"), primary_key=True,
    )
    cap: Mapped[int] = mapped_column(Integer, nullable=False)
