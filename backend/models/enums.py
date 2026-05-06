import enum


class NodeTypeEnum(str, enum.Enum):
    MANUFACTURER    = "MANUFACTURER"
    CF_AGENT        = "CF_AGENT"
    SUPER_STOCKIST  = "SUPER_STOCKIST"   # Phase 2
    DISTRIBUTOR     = "DISTRIBUTOR"       # Phase 2
    WHOLESALER      = "WHOLESALER"        # Phase 2
    RETAILER        = "RETAILER"          # Phase 2
    HOSPITAL        = "HOSPITAL"          # Phase 2
    INSPECTOR       = "INSPECTOR"
    ADMIN           = "ADMIN"


class NodeStatusEnum(str, enum.Enum):
    PENDING     = "PENDING"
    APPROVED    = "APPROVED"
    REJECTED    = "REJECTED"
    SUSPENDED   = "SUSPENDED"


class ScheduleClassEnum(str, enum.Enum):
    H   = "H"
    H1  = "H1"
    X   = "X"


class TxnTypeEnum(str, enum.Enum):
    SALE        = "SALE"
    TRANSFER    = "TRANSFER"
    RETURN      = "RETURN"
    ADJUSTMENT  = "ADJUSTMENT"   # Correction — always references original_txn_id


class TxnStatusEnum(str, enum.Enum):
    INITIATED   = "INITIATED"   # Sender logged; awaiting receiver confirmation
    CONFIRMED   = "CONFIRMED"   # Receiver confirmed receipt
    REJECTED    = "REJECTED"    # Receiver rejected
    COMPLETED   = "COMPLETED"   # Fully reconciled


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
    SKIPPED     = "SKIPPED"      # Verification disabled or service unavailable


class GstinVerificationStatusEnum(str, enum.Enum):
    PENDING     = "PENDING"
    VERIFIED    = "VERIFIED"     # Active and name matches
    MISMATCH    = "MISMATCH"     # Active but name doesn't match
    INACTIVE    = "INACTIVE"     # GSTIN exists but is cancelled/suspended
    NOT_FOUND   = "NOT_FOUND"    # GSTIN does not exist on portal
    UNAVAILABLE = "UNAVAILABLE"  # Upstream service unreachable
