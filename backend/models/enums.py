import enum


class NodeTypeEnum(str, enum.Enum):
    MANUFACTURER    = "MANUFACTURER"
    CF_AGENT        = "CF_AGENT"
    SUPER_STOCKIST  = "SUPER_STOCKIST"   # Phase 2
    DISTRIBUTOR     = "DISTRIBUTOR"       # Phase 2
    WHOLESALER      = "WHOLESALER"        # Phase 2
    RETAILER        = "RETAILER"          # Phase 2
    HOSPITAL        = "HOSPITAL"          # Retailer outbound destination
    DE_ADDICTION_CENTER = "DE_ADDICTION_CENTER"  # Retailer outbound destination
    INSPECTOR       = "INSPECTOR"
    ADMIN           = "ADMIN"


class NodeStatusEnum(str, enum.Enum):
    PENDING     = "PENDING"
    APPROVED    = "APPROVED"
    REJECTED    = "REJECTED"
    SUSPENDED   = "SUSPENDED"


class CfWholesalerLinkStatusEnum(str, enum.Enum):
    """Lifecycle of a C&F ↔ Wholesaler partnership link."""
    PENDING     = "PENDING"   # Request initiated, awaiting counterparty
    APPROVED    = "APPROVED"  # Both sides linked
    REJECTED    = "REJECTED"  # Counterparty declined the request


class ScheduleClassEnum(str, enum.Enum):
    H   = "H"
    H1  = "H1"
    X   = "X"


class DosageFormEnum(str, enum.Enum):
    """Fixed list of dosage forms accepted on manufacturer_formulation."""
    TABLET      = "TABLET"
    CAPSULE     = "CAPSULE"
    SYRUP       = "SYRUP"
    SUSPENSION  = "SUSPENSION"
    INJECTION   = "INJECTION"
    VIAL        = "VIAL"
    AMPOULE     = "AMPOULE"
    DROPS       = "DROPS"
    OINTMENT    = "OINTMENT"
    CREAM       = "CREAM"
    POWDER      = "POWDER"
    INHALER     = "INHALER"
    PATCH       = "PATCH"


class StrengthUnitEnum(str, enum.Enum):
    """Fixed list of strength units accepted on manufacturer_formulation."""
    MG          = "MG"
    MCG         = "MCG"
    G           = "G"
    ML          = "ML"
    IU          = "IU"
    MG_PER_ML   = "MG_PER_ML"
    MCG_PER_ML  = "MCG_PER_ML"
    MG_PER_G    = "MG_PER_G"
    PERCENT     = "PERCENT"


class MfrFormulationStatusEnum(str, enum.Enum):
    """Lifecycle for a manufacturer-registered formulation.

    PENDING   → newly submitted by MFR, awaiting inspector approval.
    ACTIVE    → approved + doc unexpired; batches can be registered.
    EXPIRED   → doc_expires_at < today (nightly cron); MFR must re-upload
                and re-submit. Batch creation is hard-blocked.
    SUSPENDED → inspector / admin pulled it offline; batch creation blocked.
    REJECTED  → inspector rejected the submission; MFR can re-submit.
    """
    PENDING     = "PENDING"
    ACTIVE      = "ACTIVE"
    EXPIRED     = "EXPIRED"
    SUSPENDED   = "SUSPENDED"
    REJECTED    = "REJECTED"


class TxnTypeEnum(str, enum.Enum):
    SALE        = "SALE"
    TRANSFER    = "TRANSFER"
    RETURN      = "RETURN"
    ADJUSTMENT  = "ADJUSTMENT"   # Correction — always references original_txn_id


class TxnStatusEnum(str, enum.Enum):
    """
    Two-phase escrow lifecycle for every drug movement.

    On INITIATED  → sender's stock is decremented; goods in transit; receiver
                    not yet credited.
    On CONFIRMED  → receiver accepted; receiver's stock credited.
    On REJECTED   → receiver refused; sender's stock auto-reverted.
    On CANCELLED  → sender retracted before receiver acted; sender's stock
                    auto-reverted.
    """
    INITIATED   = "INITIATED"
    CONFIRMED   = "CONFIRMED"
    REJECTED    = "REJECTED"
    CANCELLED   = "CANCELLED"


class PaymentModeEnum(str, enum.Enum):
    """Payment instruments accepted on a stock movement.

    These four are the modes the regulator maintains. Older rows may still
    carry retired values (BANK_TRANSFER / CARD / CASH / OTHER) — the column is
    a plain string so history stays readable, but new transactions must use
    one of these.
    """
    UPI     = "UPI"
    RTGS    = "RTGS"
    NEFT    = "NEFT"
    CHEQUE  = "CHEQUE"


class AckReasonCodeEnum(str, enum.Enum):
    """Reason codes recorded on REJECTED / CANCELLED acknowledgement rows."""
    NEVER_RECEIVED      = "NEVER_RECEIVED"      # Receiver: shipment never arrived
    DAMAGED             = "DAMAGED"             # Goods damaged in transit
    WRONG_BATCH         = "WRONG_BATCH"         # Mismatch vs invoice
    WRONG_QTY           = "WRONG_QTY"           # Quantity mismatch
    EXPIRED             = "EXPIRED"             # Past expiry on arrival
    DUPLICATE           = "DUPLICATE"           # Duplicate of a prior shipment
    DATA_ENTRY_ERROR    = "DATA_ENTRY_ERROR"    # Sender: typo / wrong destination
    OTHER               = "OTHER"


class ReturnReasonCodeEnum(str, enum.Enum):
    """Reason codes for why a downstream node is returning stock upstream."""
    EXPIRED             = "EXPIRED"
    DAMAGED             = "DAMAGED"
    WRONG_SHIPMENT      = "WRONG_SHIPMENT"
    OVERSTOCK           = "OVERSTOCK"
    QUALITY_ISSUE       = "QUALITY_ISSUE"
    OTHER               = "OTHER"


