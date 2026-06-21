import logging
import secrets
import string
from datetime import UTC, datetime

import ulid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models.audit_log import AuditLog
from models.enums import (
    AuditActionEnum,
    DocVerificationStatusEnum,
    GstinVerificationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    NotificationKindEnum,
)
from models.firm_license import FirmLicense
from models.geography_district import GeographyDistrict
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.manufacturer_sku import ManufacturerSku
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from schemas.firms import (
    FirmLicenseInput,
    FormulationDraftInput,
    FirmReapplyRequest,
    FirmReapplyResponse,
    FirmRegisterRequest,
    FirmRegisterResponse,
)
from services.cognito_service import CognitoService
from services.notification_service import notify

logger = logging.getLogger(__name__)

# UFID prefix by node type — generated at approval, not registration
_UFID_PREFIX: dict[NodeTypeEnum, str] = {
    NodeTypeEnum.MANUFACTURER: "MFR",
    NodeTypeEnum.CF_AGENT: "CNF",
    NodeTypeEnum.WHOLESALER: "WHL",
    NodeTypeEnum.RETAILER: "RET",
    NodeTypeEnum.HOSPITAL: "HOSP",
    NodeTypeEnum.DE_ADDICTION_CENTER: "DAC",
    NodeTypeEnum.INSPECTOR: "INS",
}


def generate_ufid(node_type: NodeTypeEnum) -> str:
    """MFR-YYYYMMDD-XXXXX — call at approval time only."""
    prefix = _UFID_PREFIX.get(node_type, "FRM")
    date_part = datetime.now(UTC).strftime("%Y%m%d")
    random_part = ulid.new().str[-5:].upper()
    return f"{prefix}-{date_part}-{random_part}"


async def reviewer_node_ids(
    db: AsyncSession,
    *,
    state: str,
    district_id: str | None,
) -> list[str]:
    """Return the node_ids that should be notified when a firm-side
    workflow needs review.

    Routing rules (Phase 2):
      * state != "Punjab" → admins only.
      * state == "Punjab" + a district inspector exists → that inspector only.
      * state == "Punjab" + no district inspector → admins (fallback).

    The caller is expected to iterate the returned list and `notify(...)`
    each id.
    """
    if state == "Punjab" and district_id:
        inspector_id = (await db.execute(
            select(NodeRegistry.node_id).where(
                NodeRegistry.node_type == NodeTypeEnum.INSPECTOR,
                NodeRegistry.district_id == district_id,
                NodeRegistry.status == NodeStatusEnum.APPROVED,
            )
        )).scalar_one_or_none()
        if inspector_id:
            return [inspector_id]

    admin_ids = (await db.execute(
        select(NodeRegistry.node_id).where(NodeRegistry.node_type == NodeTypeEnum.ADMIN)
    )).scalars().all()
    return list(admin_ids)


async def resolve_district(db: AsyncSession, district_id: str) -> GeographyDistrict:
    """Look up a district by id; raise ValueError if not found or inactive.

    Callers use the returned row to populate both `node.district_id` and the
    denormalised `node.district` name column.
    """
    gd = (await db.execute(
        select(GeographyDistrict).where(GeographyDistrict.district_id == district_id)
    )).scalar_one_or_none()
    if gd is None:
        raise ValueError(f"Unknown district_id: {district_id}")
    if not gd.is_active:
        raise ValueError(f"District is inactive: {gd.name}")
    return gd


def generate_temp_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits
    while True:
        pwd = "".join(secrets.choice(alphabet) for _ in range(length))
        if any(c.isupper() for c in pwd) and any(c.islower() for c in pwd) and any(c.isdigit() for c in pwd):
            return pwd


