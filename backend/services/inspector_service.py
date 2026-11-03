import logging
from datetime import UTC, datetime

import ulid
from sqlalchemy import asc, desc, func, select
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
from models.batch_registry import BatchRegistry
from models.firm_license import FirmLicense
from models.firm_premise_photo import FirmPremisePhoto
from models.geography_district import GeographyDistrict
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from schemas.firms import (
    FirmPremisePhotoInput,
    InspectorCreateFirmRequest,
    InspectorCreateFirmResponse,
    InspectorUpdateFirmRequest,
)
from schemas.inspector import (
    ApproveRequest,
    FirmListItem,
    FirmListResponse,
    FormulationCreate,
    FormulationItem,
    FormulationListResponse,
    FormulationUpdate,
    InspectorApproveResponse,
    InspectorRejectResponse,
    RejectRequest,
)
from services.cognito_service import CognitoService
from services.inspector_districts import get_inspector_district_ids
from services.firm_service import (
    _new_license_rows,
    _validate_and_build_formulation_rows,
    generate_temp_password,
    generate_ufid,
    resolve_district,
)

logger = logging.getLogger(__name__)

# Node types the inspector verification queue manages. Manufacturers and C&F
# agents have always been here; hospitals and de-addiction centres join them as
# retailer-outbound destinations that also need a regulator's sign-off.
# (Wholesalers/retailers are onboarded through the admin flow instead.)
INSPECTOR_MANAGED_TYPES = [
    NodeTypeEnum.MANUFACTURER,
    NodeTypeEnum.CF_AGENT,
    NodeTypeEnum.HOSPITAL,
    NodeTypeEnum.DE_ADDICTION_CENTER,
]

FIRM_LIST_SORT_COLUMNS = {
    "trade_name": NodeRegistry.trade_name,
    "node_type": NodeRegistry.node_type,
    "license_no": NodeRegistry.license_no,
    "gstin": NodeRegistry.gstin,
    "district": NodeRegistry.district,
    "ufid": NodeRegistry.ufid,
    "status": NodeRegistry.status,
    "created_at": NodeRegistry.created_at,
}


def _new_premise_photo_rows(
    node_id: str, items: list[FirmPremisePhotoInput]
) -> list[FirmPremisePhoto]:
    return [
        FirmPremisePhoto(
            photo_id=str(ulid.new()),
            node_id=node_id,
            s3_key=item.s3_key,
            caption=item.caption,
        )
        for item in items
    ]


