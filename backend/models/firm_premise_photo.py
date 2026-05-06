from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin


class FirmPremisePhoto(Base, TimestampMixin):
    """Inspector-only physical premise verification photos for a firm."""

    __tablename__ = "firm_premise_photos"

    photo_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    s3_key: Mapped[str] = mapped_column(Text, nullable=False)
    caption: Mapped[str | None] = mapped_column(String(150), nullable=True)

    node: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry",
        back_populates="premise_photos",
    )
