from typing import Optional
from datetime import date
from sqlalchemy import String, Integer, Date, ForeignKey, CheckConstraint, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .base import Base, TimestampMixin


class BatchRegistry(Base, TimestampMixin):
    """
    Every batch manufactured by a MANUFACTURER node.

    A batch = one production run of a specific drug.
    All transactions reference batch_id — this is the unit of tracking.

    Key constraints enforced at DB level:
    - expiry_date must be after mfg_date
    - qty_released + qty_destroyed cannot exceed qty_produced
    - Same manufacturer cannot register duplicate batch_no for same drug
    """
    __tablename__ = "batch_registry"

    __table_args__ = (
        # Cannot release + destroy more than was produced
        CheckConstraint(
            "qty_released + qty_destroyed <= qty_produced",
            name="chk_batch_qty"
        ),
        # Expiry must be after manufacture
        CheckConstraint(
            "expiry_date > mfg_date",
            name="chk_batch_dates"
        ),
        # A pack must contain at least one unit
        CheckConstraint(
            "pack_size > 0",
            name="chk_batch_pack_size"
        ),
        # One manufacturer cannot register same batch_no for same drug twice
        UniqueConstraint("manufacturer_id", "batch_no", name="uq_batch_manufacturer_batchno"),
    )

    batch_id: Mapped[str] = mapped_column(
        String(36), primary_key=True   # UUID stored as string for consistency
    )

    # Which manufacturer created this batch
    manufacturer_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )

    # The MFR's registered (active) formulation this batch was produced under.
    # The drug_code column below is denormalised from formulation for fast
    # molecule-level analytics; the FK on drug_code → product_master is dropped
    # in the migration (formulation already carries that FK).
    mfr_formulation_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("manufacturer_formulation.formulation_id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    drug_code: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        index=True,
    )

    # Manufacturer's own batch number (not our UUID — their internal reference)
    batch_no: Mapped[str] = mapped_column(String(100), nullable=False)
    brand_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    mfg_date: Mapped[date] = mapped_column(Date, nullable=False)
    expiry_date: Mapped[date] = mapped_column(Date, nullable=False)

    # Atomic units per pack. The unit of trade — every movement of this batch
    # happens in whole packs, so all qty_* values are multiples of pack_size.
    pack_size: Mapped[int] = mapped_column(Integer, nullable=False)

    qty_produced: Mapped[int] = mapped_column(Integer, nullable=False)
    qty_released: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    qty_destroyed: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    # ── Relationships ────────────────────────────────────────
    manufacturer: Mapped["NodeRegistry"] = relationship(
        "NodeRegistry", back_populates="batches"
    )
    drug: Mapped["ProductMaster"] = relationship(
        "ProductMaster",
        primaryjoin="ProductMaster.drug_code == foreign(BatchRegistry.drug_code)",
        viewonly=True,
        lazy="select",
    )
    formulation: Mapped["ManufacturerFormulation"] = relationship(
        "ManufacturerFormulation", back_populates="batches"
    )
    transactions: Mapped[list["TransactionLog"]] = relationship(
        "TransactionLog", back_populates="batch", lazy="select"
    )
    stock_ledger_entries: Mapped[list["StockLedger"]] = relationship(
        "StockLedger", back_populates="batch", lazy="select"
    )