def _is_admin(actor: NodeRegistry) -> bool:
    """Admin users bypass district scoping in inspector endpoints."""
    return actor.node_type == NodeTypeEnum.ADMIN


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
        sort_by: str,
        sort_dir: str,
        actor: NodeRegistry | None = None,
    ) -> FirmListResponse:
        q = select(NodeRegistry).where(
            NodeRegistry.node_type.in_(INSPECTOR_MANAGED_TYPES)
        )
        if actor and not _is_admin(actor):
            covered = await get_inspector_district_ids(self._db, actor.node_id)
            # Empty set ⇒ an inspector with no assignment sees nothing.
            q = q.where(NodeRegistry.district_id.in_(covered or {""}))
        if status:
            q = q.where(NodeRegistry.status == status)

        count_q = select(func.count()).select_from(q.subquery())
        total = (await self._db.execute(count_q)).scalar_one()

        sort_column = FIRM_LIST_SORT_COLUMNS.get(sort_by, NodeRegistry.created_at)
        sort_expression = desc(sort_column) if sort_dir == "desc" else asc(sort_column)

        q = (
            q.options(
                selectinload(NodeRegistry.additional_licenses),
                selectinload(NodeRegistry.premise_photos),
            )
            .order_by(sort_expression, NodeRegistry.node_id.asc())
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
        await self._assert_in_scope(inspector, node)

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
            entity_type="node_registry",
            entity_id=node_id,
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
        await self._assert_in_scope(inspector, node)

        if node.status == NodeStatusEnum.APPROVED:
            raise ValueError("Cannot reject an already-approved firm")

        node.status = NodeStatusEnum.REJECTED
        node.rejection_reason = body.reason
        self._db.add(node)

        await self._write_audit(
            entity_type="node_registry",
            entity_id=node_id,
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
        district = await resolve_district(self._db, payload.district_id)
        # Inspectors can only create firms in a district they cover. Admins bypass.
        if not _is_admin(inspector):
            covered = await get_inspector_district_ids(self._db, inspector.node_id)
            if district.district_id not in covered:
                raise ValueError(
                    "You can only register firms in a district you are assigned to."
                )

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
            district=district.name,
            district_id=district.district_id,
            state=payload.state,
            pincode=payload.pincode,
            police_station=payload.police_station,
            contact_name=payload.contact_name,
            contact_phone=payload.contact_phone,
            contact_email=str(payload.contact_email),
            drug_license_doc=payload.drug_license_doc,
            gst_cert_doc=payload.gst_cert_doc,
            cin_doc_s3_key=payload.cin_doc_s3_key,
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
        for row in _new_premise_photo_rows(node_id, payload.premise_photos):
            self._db.add(row)

        # Per-molecule drug docs (manufacturers only). Inspector-/admin-initiated
        # firms are APPROVED immediately so these approvals also start PENDING
        # and go through the normal molecule-approval review flow.
        formulation_rows = await _validate_and_build_formulation_rows(
            self._db, node_id, payload.formulations
        )
        for row in formulation_rows:
            self._db.add(row)
        if formulation_rows:
            await self._db.flush()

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
            entity_type="node_registry",
            entity_id=node_id,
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

    async def update_firm(
        self,
        node_id: str,
        payload: InspectorUpdateFirmRequest,
        inspector: NodeRegistry,
        ip_address: str,
    ) -> FirmListItem:
        node = await self._get_firm(node_id, with_children=True)
        await self._assert_in_scope(inspector, node)

        if str(payload.contact_email).lower() != node.contact_email.lower():
            raise ValueError("Login email cannot be changed in direct inspector edit")

        old_value = {
            "node_type": node.node_type.value,
            "status": node.status.value,
            "trade_name": node.trade_name,
            "legal_name": node.legal_name,
            "license_no": node.license_no,
            "license_authority": node.license_authority,
            "license_validity": node.license_validity.isoformat(),
            "cin": node.cin,
            "gstin": node.gstin,
            "address": node.address,
            "district": node.district,
            "pincode": node.pincode,
            "police_station": node.police_station,
            "contact_name": node.contact_name,
            "contact_phone": node.contact_phone,
            "drug_license_doc": node.drug_license_doc,
            "gst_cert_doc": node.gst_cert_doc,
            "additional_licenses": [
                {"title": row.title, "license_no": row.license_no, "doc_s3_key": row.doc_s3_key}
                for row in node.additional_licenses
            ],
            "premise_photos": [row.s3_key for row in node.premise_photos],
        }

        for column in [
            ("license_no", payload.license_no),
        ] + ([("cin", payload.cin)] if payload.cin else []):
            name, value = column
            result = await self._db.execute(
                select(NodeRegistry).where(
                    getattr(NodeRegistry, name) == value,
                    NodeRegistry.node_id != node_id,
                )
            )
            if result.scalar_one_or_none():
                raise ValueError(f"A firm with this {name} is already registered")

        node.node_type = payload.node_type
        node.trade_name = payload.trade_name
        node.legal_name = payload.legal_name
        node.license_no = payload.license_no
        node.license_authority = payload.license_authority
        node.license_validity = payload.license_validity
        node.cin = payload.cin
        node.gstin = payload.gstin
        node.address = payload.address
        _district = await resolve_district(self._db, payload.district_id)
        if not _is_admin(inspector):
            covered = await get_inspector_district_ids(self._db, inspector.node_id)
            if _district.district_id not in covered:
                raise ValueError(
                    "You can only edit firms in a district you are assigned to."
                )
        node.district = _district.name
        node.district_id = _district.district_id
        node.state = payload.state
        node.pincode = payload.pincode
        node.police_station = payload.police_station
        node.contact_name = payload.contact_name
        node.contact_phone = payload.contact_phone
        node.drug_license_doc = payload.drug_license_doc
        node.gst_cert_doc = payload.gst_cert_doc
        node.cin_doc_s3_key = payload.cin_doc_s3_key
        self._db.add(node)

        for row in node.additional_licenses:
            await self._db.delete(row)
        for row in node.premise_photos:
            await self._db.delete(row)
        await self._db.flush()
        for row in _new_license_rows(node_id, payload.additional_licenses):
            self._db.add(row)
        for row in _new_premise_photo_rows(node_id, payload.premise_photos):
            self._db.add(row)
        await self._db.flush()

        await self._write_audit(
            entity_type="node_registry",
            entity_id=node_id,
            action=AuditActionEnum.UPDATE,
            actor_id=inspector.node_id,
            old_value=old_value,
            new_value={"action": "inspector_edit"},
            ip_address=ip_address,
        )

        updated = await self._get_firm(node_id, with_children=True)
        return FirmListItem.model_validate(updated)

    # ── Formulations ─────────────────────────────────────────────────────────

    async def list_formulations(self) -> FormulationListResponse:
        result = await self._db.execute(select(ProductMaster).order_by(ProductMaster.drug_code))
        rows = result.scalars().all()
        return FormulationListResponse(
            items=[FormulationItem.model_validate(r) for r in rows],
            total=len(rows),
        )

    async def create_formulation(
        self, payload: FormulationCreate, inspector: NodeRegistry, ip_address: str
    ) -> FormulationItem:
        existing = await self._db.get(ProductMaster, payload.drug_code)
        if existing:
            raise ValueError(f"Drug code {payload.drug_code} already exists")
        product = ProductMaster(**payload.model_dump())
        self._db.add(product)
        await self._db.flush()
        await self._db.refresh(product)
        snapshot = FormulationItem.model_validate(product).model_dump(mode="json")
        await self._write_audit(
            entity_type="product_master",
            entity_id=payload.drug_code,
            action=AuditActionEnum.CREATE,
            actor_id=inspector.node_id,
            old_value=None,
            new_value=snapshot,
            ip_address=ip_address,
        )
        return FormulationItem.model_validate(product)

    async def update_formulation(
        self, drug_code: str, payload: FormulationUpdate, inspector: NodeRegistry, ip_address: str
    ) -> FormulationItem:
        product = await self._db.get(ProductMaster, drug_code)
        if not product:
            raise LookupError(f"Formulation not found: {drug_code}")
        old = FormulationItem.model_validate(product).model_dump(mode="json")
        for field, value in payload.model_dump(exclude_none=True).items():
            setattr(product, field, value)
        self._db.add(product)
        await self._db.flush()
        await self._db.refresh(product)
        updated = FormulationItem.model_validate(product).model_dump(mode="json")
        await self._write_audit(
            entity_type="product_master",
            entity_id=drug_code,
            action=AuditActionEnum.UPDATE,
            actor_id=inspector.node_id,
            old_value=old,
            new_value=updated,
            ip_address=ip_address,
        )
        return FormulationItem.model_validate(product)

    async def delete_formulation(
        self, drug_code: str, inspector: NodeRegistry, ip_address: str
    ) -> None:
        product = await self._db.get(ProductMaster, drug_code)
        if not product:
            raise LookupError(f"Formulation not found: {drug_code}")
        references = []
        for table, label in [
            (BatchRegistry, "batch records"),
            (StockLedger, "stock ledger rows"),
            (TransactionLog, "transactions"),
        ]:
            result = await self._db.execute(
                select(func.count()).select_from(table).where(table.drug_code == drug_code)
            )
            if result.scalar_one():
                references.append(label)
        if references:
            raise ValueError(
                f"Formulation {drug_code} is in use by {', '.join(references)} and cannot be deleted"
            )

        snapshot = FormulationItem.model_validate(product).model_dump(mode="json")
        await self._db.delete(product)
        try:
            await self._db.flush()
        except IntegrityError as exc:
            raise ValueError(f"Formulation {drug_code} is still referenced and cannot be deleted") from exc
        await self._write_audit(
            entity_type="product_master",
            entity_id=drug_code,
            action=AuditActionEnum.UPDATE,
            actor_id=inspector.node_id,
            old_value=snapshot,
            new_value={"deleted": True},
            ip_address=ip_address,
        )

    # ── Helpers ───────────────────────────────────────────────────────────────

    async def _get_firm(self, node_id: str, with_children: bool = False) -> NodeRegistry:
        q = select(NodeRegistry).where(
            NodeRegistry.node_id == node_id,
            NodeRegistry.node_type.in_(INSPECTOR_MANAGED_TYPES),
        )
        if with_children:
            q = q.options(
                selectinload(NodeRegistry.additional_licenses),
                selectinload(NodeRegistry.premise_photos),
            )
        result = await self._db.execute(q)
        node = result.scalar_one_or_none()
        if not node:
            raise LookupError(f"Firm not found: {node_id}")
        return node

    async def _assert_in_scope(self, actor: NodeRegistry, firm: NodeRegistry) -> None:
        """Inspectors only act on firms in a district they are assigned to.

        Reads the inspector_district join table — the same source every other
        district gate uses — so a multi-district inspector can act across all
        of them, not only their primary district. Admins bypass.
        """
        if _is_admin(actor):
            return
        covered = await get_inspector_district_ids(self._db, actor.node_id)
        if firm.district_id not in covered:
            raise LookupError(
                f"Firm {firm.node_id} is not in a district you are assigned to"
            )

    async def _write_audit(
        self,
        entity_type: str,
        entity_id: str,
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
            entity_type=entity_type,
            entity_id=entity_id,
            old_value=old_value,
            new_value=new_value,
            logged_at=datetime.now(UTC),
        ))
