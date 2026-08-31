"""Temporary official orders that permit a firm to handle specified drugs.

An official order is an exceptional alternative to the firm's normal per-drug
authorization.  It must be reviewed and is usable only while ACTIVE and before
its expiry date.  The covered drugs are held in a child table so one order and
one uploaded document can cover several products.
"""
from datetime import date, datetime

from sqlalchemy import Date, DateTime, Enum as SAEnum, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import MfrFormulationStatusEnum


class OfficialOrder(Base, TimestampMixin):
    __tablename__ = "official_order"

    order_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    node_id: Mapped[str] = mapped_column(
        String(50), ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False, index=True,
    )
    order_no: Mapped[str] = mapped_column(String(100), nullable=False)
    issuing_authority: Mapped[str] = mapped_column(String(255), nullable=False)
    expires_at: Mapped[date] = mapped_column(Date, nullable=False)
    doc_s3_key: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[MfrFormulationStatusEnum] = mapped_column(
        SAEnum(MfrFormulationStatusEnum, name="mfr_formulation_status_enum", create_type=False),
        nullable=False, default=MfrFormulationStatusEnum.PENDING,
        server_default=MfrFormulationStatusEnum.PENDING.value,
    )
    reviewed_by: Mapped[str | None] = mapped_column(
        String(50), ForeignKey("node_registry.node_id", ondelete="SET NULL"), nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    review_notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    firm: Mapped["NodeRegistry"] = relationship("NodeRegistry", foreign_keys=[node_id])  # noqa: F821
    drugs: Mapped[list["OfficialOrderDrug"]] = relationship(
        "OfficialOrderDrug", back_populates="order", cascade="all, delete-orphan", lazy="selectin",
    )


class OfficialOrderDrug(Base):
    __tablename__ = "official_order_drug"
    __table_args__ = (UniqueConstraint("order_id", "drug_code", name="uq_official_order_drug"),)

    order_drug_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    order_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("official_order.order_id", ondelete="CASCADE"), nullable=False, index=True,
    )
    drug_code: Mapped[str] = mapped_column(
        String(20), ForeignKey("product_master.drug_code", ondelete="RESTRICT"), nullable=False, index=True,
    )

    order: Mapped[OfficialOrder] = relationship("OfficialOrder", back_populates="drugs")
    drug: Mapped["ProductMaster"] = relationship("ProductMaster", foreign_keys=[drug_code])  # noqa: F821
