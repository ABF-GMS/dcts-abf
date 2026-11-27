"""
Pydantic schemas for the inventory flow:
  • Batch registration (Manufacturer)
  • Outward dispatch (Manufacturer → C&F)
  • Acknowledgement (accept / reject by receiver, cancel by sender)
  • Returns (C&F → Manufacturer, two-phase)
  • Stock ledger view
  • Transaction listing
"""
from datetime import date, datetime
from typing import ClassVar, Literal, Optional

from pydantic import BaseModel, Field, model_validator

from models.enums import (
    AckReasonCodeEnum,
    DestructionStatusEnum,
    NodeTypeEnum,
    PaymentModeEnum,
    PrescriptionAnalysisStatusEnum,
    PrescriptionDateSourceEnum,
    ReturnReasonCodeEnum,
    ScheduleClassEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)


# ── Batch ────────────────────────────────────────────────────────────────────

class BatchRegisterRequest(BaseModel):
    """Manufacturer creates a new production batch.

    Phase 3.1: the batch references one of the MFR's SKUs (dosage + strength
    variant under an ACTIVE molecule approval). The molecule, XLN ID and
    regulatory document are derived server-side via SKU → approval.

    Quantity is expressed as packs: pack_size units per pack, num_packs packs.
    The atomic total qty_produced is derived as pack_size * num_packs.
    """
    mfr_sku_id: str = Field(
        min_length=1, max_length=36,
        description="sku_id from /v1/firms/me/molecule-approvals/active-skus",
    )
    mfr_node_id: Optional[str] = Field(
        default=None, max_length=50,
        description=(
            "Only for a C&F agent registering inventory on behalf of an "
            "out-of-state manufacturer it recorded. Manufacturers leave this "
            "unset — the batch is always their own."
        ),
    )
    batch_no: str = Field(min_length=1, max_length=100,
                          description="Manufacturer's internal batch number")
    brand_name: Optional[str] = Field(default=None, max_length=255)
    mfg_date: date
    expiry_date: date
    pack_size: int = Field(gt=0, description="Atomic units (tablets / vials) per pack")
    num_packs: int = Field(gt=0, description="Number of packs produced")

    @model_validator(mode="after")
    def _expiry_after_mfg(self) -> "BatchRegisterRequest":
        if self.expiry_date <= self.mfg_date:
            raise ValueError("The expiry date must be after the manufacture date.")
        return self


class BatchResponse(BaseModel):
    batch_id: str
    manufacturer_id: str
    drug_code: str
    drug_generic_name: Optional[str] = None
    drug_schedule: Optional[ScheduleClassEnum] = None
    batch_no: str
    brand_name: Optional[str]
    mfg_date: date
    expiry_date: date
    pack_size: int = Field(description="Atomic units per pack")
    qty_produced: int
    qty_released: int
    qty_destroyed: int
    qty_in_hand: int = Field(description="Current units still on the manufacturer's ledger")
    is_expired: bool
    created_at: datetime

    model_config = {"from_attributes": True}


# ── Payment ──────────────────────────────────────────────────────────────────

class PaymentDetailsMixin(BaseModel):
    """Payment block shared by dispatch and return requests.

    A cheque payment must carry the cheque number and a photo of the cheque;
    every other mode must carry neither. `_require_cheque_image` is relaxed on
    the preview variants, where documents have not been uploaded yet.
    """
    _require_cheque_image: ClassVar[bool] = True

    payment_mode: PaymentModeEnum
    payment_reference: str = Field(min_length=2, max_length=150)
    payment_proof_s3_key: str = Field(description="S3 key of the uploaded payment proof")
    cheque_no: Optional[str] = Field(
        default=None, max_length=50,
        description="Cheque number — required when payment_mode is CHEQUE",
    )
    cheque_image_s3_key: Optional[str] = Field(
        default=None,
        description="S3 key of the cheque photo — required when payment_mode is CHEQUE",
    )

    @model_validator(mode="after")
    def _cheque_details_match_mode(self):
        is_cheque = self.payment_mode == PaymentModeEnum.CHEQUE
        if is_cheque:
            if not (self.cheque_no or "").strip():
                raise ValueError("Cheque number is required when paying by cheque.")
            if self._require_cheque_image and not self.cheque_image_s3_key:
                raise ValueError("A photo of the cheque is required when paying by cheque.")
        else:
            if self.cheque_no or self.cheque_image_s3_key:
                raise ValueError(
                    "Cheque number and cheque photo apply only to a cheque payment."
                )
        return self


