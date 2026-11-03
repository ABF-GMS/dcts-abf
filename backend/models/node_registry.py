from datetime import date, datetime
from typing import Optional

from sqlalchemy import Boolean, Date, DateTime, Enum as SAEnum, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import (
    DocVerificationStatusEnum,
    GstinVerificationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
)


class NodeRegistry(Base, TimestampMixin):
    __tablename__ = "node_registry"

    # ── Identity ─────────────────────────────────────────────
    # Internal ULID — opaque, never shown to the firm.
    node_id: Mapped[str] = mapped_column(String(50), primary_key=True)

    # UFID — public-facing ID, format MFR-YYYYMMDD-XXXXX.
    # Generated at approval time, not at registration.
    ufid: Mapped[Optional[str]] = mapped_column(String(20), unique=True, nullable=True)

    node_type: Mapped[NodeTypeEnum] = mapped_column(
        SAEnum(NodeTypeEnum, name="node_type_enum"), nullable=False
    )
    status: Mapped[NodeStatusEnum] = mapped_column(
        SAEnum(NodeStatusEnum, name="node_status_enum"),
        nullable=False,
        default=NodeStatusEnum.PENDING,
        server_default=NodeStatusEnum.PENDING.value,
    )

    # ── Cognito ──────────────────────────────────────────────
    cognito_sub: Mapped[Optional[str]] = mapped_column(
        String(255), unique=True, nullable=True
    )

    # ── License ──────────────────────────────────────────────
    license_no: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    license_authority: Mapped[str] = mapped_column(String(100), nullable=False)
    license_validity: Mapped[date] = mapped_column(Date, nullable=False)
    # CIN — 21-char Company Identification Number from MCA.
    # Required for MANUFACTURER / WHOLESALER / CF_AGENT (always companies).
    # Optional for RETAILER / HOSPITAL (can be LLPs / proprietorships).
    cin: Mapped[Optional[str]] = mapped_column(String(21), nullable=True)
    # GSTIN is mandatory for trade firms (MFR/C&F/Wholesaler/Retailer) but
    # optional for HOSPITAL / DE_ADDICTION_CENTER, which are frequently
    # GST-exempt healthcare establishments. Enforcement of the per-type rule
    # lives in the registration schema; the column itself is nullable-tolerant.
    gstin: Mapped[Optional[str]] = mapped_column(String(15), nullable=True)

    # ── Verification status (filled async after registration) ────────────────
    gstin_verification_status: Mapped[GstinVerificationStatusEnum] = mapped_column(
        SAEnum(GstinVerificationStatusEnum, name="gstin_verification_status_enum"),
        nullable=False,
        default=GstinVerificationStatusEnum.PENDING,
        server_default=GstinVerificationStatusEnum.PENDING.value,
    )
    gstin_verification_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    drug_license_verification_status: Mapped[DocVerificationStatusEnum] = mapped_column(
        SAEnum(DocVerificationStatusEnum, name="doc_verification_status_enum"),
        nullable=False,
        default=DocVerificationStatusEnum.PENDING,
        server_default=DocVerificationStatusEnum.PENDING.value,
    )
    gst_cert_verification_status: Mapped[DocVerificationStatusEnum] = mapped_column(
        SAEnum(DocVerificationStatusEnum, name="doc_verification_status_enum"),
        nullable=False,
        default=DocVerificationStatusEnum.PENDING,
        server_default=DocVerificationStatusEnum.PENDING.value,
    )

    # ── Firm identity ─────────────────────────────────────────
    trade_name: Mapped[str] = mapped_column(String(255), nullable=False)
    legal_name: Mapped[str] = mapped_column(String(255), nullable=False)

    # ── Address ──────────────────────────────────────────────
    address: Mapped[str] = mapped_column(Text, nullable=False)
    # `district` is the denormalised human-readable name kept for legacy
    # queries and display. `district_id` is the FK used for routing
    # (one-inspector-per-district). On writes both must be set together —
    # see firm_service / inspector_service.
    district: Mapped[str] = mapped_column(String(100), nullable=False)
    district_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("geography_district.district_id", ondelete="RESTRICT"),
        nullable=False,
    )
    state: Mapped[str] = mapped_column(
        String(100), nullable=False, default="Punjab", server_default="Punjab"
    )
    pincode: Mapped[str] = mapped_column(String(10), nullable=False)
    police_station: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    # ── Authorised contact ────────────────────────────────────
    contact_name: Mapped[str] = mapped_column(String(255), nullable=False)
    contact_phone: Mapped[str] = mapped_column(String(15), nullable=False)
    contact_email: Mapped[str] = mapped_column(String(255), nullable=False)

    # ── Documents ────────────────────────────────────────────
    drug_license_doc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    gst_cert_doc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # CIN (Certificate of Incorporation) PDF — required for company-type firms.
    # Nullable so legacy rows stay valid; enforcement happens in the registration
    # schema for new sign-ups.
    cin_doc_s3_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Created-by (manufacturer-initiated C&F agent creation) ───
    # NULL for self-registered and inspector-created firms.
    created_by_node_id: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="SET NULL"),
        nullable=True,
    )

    # ── Out-of-state manufacturer entered by a C&F agent ──────
    # Punjab's stock starts at its C&F agents, so a C&F may record the
    # out-of-state manufacturer it receives from. Such a row has no Cognito
    # account (it cannot sign in), always sits outside Punjab, and carries
    # created_by_node_id = the C&F that entered it. It exists so batches,
    # molecule approvals and reports can hang off a real manufacturer node.
    is_external_manufacturer: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false",
    )

    # ── Approval trail ────────────────────────────────────────
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Relationships ─────────────────────────────────────────
    district_ref: Mapped["GeographyDistrict"] = relationship(  # noqa: F821
        "GeographyDistrict",
        foreign_keys=[district_id],
        lazy="select",
    )

    approver: Mapped[Optional["NodeRegistry"]] = relationship(
        "NodeRegistry",
        foreign_keys=[approved_by],
        remote_side="NodeRegistry.node_id",
    )
    creator: Mapped[Optional["NodeRegistry"]] = relationship(
        "NodeRegistry",
        foreign_keys=[created_by_node_id],
        remote_side="NodeRegistry.node_id",
        back_populates="created_cf_agents",
    )
    created_cf_agents: Mapped[list["NodeRegistry"]] = relationship(
        "NodeRegistry",
        foreign_keys="NodeRegistry.created_by_node_id",
        back_populates="creator",
    )
    batches: Mapped[list["BatchRegistry"]] = relationship(
        "BatchRegistry", back_populates="manufacturer", lazy="select"
    )
    outbound_transactions: Mapped[list["TransactionLog"]] = relationship(
        "TransactionLog",
        foreign_keys="TransactionLog.from_node_id",
        back_populates="from_node",
        lazy="select",
    )
    inbound_transactions: Mapped[list["TransactionLog"]] = relationship(
        "TransactionLog",
        foreign_keys="TransactionLog.to_node_id",
        back_populates="to_node",
        lazy="select",
    )
    stock_ledger: Mapped[list["StockLedger"]] = relationship(
        "StockLedger", back_populates="node", lazy="select"
    )
    additional_licenses: Mapped[list["FirmLicense"]] = relationship(
        "FirmLicense",
        back_populates="node",
        cascade="all, delete-orphan",
        lazy="select",
    )
    premise_photos: Mapped[list["FirmPremisePhoto"]] = relationship(
        "FirmPremisePhoto",
        back_populates="node",
        cascade="all, delete-orphan",
        lazy="select",
    )
    destruction_requests: Mapped[list["StockDestruction"]] = relationship(
        "StockDestruction",
        foreign_keys="StockDestruction.node_id",
        back_populates="node",
        lazy="select",
    )
