"""
A prescription presented at a dispensing counter.

One row per distinct piece of paper, shared across every firm — a patient
taking the same prescription to two pharmacies must be caught, so identity is
global rather than scoped to the firm that first saw it.

Nothing legible about the patient is kept. The name, the doctor and the drugs
are read from the image, used to build digests, shown to the pharmacist for
that one dispense, and never written down. The image itself is not kept either:
it is fetched for the reading and deleted afterwards. What survives is this
row, its match digests, and the record of what was dispensed against it.

Two things identify a prescription:

  * `sha256` — the exact file, which also keys the stored reading so the same
    upload is never sent to the model twice.
  * `prescription_match_key` — a digest per three-field combination of patient,
    date, drugs and doctor. Three of the four agreeing is a match, which is an
    equality lookup rather than a scan because every combination is stored.

A DISPENSED stamp is the second, independent signal: it says the page was
filled elsewhere, whatever the digests say.
"""
from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    Boolean, CheckConstraint, Date, DateTime, Enum as SAEnum, ForeignKey,
    Index, Integer, Numeric, String, UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, TimestampMixin
from .enums import PrescriptionAnalysisStatusEnum, PrescriptionDateSourceEnum


class Prescription(Base, TimestampMixin):
    __tablename__ = "prescription"

    __table_args__ = (
        # The same file is always the same prescription.
        UniqueConstraint("sha256", name="uq_prescription_sha256"),
        CheckConstraint("use_count >= 0", name="chk_prescription_use_count"),
        # A prescription that has been dispensed must say when it first was.
        CheckConstraint(
            "use_count = 0 OR first_used_at IS NOT NULL",
            name="chk_prescription_first_use",
        ),
    )

    prescription_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    # ── Identity ─────────────────────────────────────────────────────────
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)

    # ── What the reading achieved ────────────────────────────────────────
    analysis_status: Mapped[PrescriptionAnalysisStatusEnum] = mapped_column(
        SAEnum(PrescriptionAnalysisStatusEnum, name="prescription_analysis_status_enum"),
        nullable=False,
        default=PrescriptionAnalysisStatusEnum.SKIPPED,
    )
    # False when the upload turns out to be a pharmacy invoice, a discharge
    # summary or anything else that is not a prescription.
    is_prescription: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    # How well it read, which drives the warnings. Says nothing about who the
    # patient is, so it is safe to keep.
    legibility: Mapped[Optional[str]] = mapped_column(String(10), nullable=True)
    confidence: Mapped[Optional[float]] = mapped_column(Numeric(3, 2), nullable=True)
    model: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    analysed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )

    # ── The date the rules run on ────────────────────────────────────────
    # Kept in the clear: expiry is date arithmetic, and a date on its own
    # identifies nobody.
    prescription_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    date_source: Mapped[Optional[PrescriptionDateSourceEnum]] = mapped_column(
        SAEnum(PrescriptionDateSourceEnum, name="prescription_date_source_enum"),
        nullable=True,
    )
    # A date found in the page text when the model would not return one. Held
    # separately from `prescription_date` because it is a suggestion, not a
    # reading: the rules never run on it and it is not part of any digest
    # until a pharmacist has confirmed it against the paper, at which point it
    # becomes `prescription_date` with source OCR_SCANNED. Stored rather than
    # kept for the request because the save path reads the prescription back
    # from this row without re-reading the image.
    date_candidate: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # ── Already-dispensed marker ─────────────────────────────────────────
    dispensed_stamp_detected: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false",
    )
    # Identifies which dispensing the stamp recorded, without keeping the
    # pharmacy's name. Many prescriptions sharing one digest means a pad
    # stamped in bulk.
    stamp_digest: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True, index=True,
    )
    dispensed_stamp_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # ── Usage, denormalised for the re-use window ────────────────────────
    use_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    first_used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )
    last_used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )

    # ── Provenance ───────────────────────────────────────────────────────
    first_seen_by_node_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )

    match_keys: Mapped[list["PrescriptionMatchKey"]] = relationship(
        "PrescriptionMatchKey", back_populates="prescription",
        cascade="all, delete-orphan", lazy="select",
    )
    uses: Mapped[list["PrescriptionUse"]] = relationship(
        "PrescriptionUse", back_populates="prescription", lazy="select",
    )
    sales: Mapped[list["CustomerSale"]] = relationship(  # noqa: F821
        "CustomerSale", back_populates="prescription", lazy="select",
    )


class PrescriptionMatchKey(Base, TimestampMixin):
    """One digest per three-field combination of patient, date, drugs, doctor.

    Storing all four combinations is what makes "three of the four agree" a
    single indexed lookup. A combination is absent when any of its three parts
    could not be read — a blank in a digest would make every unreadable
    prescription match every other one.
    """

    __tablename__ = "prescription_match_key"
    __table_args__ = (
        UniqueConstraint("prescription_id", "kind", name="uq_match_key_kind"),
        Index("ix_match_key_digest", "digest"),
    )

    match_key_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    prescription_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("prescription.prescription_id", ondelete="CASCADE"),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(
        String(32), nullable=False,
        doc="Which three fields this digest covers, e.g. PATIENT_DATE_DOCTOR",
    )
    digest: Mapped[str] = mapped_column(String(64), nullable=False)

    prescription: Mapped["Prescription"] = relationship(
        "Prescription", back_populates="match_keys",
    )


class PrescriptionUse(Base, TimestampMixin):
    """One row per drug dispensed against a prescription.

    Per drug rather than per prescription, because a second dispense of a
    *different* molecule is ordinary practice — the doctor wrote two things, or
    one pharmacy stocked only part of the order. Only a repeat of the same
    `drug_code` inside the re-use window is a duplicate.
    """

    __tablename__ = "prescription_use"
    __table_args__ = (
        Index("ix_prescription_use_lookup", "prescription_id", "drug_code"),
    )

    use_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    prescription_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("prescription.prescription_id", ondelete="RESTRICT"),
        nullable=False,
    )
    drug_code: Mapped[str] = mapped_column(
        String(20), ForeignKey("product_master.drug_code"), nullable=False,
    )
    dispensed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False,
    )
    dispensing_node_id: Mapped[str] = mapped_column(
        String(50), ForeignKey("node_registry.node_id", ondelete="RESTRICT"),
        nullable=False,
    )
    sale_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    prescription: Mapped["Prescription"] = relationship(
        "Prescription", back_populates="uses",
    )


class PrescriptionValidityRule(Base, TimestampMixin):
    """How long a prescription stays valid, per drug schedule.

    The regulator's instruction is 30 days; whether that should differ by
    schedule was left open, so it is configurable per class rather than fixed
    in code. Mirrors the admin-managed excess_stock_cap table.
    """

    __tablename__ = "prescription_validity_rule"
    __table_args__ = (
        CheckConstraint("valid_days > 0", name="chk_prescription_valid_days"),
        CheckConstraint("reuse_gap_days >= 0", name="chk_prescription_reuse_gap"),
    )

    schedule_class: Mapped[str] = mapped_column(String(5), primary_key=True)
    valid_days: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="30",
        doc="Days from the prescription date during which it may be dispensed",
    )
    reuse_gap_days: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="15",
        doc="Minimum days between two dispenses of one drug on this prescription",
    )
