from datetime import date, datetime
from typing import Optional

from sqlalchemy import Date, DateTime, ForeignKey, String, Text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base
from .enums import LicenseRenewalStatusEnum


class LicenseRenewalRequest(Base):
    """
    Firm-submitted drug-license renewal. Admin reviews and either approves
    (node_registry license_no/authority/validity/doc are updated, doc verification
    reset to PENDING) or rejects (firm may submit a new request).

    The table doubles as the audit trail: each row snapshots the pre-renewal
    license fields so history is queryable per firm.
    """
    __tablename__ = "license_renewal_request"

    renewal_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )

    # ── Submitted values ──────────────────────────────────────────────────
    new_license_no: Mapped[str] = mapped_column(String(100), nullable=False)
    new_license_authority: Mapped[str] = mapped_column(String(255), nullable=False)
    new_license_validity: Mapped[date] = mapped_column(Date, nullable=False)
    new_doc_s3_key: Mapped[str] = mapped_column(Text, nullable=False)

    # ── Snapshot of prior values (history) ────────────────────────────────
    old_license_no: Mapped[str] = mapped_column(String(100), nullable=False)
    old_license_authority: Mapped[str] = mapped_column(String(255), nullable=False)
    old_license_validity: Mapped[date] = mapped_column(Date, nullable=False)
    old_doc_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Workflow ──────────────────────────────────────────────────────────
    status: Mapped[LicenseRenewalStatusEnum] = mapped_column(
        SAEnum(LicenseRenewalStatusEnum, name="license_renewal_status_enum"),
        nullable=False,
        default=LicenseRenewalStatusEnum.PENDING,
        server_default="PENDING",
    )

    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    submitted_ip: Mapped[str] = mapped_column(String(45), nullable=False)

    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=True,
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    review_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Relationships ─────────────────────────────────────────────────────
    node: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry",
        foreign_keys=[node_id],
        primaryjoin="LicenseRenewalRequest.node_id == NodeRegistry.node_id",
        lazy="select",
    )
    reviewer: Mapped[Optional["NodeRegistry"]] = relationship(
        "NodeRegistry",
        foreign_keys=[reviewed_by],
        primaryjoin="LicenseRenewalRequest.reviewed_by == NodeRegistry.node_id",
        lazy="select",
    )