async def _validate_and_build_formulation_rows(
    db: AsyncSession,
    mfr_node_id: str,
    drafts: list[FormulationDraftInput],
) -> list[ManufacturerMoleculeApproval]:
    """
    Build PENDING ManufacturerMoleculeApproval (+ ManufacturerSku) rows for the
    formulation drafts attached to a registration payload.

    Raises ValueError on duplicate drug_code in the request, unknown drug_code
    (not in product_master), or duplicate XLN id (already claimed by another firm).
    The caller adds the returned rows to the session.
    """
    if not drafts:
        return []

    # 1) No duplicate molecules within the same submission.
    seen_drugs: set[str] = set()
    seen_xln: set[str] = set()
    for d in drafts:
        if d.drug_code in seen_drugs:
            raise ValueError(
                f"Duplicate molecule '{d.drug_code}' in submission — declare each molecule once."
            )
        seen_drugs.add(d.drug_code)
        if d.xln_id in seen_xln:
            raise ValueError(
                f"Duplicate XLN ID '{d.xln_id}' in submission — each molecule needs its own XLN."
            )
        seen_xln.add(d.xln_id)

    # 2) Every drug_code must exist in product_master.
    existing_drugs = (await db.execute(
        select(ProductMaster.drug_code).where(ProductMaster.drug_code.in_(seen_drugs))
    )).scalars().all()
    missing = seen_drugs - set(existing_drugs)
    if missing:
        raise ValueError(
            f"Unknown drug code(s): {', '.join(sorted(missing))}"
        )

    # 3) Reject XLNs that another firm already owns.
    taken = (await db.execute(
        select(ManufacturerMoleculeApproval.xln_id).where(
            ManufacturerMoleculeApproval.xln_id.in_(seen_xln)
        )
    )).scalars().all()
    if taken:
        raise ValueError(
            f"XLN ID already in use: {', '.join(sorted(taken))}"
        )

    rows: list[ManufacturerMoleculeApproval] = []
    for d in drafts:
        approval_id = str(ulid.new())
        rows.append(ManufacturerMoleculeApproval(
            approval_id=approval_id,
            mfr_node_id=mfr_node_id,
            drug_code=d.drug_code,
            xln_id=d.xln_id,
            doc_s3_key=d.doc_s3_key,
            doc_expires_at=d.doc_expires_at,
        ))
        for sku in d.skus:
            db.add(ManufacturerSku(
                sku_id=str(ulid.new()),
                approval_id=approval_id,
                dosage_form=sku.dosage_form,
                strength_value=sku.strength_value,
                strength_unit=sku.strength_unit,
            ))
    return rows


async def _validate_and_build_authorization_rows(
    db: AsyncSession,
    node_id: str,
    drafts: list,
) -> list:
    """Build PENDING FirmDrugAuthorization rows for wholesaler/retailer
    registration drafts. Raises ValueError on duplicate or unknown drug_code.
    """
    if not drafts:
        return []
    from models.firm_drug_authorization import FirmDrugAuthorization

    seen: set[str] = set()
    for d in drafts:
        if d.drug_code in seen:
            raise ValueError(
                f"Duplicate drug '{d.drug_code}' in submission — declare each drug once."
            )
        seen.add(d.drug_code)

    existing = (await db.execute(
        select(ProductMaster.drug_code).where(ProductMaster.drug_code.in_(seen))
    )).scalars().all()
    missing = seen - set(existing)
    if missing:
        raise ValueError(f"Unknown drug code(s): {', '.join(sorted(missing))}")

    return [
        FirmDrugAuthorization(
            authorization_id=str(ulid.new()),
            node_id=node_id,
            drug_code=d.drug_code,
            doc_s3_key=d.doc_s3_key,
            doc_expires_at=d.doc_expires_at,
        )
        for d in drafts
    ]