class AuditActionEnum(str, enum.Enum):
    CREATE      = "CREATE"
    UPDATE      = "UPDATE"
    APPROVE     = "APPROVE"
    REJECT      = "REJECT"
    SUSPEND     = "SUSPEND"
    LOGIN       = "LOGIN"
    LOGOUT      = "LOGOUT"


class DocVerificationStatusEnum(str, enum.Enum):
    PENDING     = "PENDING"     # Not yet checked
    VERIFIED    = "VERIFIED"     # Number found in document text
    MISMATCH    = "MISMATCH"     # OCR ran, expected number not found
    UNREADABLE  = "UNREADABLE"  # OCR failed (poor scan / unsupported file)
    SKIPPED     = "SKIPPED"      # Not checked: disabled, or OCR unavailable (IAM / credentials / throttling)


class GstinVerificationStatusEnum(str, enum.Enum):
    PENDING     = "PENDING"
    VERIFIED    = "VERIFIED"     # Active and name matches
    MISMATCH    = "MISMATCH"     # Active but name doesn't match
    INACTIVE    = "INACTIVE"     # GSTIN exists but is cancelled/suspended
    NOT_FOUND   = "NOT_FOUND"    # GSTIN does not exist on portal
    UNAVAILABLE = "UNAVAILABLE"  # Upstream service unreachable


class DestructionStatusEnum(str, enum.Enum):
    PENDING      = "PENDING"      # Phase 1 — awaiting inspector approval
    APPROVED     = "APPROVED"     # Phase 1 ✅ — manufacturer must upload destruction cert
    REJECTED     = "REJECTED"     # Phase 1 ❌ — terminal
    CANCELLED    = "CANCELLED"    # Manufacturer cancelled while PENDING — terminal
    DOC_PENDING  = "DOC_PENDING"  # Cert uploaded, awaiting Phase 2 inspector review
    COMPLETED    = "COMPLETED"    # Phase 2 ✅ — stock written off
    DOC_REJECTED = "DOC_REJECTED" # Phase 2 ❌ — manufacturer re-uploads (non-terminal)


class LicenseRenewalStatusEnum(str, enum.Enum):
    PENDING  = "PENDING"   # awaiting admin review
    APPROVED = "APPROVED"  # admin approved — node_registry updated
    REJECTED = "REJECTED"  # admin rejected — terminal, firm may submit a new one
    CANCELLED = "CANCELLED" # firm withdrew before admin reviewed


class PrescriptionDateSourceEnum(str, enum.Enum):
    """Where the prescription date on a dispensing record came from.

    Extraction reads the date off the image about two thirds of the time on
    archived paper, and far more reliably on fresh prescriptions. When it
    cannot be read the pharmacist types it from the document in their hand —
    the 30-day expiry rule applies either way, but a typed date is not
    independently verified, so the provenance is recorded and auditable.

    OCR_SCANNED is the weakest of the read sources and deliberately separate
    from MANUAL: the date was found in the page text rather than returned as
    the model's answer, and the pharmacist agreed with it. Someone confirming
    a pre-filled suggestion is not the same witness as someone reading a date
    off the paper and typing it, and an inspector asking where a date came
    from should be able to tell the two apart.
    """
    OCR             = "OCR"              # read from the image, left as-is
    OCR_OVERRIDDEN  = "OCR_OVERRIDDEN"   # read, then corrected by the pharmacist
    OCR_SCANNED     = "OCR_SCANNED"      # found in the page text, then confirmed
    MANUAL          = "MANUAL"           # not readable; entered by the pharmacist


class PrescriptionAnalysisStatusEnum(str, enum.Enum):
    """Outcome of the vision analysis for one uploaded prescription."""
    OK          = "OK"           # model returned a parsed result
    FAILED      = "FAILED"       # model or network error
    TIMED_OUT   = "TIMED_OUT"    # exceeded the analysis budget
    SKIPPED     = "SKIPPED"      # analysis disabled or not configured


class NotificationKindEnum(str, enum.Enum):
    """Categories for in-app notifications.

    Each kind dictates the icon + colour treatment in the bell dropdown and
    the deeplink target (encoded as `link` on the notification row).
    """
    # Transactions
    TXN_RECEIVED            = "TXN_RECEIVED"            # New dispatch awaits caller's ACK
    TXN_CONFIRMED           = "TXN_CONFIRMED"           # Receiver accepted caller's dispatch
    TXN_REJECTED            = "TXN_REJECTED"            # Receiver rejected caller's dispatch
    TXN_CANCELLED           = "TXN_CANCELLED"           # Counter-party cancelled the txn
    # Destructions
    DESTRUCTION_APPROVED    = "DESTRUCTION_APPROVED"    # Phase 1 ✅
    DESTRUCTION_REJECTED    = "DESTRUCTION_REJECTED"    # Phase 1 ❌
    DESTRUCTION_COMPLETED   = "DESTRUCTION_COMPLETED"   # Phase 2 ✅
    DESTRUCTION_DOC_REJECTED = "DESTRUCTION_DOC_REJECTED" # Phase 2 ❌
    # License renewal
    RENEWAL_APPROVED        = "RENEWAL_APPROVED"
    RENEWAL_REJECTED        = "RENEWAL_REJECTED"
    # Firm lifecycle
    FIRM_APPROVED           = "FIRM_APPROVED"
    FIRM_REJECTED           = "FIRM_REJECTED"
    FIRM_REGISTERED         = "FIRM_REGISTERED"   # Self-registration → fans out to admins
    # Stock
    EXCESS_STOCK            = "EXCESS_STOCK"      # Firm is over its licensee-category cap