# ── Outward dispatch ─────────────────────────────────────────────────────────

class OutwardDispatchRequest(PaymentDetailsMixin):
    """Manufacturer sends a batch (or part of it) to a C&F agent.

    Quantity is in whole packs — the atomic qty is num_packs * batch.pack_size.
    """
    to_ufid: str = Field(
        description="UFID of the destination C&F agent",
        min_length=3, max_length=50,
    )
    batch_id: str = Field(min_length=1, max_length=36)
    num_packs: int = Field(gt=0, description="Number of packs to dispatch")
    invoice_no: str = Field(min_length=1, max_length=100)
    invoice_date: date
    challan_ref: Optional[str] = Field(default=None, max_length=100)
    vehicle_no: str = Field(min_length=1, max_length=30)
    logistics_partner: str = Field(min_length=1, max_length=150)
    logistics_phone: Optional[str] = Field(default=None, max_length=20)
    reason_note: Optional[str] = Field(default=None, max_length=2000)

    invoice_doc_s3_key: str = Field(
        description="S3 key of the uploaded invoice PDF (required)"
    )
    eway_bill_s3_key: Optional[str] = Field(
        default=None,
        description="S3 key of the uploaded e-way bill PDF (optional for sub-₹50k shipments)",
    )


# ── Customer sale (retailer → walk-in consumer, terminal) ────────────────────

class CustomerSaleRequest(BaseModel):
    """A retailer sells stock to an end consumer who has no UFID.

    Terminal and single-phase: the retailer's ledger is decremented immediately
    and there is no acknowledgement. Quantity is in whole packs — the atomic qty
    is num_packs * batch.pack_size.
    """
    batch_id: str = Field(min_length=1, max_length=36)
    units_dispensed: int = Field(gt=0, description="Individual units dispensed from held stock")
    customer_name: str = Field(min_length=2, max_length=255, description="Patient name")
    patient_mobile: Optional[str] = Field(default=None, max_length=20)
    patient_aadhaar: Optional[str] = Field(default=None, max_length=20)
    prescriber_name: str = Field(min_length=2, max_length=255)
    prescriber_registration_no: str = Field(min_length=2, max_length=100)
    prescription_doc_s3_key: str = Field(min_length=1, max_length=500)
    prescription_date: Optional[date] = Field(
        default=None,
        description=(
            "The date written on the prescription. Only needed when it could not "
            "be read off the image, or to correct what was read."
        ),
    )
    invoice_no: str = Field(min_length=1, max_length=100)
    invoice_date: date


class CustomerSaleResponse(BaseModel):
    sale_id: str
    retailer_node_id: str
    batch_id: str
    batch_no: Optional[str] = None
    drug_code: str
    drug_generic_name: Optional[str] = None
    qty: int = Field(description="Atomic units sold (num_packs * pack_size)")
    customer_name: str
    patient_mobile_masked: Optional[str] = None
    patient_aadhaar_masked: Optional[str] = None
    prescriber_name: str
    prescriber_registration_no: str
    prescription_doc_s3_key: Optional[str] = None
    invoice_no: str
    invoice_date: date
    sold_at: datetime

    model_config = {"from_attributes": True}


# ── Returns ──────────────────────────────────────────────────────────────────

