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
from schemas.firms import FirmRegisterRequest, FirmRegisterResponse, FirmReapplyRequest, FirmReapplyResponse
from services.cognito_service import CognitoService

logger = logging.getLogger(__name__)

# UFID prefix by node type — generated at approval, not registration
_UFID_PREFIX: dict[NodeTypeEnum, str] = {
    NodeTypeEnum.MANUFACTURER: "MFR",
    NodeTypeEnum.CF_AGENT: "CNF",
}


def generate_ufid(node_type: NodeTypeEnum) -> str:
    """MFR-YYYYMMDD-XXXXX — call at approval time only."""
    prefix = _UFID_PREFIX.get(node_type, "FRM")
    date_part = datetime.now(UTC).strftime("%Y%m%d")
    random_part = ulid.new().str[-5:].upper()
    return f"{prefix}-{date_part}-{random_part}"


def generate_temp_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits
    while True:
        pwd = "".join(secrets.choice(alphabet) for _ in range(length))
        if any(c.isupper() for c in pwd) and any(c.islower() for c in pwd) and any(c.isdigit() for c in pwd):
            return pwd


class FirmService:
    def __init__(self, db: AsyncSession, cognito: CognitoService) -> None:
        self._db = db
        self._cognito = cognito

    async def register(
        self,
        payload: FirmRegisterRequest,
        ip_address: str,
    ) -> FirmRegisterResponse:
        await self._assert_unique(payload)

        # node_id is an internal ULID — never shown to the firm.
        # The public UFID (MFR-YYYYMMDD-XXXXX) is assigned at approval.
        node_id = str(ulid.new())

        node = NodeRegistry(
            node_id=node_id,
            node_type=payload.node_type,
            status=NodeStatusEnum.PENDING,
            cognito_sub=None,
            license_no=payload.license_no,
            license_authority=payload.license_authority,
            license_validity=payload.license_validity,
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
        await self._db.flush()

        # admin_create_user needs a throwaway credential; the permanent
        # password is set immediately after using payload.password.
        temp = generate_temp_password()
        cognito_sub = self._cognito.admin_create_user(
            email=str(payload.contact_email),
            node_id=node_id,
            node_type=payload.node_type.value,
            temp_password=temp,
        )
        self._cognito.admin_set_permanent_password(
            email=str(payload.contact_email),
            password=payload.password,
        )

        node.cognito_sub = cognito_sub
        self._db.add(node)

        audit = AuditLog(
            log_id=str(ulid.new()),
            node_id=node_id,
            action=AuditActionEnum.CREATE,
            entity_type="node_registry",
            entity_id=node_id,
            old_value=None,
            new_value={
                "node_id": node_id,
                "node_type": payload.node_type.value,
                "status": NodeStatusEnum.PENDING.value,
                "trade_name": payload.trade_name,
                "email": str(payload.contact_email),
            },
            ip_address=ip_address,
            logged_at=datetime.now(UTC),
        )
        self._db.add(audit)
        await self._db.flush()

        logger.info("Firm registered: node_id=%s type=%s", node_id, payload.node_type.value)

        return FirmRegisterResponse(
            node_id=node_id,
            status=NodeStatusEnum.PENDING,
            message=(
                "Registration submitted. "
                "Your application is pending Inspector review. "
                "Sign in to track your status."
            ),
            cognito_username=str(payload.contact_email),
        )

    async def reapply(
        self,
        payload: FirmReapplyRequest,
        node: NodeRegistry,
        ip_address: str,
    ) -> FirmReapplyResponse:
        if node.status != NodeStatusEnum.REJECTED:
            raise ValueError("Reapplication is only allowed for rejected registrations")

        # Uniqueness checks — exclude the firm's own node_id
        checks = [("license_no", payload.license_no)]
        if payload.xln_id:
            checks.append(("xln_id", payload.xln_id))
        for column, value in checks:
            result = await self._db.execute(
                select(NodeRegistry).where(
                    getattr(NodeRegistry, column) == value,
                    NodeRegistry.node_id != node.node_id,
                )
            )
            if result.scalar_one_or_none():
                raise ValueError(f"A firm with this {column} is already registered")

        old_status = node.status.value
        node.node_type = payload.node_type
        node.trade_name = payload.trade_name
        node.legal_name = payload.legal_name
        node.license_no = payload.license_no
        node.license_authority = payload.license_authority
        node.license_validity = payload.license_validity
        node.xln_id = payload.xln_id
        node.gstin = payload.gstin
        node.address = payload.address
        node.district = payload.district
        node.pincode = payload.pincode
        node.police_station = payload.police_station
        node.contact_name = payload.contact_name
        node.contact_phone = payload.contact_phone
        node.drug_license_doc = payload.drug_license_doc
        node.gst_cert_doc = payload.gst_cert_doc
        node.status = NodeStatusEnum.PENDING
        node.rejection_reason = None
        self._db.add(node)

        audit = AuditLog(
            log_id=str(ulid.new()),
            node_id=node.node_id,
            action=AuditActionEnum.UPDATE,
            entity_type="node_registry",
            entity_id=node.node_id,
            old_value={"status": old_status},
            new_value={"status": NodeStatusEnum.PENDING.value, "action": "reapply"},
            ip_address=ip_address,
            logged_at=datetime.now(UTC),
        )
        self._db.add(audit)
        await self._db.flush()

        logger.info("Firm reapplied: node_id=%s", node.node_id)
        return FirmReapplyResponse(
            node_id=node.node_id,
            status=NodeStatusEnum.PENDING,
            message="Reapplication submitted. Your updated application is pending Inspector review.",
        )

    async def _assert_unique(self, payload: FirmRegisterRequest) -> None:
        checks = [
            ("license_no", payload.license_no),
            ("contact_email", str(payload.contact_email)),
        ]
        if payload.xln_id:
            checks.append(("xln_id", payload.xln_id))

        for column, value in checks:
            result = await self._db.execute(
                select(NodeRegistry).where(getattr(NodeRegistry, column) == value)
            )
            if result.scalar_one_or_none() is not None:
                raise ValueError(f"A firm with this {column} is already registered")
