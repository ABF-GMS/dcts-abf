from typing import Optional
from datetime import datetime
from sqlalchemy import (
    String, Text, Enum as SAEnum,
    DateTime, Boolean, ForeignKey
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base, TimestampMixin
from .enums import NodeTypeEnum, NodeStatusEnum


class NodeRegistry(Base, TimestampMixin):
    """
    Every entity in the supply chain — manufacturer, C&F agent,
    inspector, admin — is a node. This is the master identity table.

    A node IS the user. Cognito handles authentication.
    cognito_sub links the Cognito JWT identity to this record.

    No transaction can be logged unless status = APPROVED.
    """
    __tablename__ = "node_registry"

    # ── Identity ────────────────────────────────────────────
    # UFID: system-generated, format MFR-YYYYMMDD-XXXXX
    # Set at application layer during approval, not at insert.
    node_id: Mapped[str] = mapped_column(
        String(50), primary_key=True
    )

    node_type: Mapped[NodeTypeEnum] = mapped_column(
        SAEnum(NodeTypeEnum, name="node_type_enum"),
        nullable=False,
    )

    status: Mapped[NodeStatusEnum] = mapped_column(
        SAEnum(NodeStatusEnum, name="node_status_enum"),
        nullable=False,
        default=NodeStatusEnum.PENDING,
        server_default=NodeStatusEnum.PENDING.value,
    )

    # ── Cognito ─────────────────────────────────────────────
    # Populated after the firm is approved and a Cognito user is created.
    # JWT sub claim is matched against this on every request.
    cognito_sub: Mapped[Optional[str]] = mapped_column(
        String(255), unique=True, nullable=True
    )

    # ── License & Registration ───────────────────────────────
    license_no: Mapped[str] = mapped_column(
        String(100), unique=True, nullable=False
    )
    xln_id: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )
    gstin: Mapped[Optional[str]] = mapped_column(
        String(15), nullable=True
    )

    # ── Firm Identity ────────────────────────────────────────
    trade_name: Mapped[str] = mapped_column(String(255), nullable=False)
    legal_name: Mapped[str] = mapped_column(String(255), nullable=False)

    # ── Address ──────────────────────────────────────────────
    address: Mapped[str] = mapped_column(Text, nullable=False)
    district: Mapped[str] = mapped_column(String(100), nullable=False)
    state: Mapped[str] = mapped_column(
        String(100), nullable=False, default="Punjab", server_default="Punjab"
    )
    pincode: Mapped[str] = mapped_column(String(10), nullable=False)
    police_station: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )

    # ── Authorized Contact ───────────────────────────────────
    contact_name: Mapped[str] = mapped_column(String(255), nullable=False)
    contact_phone: Mapped[str] = mapped_column(String(15), nullable=False)
    contact_email: Mapped[str] = mapped_column(String(255), nullable=False)

    # ── Document Uploads ─────────────────────────────────────
    # For MVP: local file path. Production: S3 key.
    drug_license_doc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    gst_cert_doc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Approval Trail ───────────────────────────────────────
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # ── Relationships ────────────────────────────────────────
    approver: Mapped[Optional["NodeRegistry"]] = relationship(
        "NodeRegistry",
        foreign_keys=[approved_by],
        remote_side="NodeRegistry.node_id",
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
