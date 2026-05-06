from datetime import date
from typing import Optional

from sqlalchemy import Date, Enum as SAEnum, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import DocVerificationStatusEnum


class FirmLicense(Base, TimestampMixin):
    """
    Additional licenses a firm holds (FSSAI, Narcotics, Pollution, etc.).
    The primary drug license still lives on node_registry.

    Each license has a free-form title (what it's for) and a single proof document.
    """
    __tablename__ = "firm_licenses"

    license_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    title: Mapped[str] = mapped_column(String(150), nullable=False)
    license_no: Mapped[str] = mapped_column(String(100), nullable=False)
    license_authority: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    license_validity: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    doc_s3_key: Mapped[str] = mapped_column(Text, nullable=False)

    verification_status: Mapped[DocVerificationStatusEnum] = mapped_column(
        SAEnum(DocVerificationStatusEnum, name="doc_verification_status_enum"),
        nullable=False,
        default=DocVerificationStatusEnum.PENDING,
        server_default=DocVerificationStatusEnum.PENDING.value,
    )
    verification_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    node: Mapped["NodeRegistry"] = relationship(  # noqa: F821
        "NodeRegistry",
        back_populates="additional_licenses",
    )
