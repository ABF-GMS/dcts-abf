"""
Firm registration business logic.

Responsibilities:
  1. Validate uniqueness (license_no, email, xln_id)
  2. Generate a pending node_id (UFID format)
  3. Create NodeRegistry row with status=PENDING
  4. Create Cognito user (Option A — user can sign in immediately)
  5. Back-fill cognito_sub into NodeRegistry
  6. Write AuditLog entry
"""
import logging
import secrets
import string
from datetime import UTC, datetime

import ulid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models.audit_log import AuditLog
from models.enums import AuditActionEnum, NodeStatusEnum, NodeTypeEnum
from models.node_registry import NodeRegistry
from schemas.firms import FirmRegisterRequest, FirmRegisterResponse
from services.cognito_service import CognitoService

logger = logging.getLogger(__name__)

# ── UFID generation ───────────────────────────────────────────────────────────
# Format: MFR-YYYYMMDD-XXXXX  (Manufacturer)
#         CNF-YYYYMMDD-XXXXX  (C&F Agent)
_NODE_TYPE_PREFIX: dict[NodeTypeEnum, str] = {
    NodeTypeEnum.MANUFACTURER: "MFR",
    NodeTypeEnum.CF_AGENT:     "CNF",
}


def _generate_ufid(node_type: NodeTypeEnum) -> str:
    prefix = _NODE_TYPE_PREFIX.get(node_type, "FRM")
    date_part = datetime.now(UTC).strftime("%Y%m%d")
    random_part = ulid.new().str[-5:].upper()
    return f"{prefix}-{date_part}-{random_part}"


def _generate_temp_password(length: int = 12) -> str:
    """
    Generate a secure temporary password meeting Cognito's policy:
    min 8 chars, at least 1 upper, 1 lower, 1 digit.
    """
    alphabet = string.ascii_letters + string.digits
    while True:
        pwd = "".join(secrets.choice(alphabet) for _ in range(length))
        has_upper = any(c.isupper() for c in pwd)
        has_lower = any(c.islower() for c in pwd)
        has_digit = any(c.isdigit() for c in pwd)
        if has_upper and has_lower and has_digit:
            return pwd


# ── Service ───────────────────────────────────────────────────────────────────

class FirmService:
    def __init__(self, db: AsyncSession, cognito: CognitoService) -> None:
        self._db = db
        self._cognito = cognito

    async def register(
        self,
        payload: FirmRegisterRequest,
        ip_address: str,
    ) -> FirmRegisterResponse:
        """
        Full registration flow — DB + Cognito in a single logical operation.

        If Cognito user creation fails after the DB insert we raise and
        let the DB transaction roll back (handled by get_db dependency).
        """
        await self._assert_unique(payload)

        node_id = _generate_ufid(payload.node_type)
        # Throwaway credential required by admin_create_user; the permanent
        # password is set immediately after using payload.password.
        temp_password = _generate_temp_password()

        # ── 1. Create NodeRegistry row (status=PENDING) ───────────────────────
        node = NodeRegistry(
            node_id=node_id,
            node_type=payload.node_type,
            status=NodeStatusEnum.PENDING,
            cognito_sub=None,           # filled after Cognito user is created
            license_no=payload.license_no,
            xln_id=payload.xln_id,
            gstin=payload.gstin,
            trade_name=payload.trade_name,
            legal_name=payload.legal_name,
            address=payload.address,
            district=payload.district,
            state="Punjab",
            pincode=payload.pincode,
            police_station=payload.police_station,
            contact_name=payload.contact_name,
            contact_phone=payload.contact_phone,
            contact_email=str(payload.contact_email),
            drug_license_doc=payload.drug_license_doc,
            gst_cert_doc=payload.gst_cert_doc,
        )
        self._db.add(node)
        await self._db.flush()   # get node into DB but don't commit yet

        # ── 2. Create Cognito user ────────────────────────────────────────────
        # This can raise ValueError (duplicate email) or RuntimeError.
        # Either way the outer get_db dependency rolls back the DB transaction.
        cognito_sub = self._cognito.admin_create_user(
            email=str(payload.contact_email),
            node_id=node_id,
            node_type=payload.node_type.value,
            temp_password=temp_password,
        )

        # Set the user's chosen password as permanent so they can sign in
        # immediately with the password they entered during registration.
        # (temp_password was only used to satisfy admin_create_user's requirement
        # for an initial credential; it is never exposed to the user.)
        self._cognito.admin_set_permanent_password(
            email=str(payload.contact_email),
            password=payload.password,
        )

        # ── 3. Back-fill cognito_sub ──────────────────────────────────────────
        node.cognito_sub = cognito_sub
        self._db.add(node)

        # ── 4. Audit log ──────────────────────────────────────────────────────
        audit = AuditLog(
            log_id=str(ulid.new()),
            node_id=node_id,
            action=AuditActionEnum.CREATE,
            entity_type="node_registry",
            entity_id=node_id,
            old_value=None,
            new_value={
                "node_id":    node_id,
                "node_type":  payload.node_type.value,
                "status":     NodeStatusEnum.PENDING.value,
                "trade_name": payload.trade_name,
                "email":      str(payload.contact_email),
            },
            ip_address=ip_address,
            logged_at=datetime.now(UTC),
        )
        self._db.add(audit)

        # Commit is handled by get_db once the request completes successfully
        await self._db.flush()

        logger.info(
            "Firm registered: node_id=%s type=%s email=%s",
            node_id, payload.node_type.value, payload.contact_email,
        )

        return FirmRegisterResponse(
            node_id=node_id,
            status=NodeStatusEnum.PENDING,
            message=(
                "Registration submitted successfully. "
                "Your application is pending Inspector review. "
                "You can sign in to check your status."
            ),
            cognito_username=str(payload.contact_email),
        )

    # ── Helpers ───────────────────────────────────────────────────────────────

    async def _assert_unique(self, payload: FirmRegisterRequest) -> None:
        """Raise ValueError if any unique field is already taken."""
        checks: list[tuple[str, object, str]] = [
            ("license_no", payload.license_no, "license_no"),
            ("contact_email", str(payload.contact_email), "contact_email"),
        ]
        if payload.xln_id:
            checks.append(("xln_id", payload.xln_id, "xln_id"))

        for field_name, value, column in checks:
            result = await self._db.execute(
                select(NodeRegistry).where(
                    getattr(NodeRegistry, column) == value
                )
            )
            if result.scalar_one_or_none() is not None:
                raise ValueError(
                    f"A firm with this {field_name} is already registered"
                )