class ReturnInitiateRequest(PaymentDetailsMixin):
    """C&F sends stock back to the manufacturer (full or partial).

    Quantity is in whole packs — the atomic qty is num_packs * batch.pack_size.
    """
    to_ufid: str = Field(
        description="UFID of the manufacturer to return to",
        min_length=3, max_length=50,
    )
    batch_id: str = Field(min_length=1, max_length=36)
    num_packs: int = Field(gt=0, description="Number of packs being returned")
    invoice_no: str = Field(min_length=1, max_length=100,
                            description="Return-document reference (debit note / return invoice)")
    invoice_date: date
    vehicle_no: str = Field(min_length=1, max_length=30)
    logistics_partner: str = Field(min_length=1, max_length=150)
    logistics_phone: Optional[str] = Field(default=None, max_length=20)
    return_reason_code: ReturnReasonCodeEnum
    reason_note: Optional[str] = Field(default=None, max_length=2000)
    original_txn_id: Optional[str] = Field(
        default=None, max_length=36,
        description="Optional reference to a specific outward txn being returned against",
    )


# ── Preflight (preview) ──────────────────────────────────────────────────────
#
# The validate endpoints accept the same bodies as the real save, except that
# document S3 keys are optional: files are only uploaded once the user confirms.

class OutwardDispatchPreviewRequest(OutwardDispatchRequest):
    _require_cheque_image: ClassVar[bool] = False

    invoice_doc_s3_key: Optional[str] = None
    payment_proof_s3_key: Optional[str] = None


class ReturnPreviewRequest(ReturnInitiateRequest):
    _require_cheque_image: ClassVar[bool] = False

    payment_proof_s3_key: Optional[str] = None


class CustomerSalePreviewRequest(CustomerSaleRequest):
    prescription_doc_s3_key: Optional[str] = None


class PreflightIssue(BaseModel):
    """One blocking error or non-blocking warning found by a preflight check."""
    code: str
    message: str
    field: Optional[str] = None
    params: dict[str, str | int | float] = Field(default_factory=dict)


class PartySummary(BaseModel):
    node_id: str
    ufid: Optional[str] = None
    trade_name: str
    node_type: NodeTypeEnum
    district: Optional[str] = None


class BatchSnapshot(BaseModel):
    batch_id: str
    batch_no: str
    drug_code: str
    drug_generic_name: Optional[str] = None
    drug_schedule: Optional[ScheduleClassEnum] = None
    expiry_date: date
    pack_size: int


class BatchPreviewSummary(BaseModel):
    manufacturer_name: Optional[str] = None
    manufacturer_state: Optional[str] = None
    drug_code: Optional[str] = None
    drug_generic_name: Optional[str] = None
    drug_schedule: Optional[ScheduleClassEnum] = None
    dosage_form: Optional[str] = None
    strength: Optional[str] = None
    xln_id: Optional[str] = None
    batch_no: str
    brand_name: Optional[str] = None
    mfg_date: date
    expiry_date: date
    pack_size: int
    num_packs: int
    qty_units: int
    shelf_life_days: int


class TransferPreviewSummary(BaseModel):
    """Summary for a dispatch (SALE) or return — both are transit transactions."""
    txn_type: TxnTypeEnum
    sender: PartySummary
    receiver: Optional[PartySummary] = None
    batch: Optional[BatchSnapshot] = None
    num_packs: int
    qty_units: Optional[int] = None
    qty_in_hand_before: Optional[int] = None
    qty_in_hand_after: Optional[int] = None


