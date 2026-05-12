"""
Manufacturer service — C&F agent creation and listing.

C&F agents created by a manufacturer:
  - Are registered with status=PENDING (inspector must still approve)
  - Have created_by_node_id set to the manufacturer's node_id
  - Get a Cognito account with an auto-generated temp password
  - Go through the same inspector approve/reject flow as self-registered firms
  - TODO: Send temp password via email (SES) — for now caller displays it once
"""
import logging
from datetime import UTC, datetime

import ulid
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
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
from schemas.manufacturer import (
    CfAgentCreateRequest,
    CfAgentCreateResponse,
    CfAgentListItem,
    CfAgentListResponse,
)
from services.cognito_service import CognitoService
from services.firm_service import _new_license_rows, generate_temp_password

logger = logging.getLogger(__name__)


class ManufacturerService:
    def __init__(self, db: AsyncSession, cognito: CognitoService) -> None:
        self._db = db
        self._cognito = cognito

    async def create_cf_agent(
        self,
        payload: CfAgentCreateRequest,
        manufacturer: NodeRegistry,
        ip_address: str,
    ) -> CfAgentCreateResponse:
        """
        Manufacturer registers a C&F agent.

        The agent is created as PENDING so the inspector must still approve
        them before they can log in and transact. The temp password is
        returned once to the manufacturer to hand to the C&F agent.
        """
        # ── Uniqueness checks ────────────────────────────────────────────────
        for col, val in [
            ("license_no", payload.license_no),
            ("contact_email", str(payload.contact_email)),
            ("cin", payload.cin),
        ]:
            existing = (await self._db.execute(
                select(NodeRegistry).where(getattr(NodeRegistry, col) == val)
            )).scalar_one_or_none()
            if existing:
                raise ValueError(f"A firm with this {col} is already registered")

        node_id = str(ulid.new())
        now = datetime.now(UTC)
        temp_password = generate_temp_password()
        cognito_username = str(payload.contact_email)

        # ── Cognito account ──────────────────────────────────────────────────
        # We keep the temp password (FORCE_CHANGE_PASSWORD state) so the C&F
        # agent must change it on first login — consistent with self-registration.
        try:
            cognito_sub = self._cognito.admin_create_user(
                email=cognito_username,
                node_id=node_id,
                node_type=NodeTypeEnum.CF_AGENT.value,
                temp_password=temp_password,
            )
        except Exception as exc:
            logger.exception("Cognito user creation failed for C&F agent")
            raise RuntimeError(f"Could not create login account: {exc}") from exc

        # ── NodeRegistry row ─────────────────────────────────────────────────
        node = NodeRegistry(
            node_id=node_id,
            node_type=NodeTypeEnum.CF_AGENT,
            status=NodeStatusEnum.PENDING,
            cognito_sub=cognito_sub,
            created_by_node_id=manufacturer.node_id,
            license_no=payload.license_no,
            license_authority=payload.license_authority,
            license_validity=payload.license_validity,
            cin=payload.cin,
            gstin=payload.gstin.upper(),
            gstin_verification_status=GstinVerificationStatusEnum.PENDING,
            drug_license_verification_status=DocVerificationStatusEnum.PENDING,
            gst_cert_verification_status=DocVerificationStatusEnum.PENDING,
            trade_name=payload.trade_name,
            legal_name=payload.legal_name,
            address=payload.address,
            district=payload.district,
            pincode=payload.pincode,
            police_station=payload.police_station,
            contact_name=payload.contact_name,
            contact_phone=payload.contact_phone,
            contact_email=str(payload.contact_email),
            drug_license_doc=payload.drug_license_doc,
            gst_cert_doc=payload.gst_cert_doc,
        )
        self._db.add(node)

        # ── Additional licenses ──────────────────────────────────────────────
        for lic in _new_license_rows(node_id, payload.additional_licenses):
            self._db.add(lic)

        # ── Audit ────────────────────────────────────────────────────────────
        self._db.add(AuditLog(
            log_id=str(ulid.new()),
            node_id=manufacturer.node_id,
            action=AuditActionEnum.CREATE,
            entity_type="node_registry",
            entity_id=node_id,
            old_value=None,
            new_value={
                "node_type": NodeTypeEnum.CF_AGENT.value,
                "trade_name": payload.trade_name,
                "license_no": payload.license_no,
                "gstin": payload.gstin,
                "created_by": manufacturer.node_id,
            },
            ip_address=ip_address,
            user_agent=None,
            logged_at=now,
        ))

        try:
            await self._db.commit()
        except IntegrityError as exc:
            await self._db.rollback()
            msg = str(exc.orig) if exc.orig else str(exc)
            if "license_no" in msg:
                raise ValueError("A firm with this license number is already registered") from exc
            if "contact_email" in msg:
                raise ValueError("A firm with this email is already registered") from exc
            if "cin" in msg:
                raise ValueError("A firm with this CIN is already registered") from exc
            raise

        logger.info(
            "C&F agent created: node_id=%s by manufacturer=%s",
            node_id, manufacturer.node_id,
        )
        return CfAgentCreateResponse(
            node_id=node_id,
            status=NodeStatusEnum.PENDING,
            message=(
                "C&F agent registered and pending inspector approval. "
                "Share the temporary password with the agent — it will not be shown again."
            ),
            cognito_username=cognito_username,
            temp_password=temp_password,
        )

    async def list_cf_agents(
        self,
        manufacturer: NodeRegistry,
        status_filter: NodeStatusEnum | None = None,
    ) -> CfAgentListResponse:
        """List all C&F agents created by this manufacturer."""
        q = (
            select(NodeRegistry)
            .where(
                NodeRegistry.created_by_node_id == manufacturer.node_id,
                NodeRegistry.node_type == NodeTypeEnum.CF_AGENT,
            )
            .options(selectinload(NodeRegistry.additional_licenses))
            .order_by(NodeRegistry.created_at.desc())
        )
        if status_filter:
            q = q.where(NodeRegistry.status == status_filter)

        count_q = select(func.count()).select_from(
            select(NodeRegistry)
            .where(
                NodeRegistry.created_by_node_id == manufacturer.node_id,
                NodeRegistry.node_type == NodeTypeEnum.CF_AGENT,
            )
            .subquery()
        )
        total = (await self._db.execute(count_q)).scalar_one()
        rows = (await self._db.execute(q)).scalars().all()

        return CfAgentListResponse(
            items=[CfAgentListItem.model_validate(r) for r in rows],
            total=total,
        )
