import logging
from datetime import UTC, datetime

import ulid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models.audit_log import AuditLog
from models.enums import (
    AuditActionEnum,
    DocVerificationStatusEnum,
    GstinVerificationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
)
from models.node_registry import NodeRegistry
from schemas.firms import InspectorCreateFirmRequest, InspectorCreateFirmResponse
from schemas.inspector import (
    ApproveRequest,
    FirmListItem,
    FirmListResponse,
    InspectorApproveResponse,
    InspectorRejectResponse,
    RejectRequest,
)
from services.cognito_service import CognitoService
from services.firm_service import (
    _new_license_rows,
    generate_temp_password,
    generate_ufid,
)

logger = logging.getLogger(__name__)


class InspectorService:
    def __init__(self, db: AsyncSession, cognito: CognitoService) -> None:
        self._db = db
        self._cognito = cognito

    # ── List firms ────────────────────────────────────────────────────────────

    async def list_firms(
        self,
        status: NodeStatusEnum | None,
        page: int,
        page_size: int,
    ) -> FirmListResponse:
        q = select(NodeRegistry).where(
            NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT])
        )
        if status:
            q = q.where(NodeRegistry.status == status)

        count_q = select(func.count()).select_from(q.subquery())
        total = (await self._db.execute(count_q)).scalar_one()

        q = (
            q.options(selectinload(NodeRegistry.additional_licenses))
            .order_by(NodeRegistry.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        rows = (await self._db.execute(q)).scalars().all()

        return FirmListResponse(
            items=[FirmListItem.model_validate(r) for r in rows],
            total=total,
            page=page,
            page_size=page_size,
        )

    # ── Approve ───────────────────────────────────────────────────────────────

    async def approve(
        self,
        node_id: str,
        inspector: NodeRegistry,
        ip_address: str,
    ) -> InspectorApproveResponse:
        node = await self._get_firm(node_id)

        if node.status == NodeStatusEnum.APPROVED:
            raise ValueError("Firm is already approved")

        ufid = generate_ufid(node.node_type)
        now = datetime.now(UTC)

        node.status = NodeStatusEnum.APPROVED
        node.ufid = ufid
        node.approved_by = inspector.node_id
        node.approved_at = now
        node.rejection_reason = None
        self._db.add(node)

        await self._write_audit(
            node_id=node_id,
            action=AuditActionEnum.APPROVE,
            actor_id=inspector.node_id,
            old_value={"status": NodeStatusEnum.PENDING.value},
            new_value={"status": NodeStatusEnum.APPROVED.value, "ufid": ufid},
            ip_address=ip_address,
        )
        await self._db.flush()

        logger.info("Firm approved: node_id=%s ufid=%s by=%s", node_id, ufid, inspector.node_id)
        return InspectorApproveResponse(
            node_id=node_id,
            ufid=ufid,
            status=NodeStatusEnum.APPROVED,
            message=f"Firm approved. UFID assigned: {ufid}",
        )

    # ── Reject ────────────────────────────────────────────────────────────────

    async def reject(
        self,
        node_id: str,
        body: RejectRequest,
        inspector: NodeRegistry,
        ip_address: str,
    ) -> InspectorRejectResponse:
        node = await self._get_firm(node_id)

        if node.status == NodeStatusEnum.APPROVED:
            raise ValueError("Cannot reject an already-approved firm")

        node.status = NodeStatusEnum.REJECTED
        node.rejection_reason = body.reason
        self._db.add(node)

        await self._write_audit(
            node_id=node_id,
            action=AuditActionEnum.REJECT,
            actor_id=inspector.node_id,
            old_value={"status": NodeStatusEnum.PENDING.value},
            new_value={"status": NodeStatusEnum.REJECTED.value, "reason": body.reason},
            ip_address=ip_address,
        )
        await self._db.flush()

        logger.info("Firm rejected: node_id=%s by=%s", node_id, inspector.node_id)
        return InspectorRejectResponse(
            node_id=node_id,
            status=NodeStatusEnum.REJECTED,
            message="Firm registration rejected.",
        )

    # ── Inspector creates firm (Option B) ─────────────────────────────────────

    async def create_firm(
        self,
        payload: InspectorCreateFirmRequest,
        inspector: NodeRegistry,
        ip_address: str,
    ) -> InspectorCreateFirmResponse:
        # Uniqueness check
        for column, value in [
            ("license_no", payload.license_no),
            ("contact_email", str(payload.contact_email)),
        ] + ([("cin", payload.cin)] if payload.cin else []):
            result = await self._db.execute(
                select(NodeRegistry).where(getattr(NodeRegistry, column) == value)
            )
            if result.scalar_one_or_none():
                raise ValueError(f"A firm with this {column} is already registered")

        node_id = str(ulid.new())
        ufid = generate_ufid(payload.node_type)
        now = datetime.now(UTC)

        node = NodeRegistry(
            node_id=node_id,
            ufid=ufid,
            node_type=payload.node_type,
            status=NodeStatusEnum.APPROVED,
            cognito_sub=None,
            license_no=payload.license_no,
            license_authority=payload.license_authority,
            license_validity=payload.license_validity,
            cin=payload.cin,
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
            approved_by=inspector.node_id,
            approved_at=now,
            gstin_verification_status=GstinVerificationStatusEnum.PENDING,
            drug_license_verification_status=DocVerificationStatusEnum.PENDING,
            gst_cert_verification_status=DocVerificationStatusEnum.PENDING,
        )
        self._db.add(node)
        await self._db.flush()

        for row in _new_license_rows(node_id, payload.additional_licenses):
            self._db.add(row)

        temp = generate_temp_password()
        cognito_sub = self._cognito.admin_create_user(
            email=str(payload.contact_email),
            node_id=node_id,
            node_type=payload.node_type.value,
            temp_password=temp,
        )
        self._cognito.admin_set_permanent_password(
            email=str(payload.contact_email),
            password=payload.initial_password,
        )

        node.cognito_sub = cognito_sub
        self._db.add(node)

        await self._write_audit(
            node_id=node_id,
            action=AuditActionEnum.CREATE,
            actor_id=inspector.node_id,
            old_value=None,
            new_value={
                "node_id": node_id,
                "ufid": ufid,
                "node_type": payload.node_type.value,
                "status": NodeStatusEnum.APPROVED.value,
                "created_by": "inspector",
            },
            ip_address=ip_address,
        )
        await self._db.flush()

        logger.info("Inspector created firm: node_id=%s ufid=%s", node_id, ufid)
        return InspectorCreateFirmResponse(
            node_id=node_id,
            ufid=ufid,
            status=NodeStatusEnum.APPROVED,
            message="Firm registered and approved.",
            cognito_username=str(payload.contact_email),
            initial_password=payload.initial_password,
        )

    # ── Helpers ───────────────────────────────────────────────────────────────

    async def _get_firm(self, node_id: str) -> NodeRegistry:
        result = await self._db.execute(
            select(NodeRegistry).where(
                NodeRegistry.node_id == node_id,
                NodeRegistry.node_type.in_([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT]),
            )
        )
        node = result.scalar_one_or_none()
        if not node:
            raise LookupError(f"Firm not found: {node_id}")
        return node

    async def _write_audit(
        self,
        node_id: str,
        action: AuditActionEnum,
        actor_id: str,
        old_value: dict | None,
        new_value: dict | None,
        ip_address: str,
    ) -> None:
        self._db.add(AuditLog(
            log_id=str(ulid.new()),
            node_id=actor_id,
            action=action,
            entity_type="node_registry",
            entity_id=node_id,
            old_value=old_value,
            new_value=new_value,
            ip_address=ip_address,
            logged_at=datetime.now(UTC),
        ))