class PrescriptionSnapshot(BaseModel):
    """What was read off the prescription, for the pharmacist to check against
    the paper in front of them before the sale is saved.

    The names and the drug list are this request's reading of the image. They
    are shown here and nowhere else: the stored prescription keeps only
    digests, so these values exist for the length of the preview and are then
    gone.
    """
    prescription_id: str
    analysis_status: PrescriptionAnalysisStatusEnum
    is_prescription: Optional[bool] = None
    #: False when this prescription was already on record, so it was not read
    #: again. The names below are then absent because they are never stored,
    #: which is a different thing from their having been unreadable.
    reading_available: bool = False
    patient_name: Optional[str] = None
    prescriber_name: Optional[str] = None
    clinic: Optional[str] = None
    prescription_date: Optional[date] = None
    #: What was read where a date was expected, when it could not be
    #: interpreted. Lets the preview distinguish a page with no date from one
    #: whose date defeated us. Transient like the names above: never stored.
    prescription_date_text: Optional[str] = None
    #: A date found in the page text when none was read. Shown for the
    #: pharmacist to confirm against the paper; it is not the prescription's
    #: date until they do. Read from the stored row, so it survives a repeat
    #: presentation where the reading above is absent.
    date_candidate: Optional[date] = None
    date_source: Optional[PrescriptionDateSourceEnum] = None
    drugs: list[str] = Field(default_factory=list)
    legibility: Optional[str] = None
    confidence: Optional[float] = None
    dispensed_stamp_detected: bool = False
    valid_days: int
    valid_until: Optional[date] = None
    use_count: int = 0
    last_used_at: Optional[datetime] = None
    #: Other prescriptions on record whose details match this one.
    matching_prescriptions: int = 0


class DispensePreviewSummary(BaseModel):
    dispenser: PartySummary
    batch: Optional[BatchSnapshot] = None
    units_dispensed: int
    qty_in_hand_before: Optional[int] = None
    qty_in_hand_after: Optional[int] = None
    prescription: Optional[PrescriptionSnapshot] = None


class BatchPreflightResponse(BaseModel):
    ok: bool
    errors: list[PreflightIssue]
    warnings: list[PreflightIssue]
    summary: BatchPreviewSummary


class TransferPreflightResponse(BaseModel):
    ok: bool
    errors: list[PreflightIssue]
    warnings: list[PreflightIssue]
    summary: TransferPreviewSummary


class DispensePreflightResponse(BaseModel):
    ok: bool
    errors: list[PreflightIssue]
    warnings: list[PreflightIssue]
    summary: DispensePreviewSummary


# ── Acknowledgement (receiver-side: accept / reject; sender-side: cancel) ────

class AcceptRequest(BaseModel):
    """Receiver confirms they got the goods. No reason needed."""
    note: Optional[str] = Field(default=None, max_length=2000)


class RejectRequest(BaseModel):
    """Receiver refuses the shipment. Reason code required."""
    reason_code: AckReasonCodeEnum
    note: Optional[str] = Field(default=None, max_length=2000)


class CancelRequest(BaseModel):
    """Sender retracts a shipment before the receiver has acted."""
    reason_code: AckReasonCodeEnum
    note: Optional[str] = Field(default=None, max_length=2000)


# ── Acknowledgement view ─────────────────────────────────────────────────────

class AcknowledgementResponse(BaseModel):
    ack_id: str
    txn_id: str
    new_status: TxnStatusEnum
    acted_by_node_id: str
    acted_by_ufid: Optional[str] = None
    acted_at: datetime
    reason_code: Optional[AckReasonCodeEnum]
    reason_note: Optional[str]

    model_config = {"from_attributes": True}


# ── Transaction view ─────────────────────────────────────────────────────────

class TransactionResponse(BaseModel):
    txn_id: str
    txn_type: TxnTypeEnum
    status: TxnStatusEnum

    from_node_id: str
    from_ufid: Optional[str] = None
    from_trade_name: Optional[str] = None

    to_node_id: str
    to_ufid: Optional[str] = None
    to_trade_name: Optional[str] = None

    batch_id: str
    batch_no: Optional[str] = None
    pack_size: Optional[int] = Field(default=None, description="Atomic units per pack of this batch")
    drug_code: str
    drug_generic_name: Optional[str] = None

    qty: int = Field(description="Atomic units moved (num_packs * pack_size)")
    invoice_no: str
    invoice_date: date
    challan_ref: Optional[str]
    vehicle_no: Optional[str] = None
    logistics_partner: Optional[str] = None
    logistics_phone: Optional[str] = None
    invoice_doc_s3_key: Optional[str] = None
    eway_bill_s3_key: Optional[str] = None
    # Kept as a plain string: retired modes live on in historical rows.
    payment_mode: Optional[str] = None
    payment_reference: Optional[str] = None
    payment_proof_s3_key: Optional[str] = None
    cheque_no: Optional[str] = None
    cheque_image_s3_key: Optional[str] = None

    original_txn_id: Optional[str]
    reason_note: Optional[str]

    logged_by: str
    logged_at: datetime

    latest_acknowledgement: Optional[AcknowledgementResponse] = None

    model_config = {"from_attributes": True}