def _new_license_rows(
    node_id: str, items: list[FirmLicenseInput]
) -> list[FirmLicense]:
    return [
        FirmLicense(
            license_id=str(ulid.new()),
            node_id=node_id,
            title=item.title,
            license_no=item.license_no,
            license_authority=item.license_authority,
            license_validity=item.license_validity,
            doc_s3_key=item.doc_s3_key,
            verification_status=DocVerificationStatusEnum.PENDING,
        )
        for item in items
    ]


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

        district = await resolve_district(self._db, payload.district_id)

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
            gstin_verification_status=GstinVerificationStatusEnum.PENDING,
            drug_license_verification_status=DocVerificationStatusEnum.PENDING,
            gst_cert_verification_status=DocVerificationStatusEnum.PENDING,
        )
        self._db.add(node)
        await self._db.flush()

        for row in _new_license_rows(node_id, payload.additional_licenses):
            self._db.add(row)

        # Per-molecule drug docs (manufacturers only — validated at the
        # schema layer). Each draft becomes a PENDING ManufacturerMoleculeApproval
        # plus any declared SKUs; inspectors review them after firm approval.
        formulation_rows = await _validate_and_build_formulation_rows(
            self._db, node_id, payload.formulations
        )
        for row in formulation_rows:
            self._db.add(row)
        if formulation_rows:
            await self._db.flush()

        # Per-drug authorizations (wholesalers / retailers only — validated at
        # the schema layer). Each becomes a PENDING FirmDrugAuthorization;
        # inspectors review them after firm approval.
        authorization_rows = await _validate_and_build_authorization_rows(
            self._db, node_id, payload.drug_authorizations
        )
        for row in authorization_rows:
            self._db.add(row)
        if authorization_rows:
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

        # Phase 2 routing: in-Punjab firms go to the district inspector if
        # one exists; outside-Punjab firms and Punjab districts without an
        # inspector fall back to admins.
        reviewers = await reviewer_node_ids(
            self._db,
            state=payload.state,
            district_id=district.district_id,
        )
        for reviewer_id in reviewers:
            await notify(
                self._db,
                node_id=reviewer_id,
                kind=NotificationKindEnum.FIRM_REGISTERED,
                title=f"New firm registered · {payload.trade_name}",
                body=(
                    f"{payload.node_type.value} from {district.name} submitted an application. "
                    "Open the Firms page to review documents and approve or reject."
                ),
                link="/admin/nodes?status=PENDING" if payload.state != "Punjab"
                     else "/inspector/firms?status=PENDING",
            )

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
        if payload.cin:
            checks.append(("cin", payload.cin))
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
        node.cin = payload.cin
        node.gstin = payload.gstin
        node.address = payload.address
        _reapply_district = await resolve_district(self._db, payload.district_id)
        node.district = _reapply_district.name
        node.district_id = _reapply_district.district_id
        node.state = payload.state
        node.pincode = payload.pincode
        node.police_station = payload.police_station
        node.contact_name = payload.contact_name
        node.contact_phone = payload.contact_phone
        node.drug_license_doc = payload.drug_license_doc
        node.gst_cert_doc = payload.gst_cert_doc
        node.cin_doc_s3_key = payload.cin_doc_s3_key
        node.status = NodeStatusEnum.PENDING
        node.rejection_reason = None
        # Reset verification — fresh data needs a fresh check
        node.gstin_verification_status = GstinVerificationStatusEnum.PENDING
        node.gstin_verification_notes = None
        node.drug_license_verification_status = DocVerificationStatusEnum.PENDING
        node.gst_cert_verification_status = DocVerificationStatusEnum.PENDING
        self._db.add(node)

        # Replace additional licenses wholesale — simpler than diffing
        existing = await self._db.execute(
            select(FirmLicense).where(FirmLicense.node_id == node.node_id)
        )
        for row in existing.scalars().all():
            await self._db.delete(row)
        await self._db.flush()
        for row in _new_license_rows(node.node_id, payload.additional_licenses):
            self._db.add(row)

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

    async def get_with_licenses(self, node_id: str) -> NodeRegistry | None:
        """Load a firm with its additional_licenses eagerly populated."""
        result = await self._db.execute(
            select(NodeRegistry)
            .where(NodeRegistry.node_id == node_id)
            .options(selectinload(NodeRegistry.additional_licenses))
        )
        return result.scalar_one_or_none()

    async def _assert_unique(self, payload: FirmRegisterRequest) -> None:
        checks = [
            ("license_no", payload.license_no),
            ("contact_email", str(payload.contact_email)),
        ]
        if payload.cin:
            checks.append(("cin", payload.cin))

        for column, value in checks:
            result = await self._db.execute(
                select(NodeRegistry).where(getattr(NodeRegistry, column) == value)
            )
            if result.scalar_one_or_none() is not None:
                raise ValueError(f"A firm with this {column} is already registered")