# ── Stock ledger view ────────────────────────────────────────────────────────

class StockLedgerEntry(BaseModel):
    ledger_id: str
    node_id: str
    batch_id: str
    batch_no: str
    pack_size: int = Field(description="Atomic units per pack of this batch")
    drug_code: str
    drug_generic_name: str
    drug_schedule: ScheduleClassEnum
    expiry_date: date
    qty_in_hand: int
    qty_in_transit_in: int = Field(
        description="Units headed to this node from upstream (INITIATED inbound)",
    )
    qty_in_transit_out: int = Field(
        description="Units this node has dispatched but receiver has not acted (INITIATED outbound)",
    )
    qty_dispensed_out: int = Field(
        default=0,
        description="Units dispensed to patients from this batch by the holding establishment",
    )
    last_updated: datetime
    is_expired: bool

    model_config = {"from_attributes": True}


class ExpiryStockTotals(BaseModel):
    batches: int
    holdings: int
    qty: int


class ExpiryStockItem(BaseModel):
    ledger_id: str
    batch_id: str
    batch_no: str
    drug_code: str
    generic_name: str
    schedule_class: ScheduleClassEnum
    expiry_date: date
    days_to_expiry: int
    status: Literal["expired", "near_expiry"]
    qty_in_hand: int
    holder_node_id: str
    holder_ufid: Optional[str]
    holder_name: str
    holder_type: NodeTypeEnum
    holder_district: str


class ExpiryStockResponse(BaseModel):
    expired: ExpiryStockTotals
    near_expiry: ExpiryStockTotals
    items: list[ExpiryStockItem]
    total: int
    page: int
    page_size: int
    near_expiry_days: int


# ── Firm lookup (used by autocomplete on dispatch / return forms) ────────────

class FirmLookupResponse(BaseModel):
    node_id: str
    ufid: Optional[str]
    trade_name: str
    legal_name: str
    node_type: NodeTypeEnum
    district: str
    state: str

    model_config = {"from_attributes": True}


# ── Stock destruction ─────────────────────────────────────────────────────────

class DestructionRequestCreate(BaseModel):
    batch_id: str
    num_packs_to_destroy: int = Field(gt=0, description="Number of packs to destroy")
    reason: str = Field(min_length=5, max_length=1000)


class DestructionRequestResponse(BaseModel):
    destruction_id: str
    node_id: str
    batch_id: str
    batch_no: Optional[str] = None
    pack_size: Optional[int] = Field(default=None, description="Atomic units per pack of this batch")
    drug_generic_name: Optional[str] = None
    drug_code: Optional[str] = None
    qty_to_destroy: int = Field(description="Atomic units to destroy (num_packs * pack_size)")
    reason: str
    status: DestructionStatusEnum
    requested_at: datetime
    # Phase 1
    phase1_reviewed_by: Optional[str] = None
    phase1_reviewed_at: Optional[datetime] = None
    phase1_review_notes: Optional[str] = None
    # Destruction certificate
    doc_s3_key: Optional[str] = None
    doc_submitted_at: Optional[datetime] = None
    # Phase 2
    phase2_reviewed_by: Optional[str] = None
    phase2_reviewed_at: Optional[datetime] = None
    phase2_review_notes: Optional[str] = None

    model_config = {"from_attributes": True}


class DestructionReviewRequest(BaseModel):
    """Body for Phase 1 and Phase 2 inspector approve/reject."""
    notes: Optional[str] = None


class DestructionDocSubmitRequest(BaseModel):
    """Manufacturer submits the S3 key of the uploaded destruction certificate."""
    doc_s3_key: str = Field(min_length=1)
