"""
Inventory service — the core of the two-phase escrow flow.

Locking discipline (the single most important rule in this file):

    Every method that mutates the stock_ledger must acquire a row-level
    write lock on every ledger row it intends to read-then-write, with
    SELECT ... FOR UPDATE, BEFORE doing any qty arithmetic. The lock is
    held until the enclosing DB transaction commits.

    Without this, two concurrent dispatches of the same batch can both
    read qty_in_hand = 100, both write qty_in_hand - 50, and the ledger
    silently gains a non-existent 50 units. The CHECK (qty_in_hand >= 0)
    is a safety net for negative-stock bugs, not a substitute for locking.

    To avoid deadlocks we always lock ledger rows in a deterministic
    order: ascending (node_id, batch_id) tuple.
"""
import logging
import base64
import hashlib
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Iterable, Optional

import ulid
from fastapi import HTTPException, Request, status
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from models.audit_log import AuditLog
from models.batch_registry import BatchRegistry
from models.enums import (
    AckReasonCodeEnum,
    AuditActionEnum,
    DestructionStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    NotificationKindEnum,
    PaymentModeEnum,
    PrescriptionAnalysisStatusEnum,
    PrescriptionDateSourceEnum,
    ReturnReasonCodeEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from services import prescription_rules
from services.notification_service import notify
from services.preflight import Preflight, api_error
from services.prescription_service import (
    forget_document,
    record_use,
    resolve_prescription,
)
from models.cf_wholesaler_link import CfWholesalerLink
from models.enums import CfWholesalerLinkStatusEnum
from models.stock_destruction import StockDestruction
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from models.suspicious_movement_alert import SuspiciousMovementAlert
from models.transaction_acknowledgement import TransactionAcknowledgement
from models.transaction_log import TransactionLog
from models.customer_sale import CustomerSale
from models.prescription import Prescription
from schemas.inventory import (
    AcceptRequest,
    AcknowledgementResponse,
    BatchPreflightResponse,
    BatchPreviewSummary,
    BatchRegisterRequest,
    BatchResponse,
    BatchSnapshot,
    CancelRequest,
    CustomerSaleRequest,
    CustomerSaleResponse,
    DestructionRequestCreate,
    DestructionRequestResponse,
    DispensePreflightResponse,
    DispensePreviewSummary,
    ExpiryStockItem,
    ExpiryStockResponse,
    ExpiryStockTotals,
    OutwardDispatchRequest,
    PartySummary,
    PrescriptionSnapshot,
    RejectRequest,
    ReturnInitiateRequest,
    StockLedgerEntry,
    TransactionResponse,
    TransferPreflightResponse,
    TransferPreviewSummary,
)

logger = logging.getLogger(__name__)
NEAR_EXPIRY_DAYS = 30


# ── Errors ───────────────────────────────────────────────────────────────────

def _bad(code: str, message: str, *, field: str | None = None,
         params: dict[str, Any] | None = None,
         http: int = status.HTTP_400_BAD_REQUEST) -> HTTPException:
    return api_error(code, message, field=field, params=params, http=http)


def _fmt_date(value: date) -> str:
    return f"{value:%d %b %Y}"


def _constraint_message(exc: IntegrityError) -> str:
    return str(exc.orig) if exc.orig else str(exc)


_SAVE_CONFLICT_MESSAGE = (
    "This could not be saved because it conflicts with an existing record. "
    "Nothing was saved — review the details and try again."
)

NODE_TYPE_LABELS: dict[NodeTypeEnum, str] = {
    NodeTypeEnum.MANUFACTURER: "manufacturer",
    NodeTypeEnum.CF_AGENT: "C&F agent",
    NodeTypeEnum.SUPER_STOCKIST: "super stockist",
    NodeTypeEnum.DISTRIBUTOR: "distributor",
    NodeTypeEnum.WHOLESALER: "wholesaler",
    NodeTypeEnum.RETAILER: "retailer",
    NodeTypeEnum.HOSPITAL: "hospital",
    NodeTypeEnum.DE_ADDICTION_CENTER: "de-addiction centre",
    NodeTypeEnum.INSPECTOR: "inspector",
    NodeTypeEnum.ADMIN: "admin",
}


@dataclass
class _BatchCtx:
    sku: Any = None
    approval: Any = None
    drug: Optional[ProductMaster] = None
    # The manufacturer the batch belongs to. Equal to the caller for a
    # manufacturer; an out-of-state manufacturer when a C&F agent records
    # inventory on its behalf.
    principal: Optional[NodeRegistry] = None


@dataclass
class _TransferCtx:
    receiver: Optional[NodeRegistry] = None
    batch: Optional[BatchRegistry] = None
    qty: Optional[int] = None
    qty_in_hand: Optional[int] = None


@dataclass
class _DispenseCtx:
    batch: Optional[BatchRegistry] = None
    qty_in_hand: Optional[int] = None
    prescription: Optional[Prescription] = None
    validity: Optional[prescription_rules.ValidityRule] = None
    #: What the page says, held for this request only and never stored.
    reading: Optional[object] = None
    matched_prescriptions: int = 0


# ── Helpers ──────────────────────────────────────────────────────────────────

def _now() -> datetime:
    return datetime.now(UTC)


def _client_ip(request: Request) -> str:
    """
    Best-effort client IP. Falls back to the request socket if no proxy header.
    INET column rejects empty strings, so guarantee a non-empty value.
    """
    if request is None:
        return "0.0.0.0"
    fwd = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if fwd:
        return fwd
    if request.client and request.client.host:
        return request.client.host
    return "0.0.0.0"


# ── Supply-chain edges ─────────────────────────────────────────────────────
#
# The directed graph of who may dispatch stock to whom. A SALE is permitted
# along an edge; a RETURN is permitted along its reverse. This is the single
# source of truth for routing — extend it here rather than adding new
# node-type checks scattered through the dispatch/return entry points.
SUPPLY_EDGES: dict[NodeTypeEnum, set[NodeTypeEnum]] = {
    NodeTypeEnum.MANUFACTURER: {NodeTypeEnum.CF_AGENT, NodeTypeEnum.WHOLESALER, NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER},
    NodeTypeEnum.CF_AGENT: {NodeTypeEnum.WHOLESALER, NodeTypeEnum.RETAILER, NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER},
    NodeTypeEnum.WHOLESALER: {NodeTypeEnum.RETAILER, NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER},
    # Retailer outbound: a retailer dispatches to registered end-points
    # (hospitals, de-addiction centres). Sales to walk-in customers have no
    # UFID and are handled out-of-band via CustomerSale, not this graph.
    NodeTypeEnum.RETAILER: {
        NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER,
    },
}


def _patient_cipher() -> Fernet:
    """Return the configured patient-data cipher, with a stable local-dev fallback."""
    from core.config import get_settings
    configured = get_settings().patient_data_encryption_key.strip()
    if configured:
        return Fernet(configured.encode())
    # Keeps local/demo data unreadable at rest without pretending to be a KMS key.
    key = base64.urlsafe_b64encode(hashlib.sha256(b"dcts-local-dev-patient-data").digest())
    return Fernet(key)


def _encrypt_patient_value(value: str | None) -> str | None:
    return _patient_cipher().encrypt(value.encode()).decode() if value else None


def _mask_patient_value(encrypted: str | None, *, visible: int = 4) -> str | None:
    if not encrypted:
        return None
    try:
        value = _patient_cipher().decrypt(encrypted.encode()).decode()
    except (InvalidToken, ValueError):
        return "Masked"
    return ("*" * max(0, len(value) - visible)) + value[-visible:]


def _can_dispatch(from_type: NodeTypeEnum, to_type: NodeTypeEnum) -> bool:
    """True if `from_type` may send a SALE to `to_type`."""
    return to_type in SUPPLY_EDGES.get(from_type, set())


def _can_return(from_type: NodeTypeEnum, to_type: NodeTypeEnum) -> bool:
    """True if `from_type` may return stock to `to_type` (reverse of a supply edge)."""
    return from_type in SUPPLY_EDGES.get(to_type, set())


# ── Licence-validity guards ─────────────────────────────────────────────────
async def _assert_party_can_trade_batch(
    db: AsyncSession,
    node: NodeRegistry,
    batch: BatchRegistry,
    *,
    action: str,
) -> None:
    """Check the licence or authorization that applies to this batch and role."""
    if node.node_type == NodeTypeEnum.CF_AGENT:
        if node.license_validity < date.today():
            raise _bad(
                "DISTRIBUTION_LICENSE_EXPIRED",
                f"The distribution licence of {node.trade_name} expired on "
                f"{_fmt_date(node.license_validity)}. It must be renewed before {action}.",
                params={"firm": node.trade_name, "date": _fmt_date(node.license_validity)},
                http=status.HTTP_403_FORBIDDEN,
            )
    if node.node_type == NodeTypeEnum.MANUFACTURER:
        from services.manufacturer_formulation_service import assert_sku_dispatchable
        try:
            await assert_sku_dispatchable(db, batch.mfr_sku_id)
        except LookupError as exc:
            raise _bad("UNKNOWN_SKU", str(exc), field="batch_id", http=status.HTTP_404_NOT_FOUND) from exc
        except ValueError as exc:
            raise _bad("APPROVAL_NOT_ACTIVE", str(exc), field="batch_id",
                       params={"firm": node.trade_name}, http=status.HTTP_409_CONFLICT) from exc
        return

    from services.firm_drug_authorization_service import assert_drug_authorized
    try:
        await assert_drug_authorized(db, node, batch.drug_code)
    except ValueError as exc:
        from services.official_order_service import has_active_order_for_drug
        if not await has_active_order_for_drug(db, node.node_id, batch.drug_code):
            raise _bad("DRUG_NOT_AUTHORIZED", str(exc), field="batch_id",
                       params={"firm": node.trade_name}, http=status.HTTP_409_CONFLICT) from exc


async def _excess_crossing_details(
    db: AsyncSession,
    recipient: NodeRegistry,
    batch: BatchRegistry,
    qty: int,
) -> tuple[int, int, int] | None:
    """Return (cap, before, after) only when this receipt crosses its cap."""
    from models.manufacturer_sku import ManufacturerSku
    from services.stock_alert_service import EXCESS_DRUG_CODES, OSD_FORMS, get_excess_limits

    cap = (await get_excess_limits(db)).get(recipient.node_type)
    if cap is None or batch.drug_code not in EXCESS_DRUG_CODES:
        return None
    sku = await db.get(ManufacturerSku, batch.mfr_sku_id)
    if sku is None or getattr(sku.dosage_form, "value", sku.dosage_form) not in OSD_FORMS:
        return None

    before = int((await db.execute(
        select(func.coalesce(func.sum(StockLedger.qty_in_hand), 0))
        .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
        .join(ManufacturerSku, ManufacturerSku.sku_id == BatchRegistry.mfr_sku_id)
        .where(
            StockLedger.node_id == recipient.node_id,
            BatchRegistry.drug_code == batch.drug_code,
            ManufacturerSku.dosage_form.in_(OSD_FORMS),
        )
    )).scalar_one() or 0)
    after = before + qty
    return (cap, before, after) if before <= cap < after else None


# ── Service ──────────────────────────────────────────────────────────────────

class InventoryService:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    # ── Batch registration ──────────────────────────────────────────────

    async def register_batch(
        self,
        caller: NodeRegistry,
        payload: BatchRegisterRequest,
        request: Request,
    ) -> BatchResponse:
        """
        Create a production batch — the one place new stock enters the system.

        A manufacturer registers its own production. A C&F agent may also
        register a batch on behalf of an out-of-state manufacturer it has
        recorded: the batch belongs to that manufacturer, while the stock lands
        in the C&F agent's own ledger, because that is where Punjab's tracked
        chain starts.

        Effect (single DB transaction):
          - INSERT batch_registry row owned by the principal manufacturer
          - INSERT stock_ledger row for (holder, batch) with
            qty_in_hand = qty_produced
          - INSERT audit_log entry naming both parties
        """
        ctx = await self._check_batch(caller, payload, Preflight(collect=False))
        sku, approval, drug = ctx.sku, ctx.approval, ctx.drug
        principal = ctx.principal or caller
        on_behalf = principal.node_id != caller.node_id

        batch_id = str(ulid.new())
        now = _now()

        # Quantities are tracked atomically; packs are the unit of trade.
        qty_produced = payload.pack_size * payload.num_packs

        batch = BatchRegistry(
            batch_id=batch_id,
            manufacturer_id=principal.node_id,
            mfr_sku_id=sku.sku_id,
            drug_code=approval.drug_code,
            batch_no=payload.batch_no,
            brand_name=payload.brand_name,
            mfg_date=payload.mfg_date,
            expiry_date=payload.expiry_date,
            pack_size=payload.pack_size,
            qty_produced=qty_produced,
            qty_released=0,
            qty_destroyed=0,
        )
        self._db.add(batch)

        ledger = StockLedger(
            ledger_id=str(ulid.new()),
            node_id=caller.node_id,
            batch_id=batch_id,
            drug_code=approval.drug_code,
            qty_in_hand=qty_produced,
            last_txn_id=None,
            last_updated=now,
        )
        self._db.add(ledger)

        self._db.add(AuditLog(
            log_id=str(ulid.new()),
            node_id=caller.node_id,
            action=AuditActionEnum.CREATE,
            entity_type="batch_registry",
            entity_id=batch_id,
            old_value=None,
            new_value={
                "registered_by_node_id": caller.node_id,
                "manufacturer_id": principal.node_id,
                "on_behalf_of_external_manufacturer": on_behalf,
                "drug_code": approval.drug_code,
                "mfr_sku_id": sku.sku_id,
                "approval_id": approval.approval_id,
                "xln_id": approval.xln_id,
                "batch_no": payload.batch_no,
                "pack_size": payload.pack_size,
                "num_packs": payload.num_packs,
                "qty_produced": qty_produced,
                "mfg_date": payload.mfg_date.isoformat(),
                "expiry_date": payload.expiry_date.isoformat(),
            },
            user_agent=request.headers.get("user-agent") if request else None,
            logged_at=now,
        ))

        try:
            await self._db.commit()
        except IntegrityError as exc:
            await self._db.rollback()
            msg = _constraint_message(exc)
            if "uq_batch_manufacturer_batchno" in msg:
                raise _bad("DUPLICATE_BATCH",
                           f"Batch number {payload.batch_no} is already registered by your firm.",
                           field="batch_no", params={"batch_no": payload.batch_no},
                           http=status.HTTP_409_CONFLICT) from exc
            if "chk_batch_dates" in msg:
                raise _bad("INVALID_BATCH_DATES",
                           "The expiry date must be after the manufacture date.",
                           field="expiry_date") from exc
            if "chk_batch_pack_size" in msg:
                raise _bad("INVALID_QTY", "Pack size must be greater than zero.",
                           field="pack_size") from exc
            logger.exception("Unmapped integrity error while registering a batch")
            raise _bad("SAVE_CONFLICT", _SAVE_CONFLICT_MESSAGE,
                       http=status.HTTP_409_CONFLICT) from exc

        await self._db.refresh(batch)
        return self._to_batch_response(batch, drug, qty_in_hand=qty_produced)

    async def _check_batch(
        self,
        caller: NodeRegistry,
        payload: BatchRegisterRequest,
        pf: Preflight,
    ) -> _BatchCtx:
        """Business rules for batch creation, shared by save and preview.

        The SKU must exist, belong to the manufacturer the batch is registered
        for, and its parent molecule approval must be ACTIVE (the same gate is
        reused on outward dispatch). The batch number must be new for that
        manufacturer.

        A C&F agent may register for an out-of-state manufacturer it recorded.
        The stock then lands in the C&F agent's own ledger, so it must also
        hold a valid licence and an authorization for the drug.
        """
        from models.manufacturer_sku import ManufacturerSku
        from services.manufacturer_formulation_service import assert_sku_dispatchable

        ctx = _BatchCtx()
        principal = await self._resolve_batch_principal(caller, payload, pf)
        if principal is None:
            return ctx
        ctx.principal = principal

        ctx.sku = await self._db.get(ManufacturerSku, payload.mfr_sku_id)
        if ctx.sku is None:
            pf.block("UNKNOWN_SKU",
                     "The selected product (SKU) no longer exists. Refresh the page and select it again.",
                     field="mfr_sku_id", http=status.HTTP_404_NOT_FOUND)
        else:
            try:
                ctx.approval = await assert_sku_dispatchable(self._db, payload.mfr_sku_id)
            except LookupError as exc:
                pf.block("UNKNOWN_SKU", str(exc), field="mfr_sku_id",
                         http=status.HTTP_404_NOT_FOUND)
            except ValueError as exc:
                pf.block("APPROVAL_NOT_ACTIVE", str(exc), field="mfr_sku_id",
                         params={"firm": principal.trade_name},
                         http=status.HTTP_409_CONFLICT)

        if ctx.approval is not None and ctx.approval.mfr_node_id != principal.node_id:
            pf.block(
                "SKU_FORBIDDEN",
                "This product (SKU) does not belong to your firm."
                if principal.node_id == caller.node_id
                else "This product (SKU) does not belong to %s." % principal.trade_name,
                field="mfr_sku_id", http=status.HTTP_403_FORBIDDEN,
            )
            ctx.approval = None

        if ctx.approval is not None:
            # Drug is denormalised onto the batch from the approval.
            ctx.drug = await self._db.get(ProductMaster, ctx.approval.drug_code)
            if ctx.drug is None:
                pf.block("UNKNOWN_DRUG",
                         f"Drug {ctx.approval.drug_code} is not in the product master.",
                         http=status.HTTP_404_NOT_FOUND)
            elif caller.node_type == NodeTypeEnum.CF_AGENT:
                await self._check_cf_may_hold_drug(caller, ctx.drug.drug_code, pf)

        duplicate = await self._db.scalar(
            select(func.count(BatchRegistry.batch_id)).where(
                BatchRegistry.manufacturer_id == principal.node_id,
                BatchRegistry.batch_no == payload.batch_no,
            )
        )
        if duplicate:
            owner = ("by your firm." if principal.node_id == caller.node_id
                     else "for %s." % principal.trade_name)
            pf.block("DUPLICATE_BATCH",
                     f"Batch number {payload.batch_no} is already registered {owner}",
                     field="batch_no", params={"batch_no": payload.batch_no},
                     http=status.HTTP_409_CONFLICT)

        today = date.today()
        if payload.expiry_date <= today:
            pf.warn("BATCH_ALREADY_EXPIRED",
                    f"The expiry date {_fmt_date(payload.expiry_date)} has already passed. "
                    "Stock from an expired batch cannot be dispatched.",
                    field="expiry_date", params={"date": _fmt_date(payload.expiry_date)})
        elif payload.expiry_date <= today + timedelta(days=NEAR_EXPIRY_DAYS):
            pf.warn("NEAR_EXPIRY",
                    f"This batch expires on {_fmt_date(payload.expiry_date)}, within {NEAR_EXPIRY_DAYS} days.",
                    field="expiry_date",
                    params={"date": _fmt_date(payload.expiry_date), "days": NEAR_EXPIRY_DAYS})
        if payload.mfg_date > today:
            pf.warn("MFG_DATE_IN_FUTURE",
                    f"The manufacture date {_fmt_date(payload.mfg_date)} is in the future.",
                    field="mfg_date", params={"date": _fmt_date(payload.mfg_date)})
        return ctx

    async def _resolve_batch_principal(
        self,
        caller: NodeRegistry,
        payload: BatchRegisterRequest,
        pf: Preflight,
    ) -> Optional[NodeRegistry]:
        """Which manufacturer this batch belongs to, and may the caller do it?

        Returns None when the caller may not register this batch at all, in
        which case `pf` already carries the blocking issue.
        """
        if caller.node_type == NodeTypeEnum.MANUFACTURER:
            if payload.mfr_node_id and payload.mfr_node_id != caller.node_id:
                pf.block(
                    "MANUFACTURER_FORBIDDEN",
                    "A manufacturer can only register its own batches.",
                    field="mfr_node_id", http=status.HTTP_403_FORBIDDEN,
                )
                return None
            return caller

        if caller.node_type == NodeTypeEnum.CF_AGENT:
            if not payload.mfr_node_id:
                pf.block(
                    "MANUFACTURER_REQUIRED",
                    "Choose the out-of-state manufacturer this batch came from.",
                    field="mfr_node_id",
                )
                return None
            from services.external_manufacturer_service import load_acting_manufacturer
            principal = await pf.capture(
                load_acting_manufacturer(self._db, caller, payload.mfr_node_id)
            )
            if principal is not None and caller.license_validity < date.today():
                pf.block(
                    "DISTRIBUTION_LICENSE_EXPIRED",
                    f"Your distribution licence expired on "
                    f"{_fmt_date(caller.license_validity)}. Renew it before creating inventory.",
                    params={"firm": caller.trade_name,
                            "date": _fmt_date(caller.license_validity)},
                    http=status.HTTP_403_FORBIDDEN,
                )
            # Recording the manufacturer rejects an already-expired licence,
            # but a principal recorded months ago may have lapsed since. New
            # production cannot be booked against a lapsed licence.
            if principal is not None and principal.license_validity < date.today():
                pf.block(
                    "PRINCIPAL_LICENSE_EXPIRED",
                    f"{principal.trade_name}'s manufacturing licence expired on "
                    f"{_fmt_date(principal.license_validity)}. It cannot be used "
                    f"for new batches.",
                    params={"firm": principal.trade_name,
                            "date": _fmt_date(principal.license_validity)},
                    http=status.HTTP_403_FORBIDDEN,
                )
            return principal

        pf.block(
            "ROLE_FORBIDDEN",
            "Only manufacturers and C&F agents can register batches.",
            http=status.HTTP_403_FORBIDDEN,
        )
        return None

    async def _check_cf_may_hold_drug(
        self, cf_agent: NodeRegistry, drug_code: str, pf: Preflight,
    ) -> None:
        """A C&F agent registering inventory ends up holding the stock, so it
        needs the same drug authorization it would need to receive it."""
        from services.firm_drug_authorization_service import assert_drug_authorized
        try:
            await assert_drug_authorized(self._db, cf_agent, drug_code)
        except ValueError as exc:
            from services.official_order_service import has_active_order_for_drug
            if not await has_active_order_for_drug(self._db, cf_agent.node_id, drug_code):
                pf.block("DRUG_NOT_AUTHORIZED", str(exc), field="mfr_sku_id",
                         params={"firm": cf_agent.trade_name},
                         http=status.HTTP_409_CONFLICT)

    async def validate_batch(
        self, caller: NodeRegistry, payload: BatchRegisterRequest,
    ) -> BatchPreflightResponse:
        """Preview a batch registration: run every rule, write nothing."""
        pf = Preflight(collect=True)
        ctx = await self._check_batch(caller, payload, pf)
        strength = dosage_form = None
        if ctx.sku is not None:
            # Columns are plain strings but may hold str-enum members; use the raw value.
            value = f"{ctx.sku.strength_value:f}".rstrip("0").rstrip(".")
            unit = getattr(ctx.sku.strength_unit, "value", ctx.sku.strength_unit)
            strength = f"{value} {unit}"
            dosage_form = getattr(ctx.sku.dosage_form, "value", ctx.sku.dosage_form)
        summary = BatchPreviewSummary(
            manufacturer_name=ctx.principal.trade_name if ctx.principal else None,
            manufacturer_state=ctx.principal.state if ctx.principal else None,
            drug_code=ctx.drug.drug_code if ctx.drug else None,
            drug_generic_name=ctx.drug.generic_name if ctx.drug else None,
            drug_schedule=ctx.drug.schedule_class if ctx.drug else None,
            dosage_form=dosage_form,
            strength=strength,
            xln_id=ctx.approval.xln_id if ctx.approval else None,
            batch_no=payload.batch_no,
            brand_name=payload.brand_name,
            mfg_date=payload.mfg_date,
            expiry_date=payload.expiry_date,
            pack_size=payload.pack_size,
            num_packs=payload.num_packs,
            qty_units=payload.pack_size * payload.num_packs,
            shelf_life_days=(payload.expiry_date - payload.mfg_date).days,
        )
        response = BatchPreflightResponse(
            ok=pf.ok, errors=pf.errors, warnings=pf.warnings, summary=summary,
        )
        self._discard_pending_writes()
        return response

    async def list_batches(self, caller: NodeRegistry) -> list[BatchResponse]:
        """Batches the caller registered.

        A manufacturer's own production carries its node id in
        `manufacturer_id`. A C&F agent's on-behalf batches carry the
        principal's, so matching the caller alone hides every batch it has
        just booked.
        """
        scope = BatchRegistry.manufacturer_id == caller.node_id
        if caller.node_type == NodeTypeEnum.CF_AGENT:
            principals = select(NodeRegistry.node_id).where(
                NodeRegistry.is_external_manufacturer.is_(True),
                NodeRegistry.created_by_node_id == caller.node_id,
            )
            scope = or_(scope, BatchRegistry.manufacturer_id.in_(principals))

        result = await self._db.execute(
            select(BatchRegistry, ProductMaster, StockLedger)
            .join(ProductMaster, BatchRegistry.drug_code == ProductMaster.drug_code)
            .outerjoin(
                StockLedger,
                and_(
                    StockLedger.batch_id == BatchRegistry.batch_id,
                    # The holder, which for an on-behalf batch is the C&F.
                    StockLedger.node_id == caller.node_id,
                ),
            )
            .where(scope)
            .order_by(BatchRegistry.created_at.desc())
        )
        out: list[BatchResponse] = []
        for batch, drug, ledger in result.all():
            qty_in_hand = ledger.qty_in_hand if ledger else 0
            out.append(self._to_batch_response(batch, drug, qty_in_hand))
        return out

    # ── Outward dispatch (Manufacturer/C&F → downstream) ─────────────────

    async def dispatch_outward(
        self,
        sender: NodeRegistry,
        payload: OutwardDispatchRequest,
        request: Request,
    ) -> TransactionResponse:
        """
        A node ships stock downstream along an allowed supply edge
        (see SUPPLY_EDGES). Today: Manufacturer → C&F / Wholesaler, and
        C&F → Wholesaler.

        Two-phase escrow:
          - On INITIATED: sender's ledger is decremented; receiver is NOT yet
            credited. The qty sits 'in transit', visible on the txn row only.
          - The transaction_log row is INITIATED until the receiver acts.

        Effect (single DB transaction, with FOR UPDATE on sender's ledger):
          - validate sender→receiver edge, recipient APPROVED
          - SELECT FOR UPDATE on (sender, batch) ledger row
          - check qty_in_hand >= qty
          - INSERT transaction_log: txn_type=SALE, status=INITIATED
          - UPDATE sender ledger: qty_in_hand -= qty
          - UPDATE batch_registry: qty_released += qty  (manufacturer origin only)
          - INSERT audit_log

        qty_released accounting: the batch counter only moves when the
        *manufacturer* dispatches its own stock. A reseller (C&F) passing
        goods onward leaves qty_released untouched — the units were already
        counted as released when they first left the manufacturer.
        """
        ctx = await self._check_dispatch(sender, payload, Preflight(collect=False))
        receiver, batch, qty = ctx.receiver, ctx.batch, ctx.qty
        is_manufacturer_origin = sender.node_type == NodeTypeEnum.MANUFACTURER

        return await self._create_transit_txn(
            txn_type=TxnTypeEnum.SALE,
            sender=sender,
            receiver=receiver,
            batch=batch,
            qty=qty,
            invoice_no=payload.invoice_no,
            invoice_date=payload.invoice_date,
            challan_ref=payload.challan_ref,
            vehicle_no=payload.vehicle_no,
            logistics_partner=payload.logistics_partner,
            logistics_phone=payload.logistics_phone,
            reason_note=payload.reason_note,
            original_txn_id=None,
            invoice_doc_s3_key=payload.invoice_doc_s3_key,
            eway_bill_s3_key=payload.eway_bill_s3_key,
            payment_mode=payload.payment_mode,
            payment_reference=payload.payment_reference,
            payment_proof_s3_key=payload.payment_proof_s3_key,
            cheque_no=payload.cheque_no,
            cheque_image_s3_key=payload.cheque_image_s3_key,
            update_qty_released_delta=(+qty if is_manufacturer_origin else 0),
            request=request,
        )

    async def _check_dispatch(
        self,
        sender: NodeRegistry,
        payload: OutwardDispatchRequest,
        pf: Preflight,
    ) -> _TransferCtx:
        """Business rules for an outward dispatch, shared by save and preview."""
        ctx = _TransferCtx()
        receiver = await pf.capture(self._lookup_node_by_ufid(payload.to_ufid))
        ctx.receiver = receiver
        if receiver is not None:
            if not _can_dispatch(sender.node_type, receiver.node_type):
                pf.block(
                    "UNSUPPORTED_DESTINATION",
                    f"A {NODE_TYPE_LABELS[sender.node_type]} cannot dispatch stock to a "
                    f"{NODE_TYPE_LABELS[receiver.node_type]} ({receiver.trade_name}).",
                    field="to_ufid",
                    params={
                        "from_type": sender.node_type.value,
                        "to_type": receiver.node_type.value,
                        "firm": receiver.trade_name,
                    },
                )
            if receiver.status != NodeStatusEnum.APPROVED:
                pf.block("FIRM_NOT_APPROVED",
                         f"{receiver.trade_name} is not an approved firm and cannot receive stock.",
                         field="to_ufid", params={"firm": receiver.trade_name},
                         http=status.HTTP_403_FORBIDDEN)
            if receiver.node_id == sender.node_id:
                pf.block("SAME_NODE", "You cannot dispatch stock to your own firm.",
                         field="to_ufid")
            # A C&F may only ship to a wholesaler it has an APPROVED partnership
            # link with — that link subsystem is the gate for this trade edge.
            if (sender.node_type == NodeTypeEnum.CF_AGENT
                    and receiver.node_type == NodeTypeEnum.WHOLESALER):
                await pf.capture(self._assert_cf_wholesaler_link(sender, receiver))

        if sender.node_type == NodeTypeEnum.MANUFACTURER:
            # Manufacturer can only dispatch a batch it produced.
            batch = await pf.capture(self._load_owned_batch(sender.node_id, payload.batch_id))
        else:
            # A reseller dispatches stock it holds in its own ledger.
            batch = await pf.capture(self._load_batch(payload.batch_id))
        ctx.batch = batch
        if batch is None:
            return ctx
        # Packs are the unit of trade — convert to atomic units for the ledger.
        ctx.qty = payload.num_packs * batch.pack_size

        # Licence / molecule approval / drug authorization for both parties.
        await pf.capture(_assert_party_can_trade_batch(
            self._db, sender, batch, action="dispatching stock"))
        if receiver is not None:
            await pf.capture(_assert_party_can_trade_batch(
                self._db, receiver, batch, action="receiving stock"))

        if batch.expiry_date < date.today():
            pf.block("BATCH_EXPIRED",
                     f"Batch {batch.batch_no} expired on {_fmt_date(batch.expiry_date)} and cannot be "
                     "dispatched. Submit a destruction request instead.",
                     field="batch_id",
                     params={"batch_no": batch.batch_no, "date": _fmt_date(batch.expiry_date)})
        else:
            self._warn_near_expiry(pf, batch)

        await self._check_active_destruction(pf, sender.node_id, batch, action="dispatching")
        ctx.qty_in_hand = await self._check_stock(pf, sender.node_id, batch, ctx.qty, field="num_packs")
        await self._check_txn_invoice(pf, sender.node_id, payload.invoice_no, payload.invoice_date)

        if pf.collect and receiver is not None:
            crossing = await _excess_crossing_details(self._db, receiver, batch, ctx.qty)
            if crossing is not None:
                cap, before, after = crossing
                pf.warn("RECEIVER_STOCK_CAP",
                        f"When {receiver.trade_name} accepts this shipment its stock of this drug "
                        f"will be {after} units, above the {cap}-unit limit. A suspicious-movement "
                        "alert will be raised for the regulator.",
                        field="num_packs",
                        params={"firm": receiver.trade_name, "cap": cap, "before": before, "after": after})
        return ctx

    async def validate_dispatch(
        self, sender: NodeRegistry, payload: OutwardDispatchRequest,
    ) -> TransferPreflightResponse:
        """Preview an outward dispatch: run every rule, write nothing."""
        pf = Preflight(collect=True)
        ctx = await self._check_dispatch(sender, payload, pf)
        return await self._transfer_preflight_response(
            pf, TxnTypeEnum.SALE, sender, payload.num_packs, ctx)

    async def _transfer_preflight_response(
        self,
        pf: Preflight,
        txn_type: TxnTypeEnum,
        sender: NodeRegistry,
        num_packs: int,
        ctx: _TransferCtx,
    ) -> TransferPreflightResponse:
        summary = TransferPreviewSummary(
            txn_type=txn_type,
            sender=self._party(sender),
            receiver=self._party(ctx.receiver) if ctx.receiver else None,
            batch=await self._batch_snapshot(ctx.batch) if ctx.batch else None,
            num_packs=num_packs,
            qty_units=ctx.qty,
            qty_in_hand_before=ctx.qty_in_hand,
            qty_in_hand_after=(
                ctx.qty_in_hand - ctx.qty
                if ctx.qty_in_hand is not None and ctx.qty is not None else None
            ),
        )
        response = TransferPreflightResponse(
            ok=pf.ok, errors=pf.errors, warnings=pf.warnings, summary=summary,
        )
        self._discard_pending_writes()
        return response

    # ── Customer sale (retailer → walk-in consumer, terminal) ───────────

    async def sell_to_customer(
        self,
        seller: NodeRegistry,
        payload: CustomerSaleRequest,
        request: Request,
    ) -> CustomerSaleResponse:
        """
        A RETAILER sells stock to an end consumer who has no UFID.

        Single-phase and terminal: there is no receiving node to acknowledge,
        so the retailer's ledger is decremented immediately and the goods leave
        the tracked chain. Recorded in customer_sale (not transaction_log).

        Effect (single DB transaction, FOR UPDATE on the retailer's ledger):
          - validate seller is an APPROVED retailer
          - guard batch expiry, active destruction request, drug authorization
          - SELECT FOR UPDATE on (retailer, batch) ledger row, check qty
          - INSERT customer_sale, decrement ledger, INSERT audit_log
        batch_registry.qty_released is untouched — the units were counted as
        released when they first left the manufacturer.
        """
        ctx = await self._check_dispense(seller, payload, Preflight(collect=False))
        batch = ctx.batch
        qty = payload.units_dispensed

        # Lock + re-validate the stock on hand; it may have changed since the check.
        ledger_row = await self._lock_ledger_row(seller.node_id, batch.batch_id)
        if ledger_row is None or ledger_row.qty_in_hand < qty:
            available = ledger_row.qty_in_hand if ledger_row else 0
            raise _bad(
                "STOCK_INSUFFICIENT",
                f"Only {available} units of batch {batch.batch_no} are in hand, "
                f"but {qty} were requested.",
                field="units_dispensed",
                params={"batch_no": batch.batch_no, "available_units": available, "requested_units": qty},
            )

        now = _now()
        sale_id = str(ulid.new())
        ip = _client_ip(request)
        user_agent = request.headers.get("user-agent") if request else None

        sale = CustomerSale(
            sale_id=sale_id,
            retailer_node_id=seller.node_id,
            batch_id=batch.batch_id,
            drug_code=batch.drug_code,
            qty=qty,
            customer_name=payload.customer_name,
            patient_mobile_encrypted=_encrypt_patient_value(payload.patient_mobile),
            patient_aadhaar_encrypted=_encrypt_patient_value(payload.patient_aadhaar),
            prescriber_name=payload.prescriber_name,
            prescriber_registration_no=payload.prescriber_registration_no,
            prescription_doc_s3_key=payload.prescription_doc_s3_key,
            prescription_id=(
                ctx.prescription.prescription_id if ctx.prescription else None
            ),
            invoice_no=payload.invoice_no,
            invoice_date=payload.invoice_date,
            logged_by=seller.node_id,
            sold_at=now,
            ip_address=ip,
        )
        self._db.add(sale)

        ledger_row.qty_in_hand -= qty
        ledger_row.last_updated = now

        self._db.add(AuditLog(
            log_id=str(ulid.new()),
            node_id=seller.node_id,
            action=AuditActionEnum.CREATE,
            entity_type="customer_sale",
            entity_id=sale_id,
            old_value=None,
            new_value={
                "retailer_node_id": seller.node_id,
                "batch_id": batch.batch_id,
                "qty": qty,
                "customer_name": payload.customer_name,
                "invoice_no": payload.invoice_no,
                "prescriber_name": payload.prescriber_name,
                "prescription_document_attached": True,
                "prescription_id": (
                    ctx.prescription.prescription_id if ctx.prescription else None
                ),
                "prescription_date": (
                    ctx.prescription.prescription_date.isoformat()
                    if ctx.prescription and ctx.prescription.prescription_date else None
                ),
            },
            user_agent=user_agent,
            logged_at=now,
        ))

        try:
            await self._db.commit()
        except IntegrityError as exc:
            await self._db.rollback()
            msg = _constraint_message(exc)
            if "uq_customer_sale_invoice" in msg:
                raise _bad(
                    "DUPLICATE_INVOICE",
                    f"Bill number {payload.invoice_no} dated {_fmt_date(payload.invoice_date)} "
                    "has already been used for another dispensing record.",
                    field="invoice_no",
                    params={"invoice_no": payload.invoice_no, "date": _fmt_date(payload.invoice_date)},
                    http=status.HTTP_409_CONFLICT,
                ) from exc
            if "chk_stock_non_negative" in msg:
                raise _bad("STOCK_CHANGED",
                           "Stock of this batch changed while saving (another transaction used it). "
                           "Nothing was saved — check the available stock and try again.",
                           field="units_dispensed", http=status.HTTP_409_CONFLICT) from exc
            logger.exception("Unmapped integrity error while recording a dispense")
            raise _bad("SAVE_CONFLICT", _SAVE_CONFLICT_MESSAGE,
                       http=status.HTTP_409_CONFLICT) from exc

        # After the commit: the re-use rule reads this, and a failure to record
        # it must not unwind a sale that is already on the books. The image is
        # dropped at the same point — it has been read, and keeping it would
        # mean holding patient data for no operational purpose.
        if ctx.prescription is not None:
            await record_use(
                ctx.prescription.prescription_id,
                drug_code=batch.drug_code,
                node_id=seller.node_id,
                sale_id=sale_id,
                when=now,
            )
        await forget_document(payload.prescription_doc_s3_key)

        drug_map = await self._drug_name_map({batch.drug_code})
        drug = drug_map.get(batch.drug_code)
        return CustomerSaleResponse(
            sale_id=sale_id,
            retailer_node_id=seller.node_id,
            batch_id=batch.batch_id,
            batch_no=batch.batch_no,
            drug_code=batch.drug_code,
            drug_generic_name=drug.generic_name if drug else None,
            qty=qty,
            customer_name=payload.customer_name,
            patient_mobile_masked=_mask_patient_value(sale.patient_mobile_encrypted),
            patient_aadhaar_masked=_mask_patient_value(sale.patient_aadhaar_encrypted),
            prescriber_name=payload.prescriber_name,
            prescriber_registration_no=payload.prescriber_registration_no,
            prescription_doc_s3_key=payload.prescription_doc_s3_key,
            invoice_no=payload.invoice_no,
            invoice_date=payload.invoice_date,
            sold_at=now,
        )

    async def list_customer_sales(
        self,
        seller: NodeRegistry,
        *,
        limit: int = 50,
        offset: int = 0,
    ) -> list[CustomerSaleResponse]:
        """Customer sales logged by a retailer, most recent first."""
        rows = (
            await self._db.execute(
                select(CustomerSale, BatchRegistry, ProductMaster)
                .join(BatchRegistry, CustomerSale.batch_id == BatchRegistry.batch_id)
                .join(ProductMaster, CustomerSale.drug_code == ProductMaster.drug_code)
                .where(CustomerSale.retailer_node_id == seller.node_id)
                .order_by(CustomerSale.sold_at.desc())
                .limit(limit)
                .offset(offset)
            )
        ).all()
        return [
            CustomerSaleResponse(
                sale_id=sale.sale_id,
                retailer_node_id=sale.retailer_node_id,
                batch_id=sale.batch_id,
                batch_no=batch.batch_no,
                drug_code=sale.drug_code,
                drug_generic_name=drug.generic_name,
                qty=sale.qty,
                customer_name=sale.customer_name,
                patient_mobile_masked=_mask_patient_value(sale.patient_mobile_encrypted),
                patient_aadhaar_masked=_mask_patient_value(sale.patient_aadhaar_encrypted),
                prescriber_name=sale.prescriber_name,
                prescriber_registration_no=sale.prescriber_registration_no,
                prescription_doc_s3_key=sale.prescription_doc_s3_key,
                invoice_no=sale.invoice_no,
                invoice_date=sale.invoice_date,
                sold_at=sale.sold_at,
            )
            for sale, batch, drug in rows
        ]

    _DISPENSING_TYPES = (
        NodeTypeEnum.RETAILER,
        NodeTypeEnum.HOSPITAL,
        NodeTypeEnum.DE_ADDICTION_CENTER,
    )

    async def _check_dispense(
        self,
        seller: NodeRegistry,
        payload: CustomerSaleRequest,
        pf: Preflight,
    ) -> _DispenseCtx:
        """Business rules for patient dispensing, shared by save and preview."""
        ctx = _DispenseCtx()
        if seller.node_type not in self._DISPENSING_TYPES:
            pf.block("ROLE_FORBIDDEN",
                     "Only retailers, hospitals and de-addiction centres can dispense to patients.",
                     http=status.HTTP_403_FORBIDDEN)
            return ctx
        if seller.status != NodeStatusEnum.APPROVED:
            pf.block("FIRM_NOT_APPROVED", "Your firm is not approved to dispense stock.",
                     params={"firm": seller.trade_name}, http=status.HTTP_403_FORBIDDEN)

        batch = await pf.capture(self._load_batch(payload.batch_id))
        ctx.batch = batch
        if batch is None:
            return ctx
        await pf.capture(_assert_party_can_trade_batch(
            self._db, seller, batch, action="dispensing stock"))

        if batch.expiry_date < date.today():
            pf.block("BATCH_EXPIRED",
                     f"Batch {batch.batch_no} expired on {_fmt_date(batch.expiry_date)} and cannot be "
                     "dispensed. Return it to your supplier or request destruction instead.",
                     field="batch_id",
                     params={"batch_no": batch.batch_no, "date": _fmt_date(batch.expiry_date)})
        else:
            self._warn_near_expiry(pf, batch)

        # An active destruction request locks the batch from any movement.
        await self._check_active_destruction(pf, seller.node_id, batch, action="dispensing")
        ctx.qty_in_hand = await self._check_stock(
            pf, seller.node_id, batch, payload.units_dispensed, field="units_dispensed")

        duplicate = await self._db.scalar(
            select(func.count(CustomerSale.sale_id)).where(
                CustomerSale.retailer_node_id == seller.node_id,
                CustomerSale.invoice_no == payload.invoice_no,
                CustomerSale.invoice_date == payload.invoice_date,
            )
        )
        if duplicate:
            pf.block("DUPLICATE_INVOICE",
                     f"Bill number {payload.invoice_no} dated {_fmt_date(payload.invoice_date)} "
                     "has already been used for another dispensing record.",
                     field="invoice_no",
                     params={"invoice_no": payload.invoice_no, "date": _fmt_date(payload.invoice_date)},
                     http=status.HTTP_409_CONFLICT)

        await self._check_prescription(pf, seller, payload, ctx)
        return ctx

    async def _check_prescription(
        self,
        pf: Preflight,
        seller: NodeRegistry,
        payload: CustomerSaleRequest,
        ctx: _DispenseCtx,
    ) -> None:
        """Read the attached prescription and apply the dispensing rules to it.

        Reading happens here, on the shared path, so the preview the pharmacist
        confirms is the same reading the save is checked against: the document
        is identified by its bytes, so the save reuses the stored reading
        instead of paying for a second one.
        """
        doc_key = payload.prescription_doc_s3_key
        if not doc_key:
            # Only reachable from the preview, where the document is optional.
            pf.warn("RX_NOT_ATTACHED",
                    "Attach the prescription to have it checked before you dispense.",
                    field="prescription_doc_s3_key")
            return

        drug = await self._db.get(ProductMaster, ctx.batch.drug_code) if ctx.batch else None
        rule = await prescription_rules.load_validity_rule(
            self._db, drug.schedule_class if drug else None,
        )
        ctx.validity = rule

        resolved = await resolve_prescription(
            self._db,
            s3_key=doc_key,
            node_id=seller.node_id,
            manual_date=payload.prescription_date,
        )

        if resolved.prescription is None:
            # The upload could not be opened, which is not the same as the
            # model failing to read it. The date rules still apply to whatever
            # the pharmacist typed, so they run against an unsaved stand-in.
            pf.warn("RX_NOT_READ",
                    "The attached prescription could not be opened for checking. "
                    "Enter the date written on it and check it by hand.",
                    field="prescription_doc_s3_key")
            prescription_rules.evaluate(
                pf,
                Prescription(
                    prescription_id="",
                    sha256="",
                    analysis_status=PrescriptionAnalysisStatusEnum.SKIPPED,
                    prescription_date=payload.prescription_date,
                    date_source=(
                        PrescriptionDateSourceEnum.MANUAL
                        if payload.prescription_date else None
                    ),
                    use_count=0,
                    first_seen_by_node_id=seller.node_id,
                ),
                rule=rule,
            )
            return

        prescription = resolved.prescription
        ctx.prescription = prescription
        ctx.reading = resolved.reading

        # Layer 1: another prescription whose patient, date, drugs and doctor
        # agree on three of the four. One stored digest matching is what that
        # means, so this stays an indexed lookup.
        matched = await prescription_rules.find_matching_prescriptions(
            self._db,
            digests=resolved.digests,
            exclude_prescription_id=prescription.prescription_id,
        )
        # Scoped to the drug being dispensed: the same prescription used again
        # for a different molecule is ordinary practice.
        prior_uses = await prescription_rules.find_prior_uses(
            self._db,
            prescription_id=prescription.prescription_id,
            matched_ids=matched,
            drug_code=ctx.batch.drug_code if ctx.batch else "",
            rule=rule,
        )
        ctx.matched_prescriptions = len(matched)

        # Layer 2: the stamp blocks on its own; this only says whether it is
        # the only prescription carrying it.
        stamp_shared_with = await prescription_rules.count_sharing_stamp(
            self._db,
            stamp_digest=prescription.stamp_digest,
            exclude_prescription_id=prescription.prescription_id,
        ) if prescription.dispensed_stamp_detected else 0

        prescription_rules.evaluate(
            pf, prescription,
            rule=rule,
            prior_uses=prior_uses,
            drug_name=drug.generic_name if drug else None,
            read_drug_names=[
                entry.get("name", "")
                for entry in (resolved.reading.drugs if resolved.reading else None) or []
                if entry.get("name")
            ],
            stamp_shared_with=stamp_shared_with,
        )

    @staticmethod
    def _prescription_snapshot(
        prescription: Prescription,
        rule: prescription_rules.ValidityRule,
        reading,
        matched_prescriptions: int,
    ) -> PrescriptionSnapshot:
        """What to show the pharmacist about the prescription in front of them.

        The names and the drug list come from `reading` - this request's
        reading of the image - not from the stored row, which holds none of
        them. They are shown so the paper can be checked against what the
        system understood, and are gone when the response is sent.
        """
        drugs = [
            " ".join(filter(None, [
                str(entry.get("name", "")),
                str(entry.get("strength", "")),
                str(entry.get("quantity", "")),
            ])).strip()
            for entry in ((reading.drugs if reading else None) or [])
            if isinstance(entry, dict) and entry.get("name")
        ]
        return PrescriptionSnapshot(
            prescription_id=prescription.prescription_id,
            analysis_status=prescription.analysis_status,
            is_prescription=prescription.is_prescription,
            reading_available=reading is not None,
            patient_name=reading.patient_name if reading else None,
            prescriber_name=reading.prescriber_name if reading else None,
            clinic=reading.clinic if reading else None,
            prescription_date=prescription.prescription_date,
            prescription_date_text=reading.prescription_date_text if reading else None,
            date_candidate=prescription.date_candidate,
            date_source=prescription.date_source,
            drugs=drugs,
            legibility=prescription.legibility,
            confidence=(
                float(prescription.confidence)
                if prescription.confidence is not None else None
            ),
            dispensed_stamp_detected=prescription.dispensed_stamp_detected,
            valid_days=rule.valid_days,
            valid_until=(
                prescription.prescription_date + timedelta(days=rule.valid_days)
                if prescription.prescription_date else None
            ),
            use_count=prescription.use_count or 0,
            last_used_at=prescription.last_used_at,
            matching_prescriptions=matched_prescriptions,
        )

    async def validate_dispense(
        self, seller: NodeRegistry, payload: CustomerSaleRequest,
    ) -> DispensePreflightResponse:
        """Preview a patient dispense: run every rule, write nothing."""
        pf = Preflight(collect=True)
        ctx = await self._check_dispense(seller, payload, pf)
        summary = DispensePreviewSummary(
            dispenser=self._party(seller),
            batch=await self._batch_snapshot(ctx.batch) if ctx.batch else None,
            units_dispensed=payload.units_dispensed,
            qty_in_hand_before=ctx.qty_in_hand,
            qty_in_hand_after=(
                ctx.qty_in_hand - payload.units_dispensed
                if ctx.qty_in_hand is not None else None
            ),
            prescription=(
                self._prescription_snapshot(
                    ctx.prescription, ctx.validity, ctx.reading,
                    ctx.matched_prescriptions,
                )
                if ctx.prescription and ctx.validity else None
            ),
        )
        response = DispensePreflightResponse(
            ok=pf.ok, errors=pf.errors, warnings=pf.warnings, summary=summary,
        )
        self._discard_pending_writes()
        return response

    # ── Return (downstream → its supplier) ──────────────────────────────

    async def initiate_return(
        self,
        sender: NodeRegistry,
        payload: ReturnInitiateRequest,
        request: Request,
    ) -> TransactionResponse:
        """
        A node sends stock back to a node that may supply it (the reverse of
        a supply edge). Today: C&F → Manufacturer, Wholesaler → C&F /
        Manufacturer.

        Two-phase: on INITIATED, the sender's ledger is decremented and the
        receiver is NOT yet credited. The receiver accepts/rejects downstream.

        On INITIATED we DO NOT touch batch_registry.qty_released. It is only
        adjusted when a return is CONFIRMED *back to the manufacturer* (then
        -= qty), keeping the invariant
        qty_released = qty_produced - qty_in_hand(mfr) - qty_destroyed.
        A return that lands at a reseller (e.g. Wholesaler → C&F) leaves
        qty_released untouched — the goods are still in the market.
        """
        ctx = await self._check_return(sender, payload, Preflight(collect=False))
        receiver, batch, qty = ctx.receiver, ctx.batch, ctx.qty

        # Compose a reason note that captures the structured return-reason code
        # alongside any free-text the C&F provided. The structured ack
        # reason-code on the receiver side lives on the acknowledgement row.
        composed_note = self._compose_return_note(
            payload.return_reason_code, payload.reason_note
        )

        return await self._create_transit_txn(
            txn_type=TxnTypeEnum.RETURN,
            sender=sender,
            receiver=receiver,
            batch=batch,
            qty=qty,
            invoice_no=payload.invoice_no,
            invoice_date=payload.invoice_date,
            challan_ref=None,
            vehicle_no=payload.vehicle_no,
            logistics_partner=payload.logistics_partner,
            logistics_phone=payload.logistics_phone,
            reason_note=composed_note,
            original_txn_id=payload.original_txn_id,
            invoice_doc_s3_key=None,
            eway_bill_s3_key=None,
            payment_mode=payload.payment_mode,
            payment_reference=payload.payment_reference,
            payment_proof_s3_key=payload.payment_proof_s3_key,
            cheque_no=payload.cheque_no,
            cheque_image_s3_key=payload.cheque_image_s3_key,
            update_qty_released_delta=0,  # finalised on CONFIRMED (see ack)
            request=request,
        )

    async def _check_return(
        self,
        sender: NodeRegistry,
        payload: ReturnInitiateRequest,
        pf: Preflight,
    ) -> _TransferCtx:
        """Business rules for a return to a supplier, shared by save and preview."""
        ctx = _TransferCtx()
        receiver = await pf.capture(self._lookup_node_by_ufid(payload.to_ufid))
        ctx.receiver = receiver
        if receiver is not None:
            if not _can_return(sender.node_type, receiver.node_type):
                pf.block(
                    "UNSUPPORTED_DESTINATION",
                    f"A {NODE_TYPE_LABELS[sender.node_type]} cannot return stock to a "
                    f"{NODE_TYPE_LABELS[receiver.node_type]} ({receiver.trade_name}).",
                    field="to_ufid",
                    params={
                        "from_type": sender.node_type.value,
                        "to_type": receiver.node_type.value,
                        "firm": receiver.trade_name,
                    },
                )
            if receiver.status != NodeStatusEnum.APPROVED:
                pf.block("FIRM_NOT_APPROVED",
                         f"{receiver.trade_name} is not an approved firm and cannot receive stock.",
                         field="to_ufid", params={"firm": receiver.trade_name},
                         http=status.HTTP_403_FORBIDDEN)
            if receiver.node_id == sender.node_id:
                pf.block("SAME_NODE", "You cannot return stock to your own firm.",
                         field="to_ufid")

        batch = await pf.capture(self._load_batch(payload.batch_id))
        ctx.batch = batch
        if batch is None:
            return ctx
        # Packs are the unit of trade — convert to atomic units for the ledger.
        ctx.qty = payload.num_packs * batch.pack_size

        await pf.capture(_assert_party_can_trade_batch(
            self._db, sender, batch, action="returning stock"))
        if receiver is not None:
            await pf.capture(_assert_party_can_trade_batch(
                self._db, receiver, batch, action="receiving returned stock"))
            # When returning to a manufacturer, it must be the batch's own
            # manufacturer. Returns to a reseller carry no such constraint.
            if (receiver.node_type == NodeTypeEnum.MANUFACTURER
                    and batch.manufacturer_id != receiver.node_id):
                pf.block("WRONG_MANUFACTURER",
                         f"Batch {batch.batch_no} was not made by {receiver.trade_name}. "
                         "Return it to the manufacturer that produced it.",
                         field="to_ufid",
                         params={"batch_no": batch.batch_no, "firm": receiver.trade_name})
            if payload.original_txn_id is not None:
                await pf.capture(self._validate_return_reference(
                    original_txn_id=payload.original_txn_id,
                    from_node_id=receiver.node_id,
                    to_node_id=sender.node_id,
                    batch_id=batch.batch_id,
                ))

        ctx.qty_in_hand = await self._check_stock(pf, sender.node_id, batch, ctx.qty, field="num_packs")
        await self._check_txn_invoice(pf, sender.node_id, payload.invoice_no, payload.invoice_date)
        return ctx

    async def validate_return(
        self, sender: NodeRegistry, payload: ReturnInitiateRequest,
    ) -> TransferPreflightResponse:
        """Preview a return: run every rule, write nothing."""
        pf = Preflight(collect=True)
        ctx = await self._check_return(sender, payload, pf)
        return await self._transfer_preflight_response(
            pf, TxnTypeEnum.RETURN, sender, payload.num_packs, ctx)

    # ── Acknowledgement entry points ────────────────────────────────────

    async def accept(self, txn_id: str, actor: NodeRegistry,
                     payload: AcceptRequest, request: Request) -> TransactionResponse:
        return await self._acknowledge(
            txn_id=txn_id, actor=actor,
            new_status=TxnStatusEnum.CONFIRMED,
            reason_code=None, note=payload.note,
            request=request,
        )

    async def reject(self, txn_id: str, actor: NodeRegistry,
                     payload: RejectRequest, request: Request) -> TransactionResponse:
        return await self._acknowledge(
            txn_id=txn_id, actor=actor,
            new_status=TxnStatusEnum.REJECTED,
            reason_code=payload.reason_code, note=payload.note,
            request=request,
        )

    async def cancel(self, txn_id: str, actor: NodeRegistry,
                     payload: CancelRequest, request: Request) -> TransactionResponse:
        return await self._acknowledge(
            txn_id=txn_id, actor=actor,
            new_status=TxnStatusEnum.CANCELLED,
            reason_code=payload.reason_code, note=payload.note,
            request=request,
        )

    # ── Listing / reads ─────────────────────────────────────────────────

    async def list_transactions(
        self,
        node: NodeRegistry,
        *,
        direction: Optional[str] = None,    # 'inbound' | 'outbound' | None
        txn_type: Optional[TxnTypeEnum] = None,
        status_filter: Optional[TxnStatusEnum] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[TransactionResponse]:
        is_admin = node.node_type == NodeTypeEnum.ADMIN
        is_inspector = node.node_type == NodeTypeEnum.INSPECTOR

        stmt = (
            select(TransactionLog)
            .options(
                selectinload(TransactionLog.acknowledgements),
                selectinload(TransactionLog.from_node),
                selectinload(TransactionLog.to_node),
                selectinload(TransactionLog.batch),
            )
            .order_by(TransactionLog.logged_at.desc())
            .limit(limit)
            .offset(offset)
        )

        if is_inspector:
            # An inspector sees movements with either end in a district they
            # are assigned to; an empty assignment sees nothing.
            from services.inspector_districts import get_inspector_district_ids
            covered = await get_inspector_district_ids(self._db, node.node_id) or {""}
            FromNode = aliased(NodeRegistry)
            ToNode = aliased(NodeRegistry)
            stmt = (
                stmt.join(FromNode, FromNode.node_id == TransactionLog.from_node_id)
                .join(ToNode, ToNode.node_id == TransactionLog.to_node_id)
                .where(or_(
                    FromNode.district_id.in_(covered),
                    ToNode.district_id.in_(covered),
                ))
            )
        elif not is_admin:
            stmt = stmt.where(or_(
                TransactionLog.from_node_id == node.node_id,
                TransactionLog.to_node_id == node.node_id,
            ))

        if direction == "inbound":
            stmt = stmt.where(TransactionLog.to_node_id == node.node_id)
        elif direction == "outbound":
            stmt = stmt.where(TransactionLog.from_node_id == node.node_id)

        if txn_type is not None:
            stmt = stmt.where(TransactionLog.txn_type == txn_type)
        if status_filter is not None:
            stmt = stmt.where(TransactionLog.status == status_filter)

        result = await self._db.execute(stmt)
        rows = result.scalars().unique().all()

        # Pre-fetch drug_codes encountered for friendly names
        drug_codes = {r.drug_code for r in rows}
        drug_map = await self._drug_name_map(drug_codes) if drug_codes else {}

        return [self._to_txn_response(r, drug_map) for r in rows]

    async def get_stock_ledger(
        self, node: NodeRegistry, *, target_node_id: Optional[str] = None
    ) -> list[StockLedgerEntry]:
        """
        Return current ledger entries for a node.

        - Firms can only request their own ledger.
        - Inspectors / admins may pass target_node_id to view another firm.
        """
        is_priv = node.node_type in (NodeTypeEnum.INSPECTOR, NodeTypeEnum.ADMIN)
        if target_node_id and target_node_id != node.node_id:
            if not is_priv:
                raise _bad("ROLE_FORBIDDEN", "Cannot view another firm's ledger",
                           http=status.HTTP_403_FORBIDDEN)
            if node.node_type == NodeTypeEnum.INSPECTOR:
                await self._assert_firm_in_inspector_scope(node, target_node_id)

        view_node_id = target_node_id or node.node_id

        rows = (
            await self._db.execute(
                select(StockLedger, BatchRegistry, ProductMaster)
                .join(BatchRegistry, StockLedger.batch_id == BatchRegistry.batch_id)
                .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
                .where(StockLedger.node_id == view_node_id)
                .order_by(BatchRegistry.expiry_date.asc())
            )
        ).all()

        # In-transit aggregates per batch (INITIATED only).
        in_in = await self._initiated_qty_by_batch(
            node_id=view_node_id, side="to"
        )
        in_out = await self._initiated_qty_by_batch(
            node_id=view_node_id, side="from"
        )
        dispensed_rows = await self._db.execute(
            select(CustomerSale.batch_id, func.sum(CustomerSale.qty))
            .where(CustomerSale.retailer_node_id == view_node_id)
            .group_by(CustomerSale.batch_id)
        )
        dispensed = {batch_id: int(qty) for batch_id, qty in dispensed_rows.all()}

        today = date.today()
        return [
            StockLedgerEntry(
                ledger_id=led.ledger_id,
                node_id=led.node_id,
                batch_id=led.batch_id,
                batch_no=batch.batch_no,
                pack_size=batch.pack_size,
                drug_code=led.drug_code,
                drug_generic_name=drug.generic_name,
                drug_schedule=drug.schedule_class,
                expiry_date=batch.expiry_date,
                qty_in_hand=led.qty_in_hand,
                qty_in_transit_in=in_in.get(led.batch_id, 0),
                qty_in_transit_out=in_out.get(led.batch_id, 0),
                qty_dispensed_out=dispensed.get(led.batch_id, 0),
                last_updated=led.last_updated,
                is_expired=batch.expiry_date < today,
            )
            for led, batch, drug in rows
        ]

    async def get_expiry_stock(
        self,
        node: NodeRegistry,
        *,
        status_filter: str,
        page: int,
        page_size: int,
        drug_code: str | None = None,
        district: str | None = None,
        node_type: NodeTypeEnum | None = None,
    ) -> ExpiryStockResponse:
        """Return expired/T-30 stock with role-based visibility."""
        today = date.today()
        near_limit = today + timedelta(days=NEAR_EXPIRY_DAYS)
        privileged = node.node_type in (NodeTypeEnum.ADMIN, NodeTypeEnum.INSPECTOR)
        if not privileged and (district or node_type):
            raise _bad(
                "ROLE_FORBIDDEN",
                "Firm users cannot filter stock belonging to other firms",
                http=status.HTTP_403_FORBIDDEN,
            )

        scope = [StockLedger.qty_in_hand > 0]
        if node.node_type == NodeTypeEnum.INSPECTOR:
            from services.inspector_districts import get_inspector_district_ids

            covered = await get_inspector_district_ids(self._db, node.node_id)
            if not covered:
                empty = ExpiryStockTotals(batches=0, holdings=0, qty=0)
                return ExpiryStockResponse(
                    expired=empty,
                    near_expiry=empty,
                    items=[],
                    total=0,
                    page=page,
                    page_size=page_size,
                    near_expiry_days=NEAR_EXPIRY_DAYS,
                )
            scope.append(NodeRegistry.district_id.in_(covered))
        elif node.node_type != NodeTypeEnum.ADMIN:
            scope.append(StockLedger.node_id == node.node_id)

        if drug_code:
            scope.append(StockLedger.drug_code == drug_code)
        if district:
            scope.append(NodeRegistry.district == district)
        if node_type:
            scope.append(NodeRegistry.node_type == node_type)

        expired_clause = BatchRegistry.expiry_date < today
        near_clause = and_(
            BatchRegistry.expiry_date >= today,
            BatchRegistry.expiry_date <= near_limit,
        )

        def joined(statement):
            return (
                statement
                .select_from(StockLedger)
                .join(BatchRegistry, BatchRegistry.batch_id == StockLedger.batch_id)
                .join(ProductMaster, ProductMaster.drug_code == StockLedger.drug_code)
                .join(NodeRegistry, NodeRegistry.node_id == StockLedger.node_id)
                .where(*scope)
            )

        async def totals(expiry_clause) -> ExpiryStockTotals:
            row = (await self._db.execute(joined(select(
                func.count(func.distinct(StockLedger.batch_id)).label("batches"),
                func.count().label("holdings"),
                func.coalesce(func.sum(StockLedger.qty_in_hand), 0).label("qty"),
            )).where(expiry_clause))).one()
            return ExpiryStockTotals(
                batches=int(row.batches),
                holdings=int(row.holdings),
                qty=int(row.qty or 0),
            )

        expired_totals = await totals(expired_clause)
        near_totals = await totals(near_clause)
        selected_clause = expired_clause if status_filter == "expired" else near_clause

        total = int((await self._db.execute(
            joined(select(func.count())).where(selected_clause)
        )).scalar_one())
        rows = (await self._db.execute(
            joined(select(StockLedger, BatchRegistry, ProductMaster, NodeRegistry))
            .where(selected_clause)
            .order_by(BatchRegistry.expiry_date.asc(), ProductMaster.generic_name.asc())
            .limit(page_size)
            .offset((page - 1) * page_size)
        )).all()

        items = [
            ExpiryStockItem(
                ledger_id=ledger.ledger_id,
                batch_id=batch.batch_id,
                batch_no=batch.batch_no,
                drug_code=product.drug_code,
                generic_name=product.generic_name,
                schedule_class=product.schedule_class,
                expiry_date=batch.expiry_date,
                days_to_expiry=(batch.expiry_date - today).days,
                status="expired" if batch.expiry_date < today else "near_expiry",
                qty_in_hand=ledger.qty_in_hand,
                holder_node_id=holder.node_id,
                holder_ufid=holder.ufid,
                holder_name=holder.trade_name,
                holder_type=holder.node_type,
                holder_district=holder.district,
            )
            for ledger, batch, product, holder in rows
        ]
        return ExpiryStockResponse(
            expired=expired_totals,
            near_expiry=near_totals,
            items=items,
            total=total,
            page=page,
            page_size=page_size,
            near_expiry_days=NEAR_EXPIRY_DAYS,
        )

    # ── Internal: shared two-phase write path ───────────────────────────

    async def _create_transit_txn(
        self,
        *,
        txn_type: TxnTypeEnum,
        sender: NodeRegistry,
        receiver: NodeRegistry,
        batch: BatchRegistry,
        qty: int,
        invoice_no: str,
        invoice_date: date,
        challan_ref: Optional[str],
        vehicle_no: Optional[str],
        logistics_partner: Optional[str],
        logistics_phone: Optional[str],
        reason_note: Optional[str],
        original_txn_id: Optional[str],
        invoice_doc_s3_key: Optional[str],
        eway_bill_s3_key: Optional[str],
        payment_mode: PaymentModeEnum | str,
        payment_reference: str,
        payment_proof_s3_key: str,
        cheque_no: Optional[str],
        cheque_image_s3_key: Optional[str],
        update_qty_released_delta: int,
        request: Request,
    ) -> TransactionResponse:
        """
        Single source of truth for INITIATED-state writes (SALE and RETURN).

          1. SELECT ... FOR UPDATE on sender's ledger row.
          2. Validate stock.
          3. Decrement sender ledger.
          4. Adjust batch.qty_released by the requested delta.
          5. INSERT transaction_log row (status=INITIATED).
          6. INSERT audit_log.
          7. Commit.
        """
        if qty <= 0:
            raise _bad("INVALID_QTY", "The number of packs must be greater than zero.",
                       field="num_packs")

        # ── Step 1: lock the sender's ledger row ────────────────────────
        # Re-checked under the lock: stock may have changed since preflight.
        ledger_row = await self._lock_ledger_row(sender.node_id, batch.batch_id)
        if ledger_row is None or ledger_row.qty_in_hand < qty:
            available = ledger_row.qty_in_hand if ledger_row else 0
            raise _bad(
                "STOCK_INSUFFICIENT",
                f"Only {available // batch.pack_size} packs ({available} units) of batch "
                f"{batch.batch_no} are in hand, but {qty // batch.pack_size} packs were requested.",
                field="num_packs",
                params={
                    "batch_no": batch.batch_no,
                    "available_packs": available // batch.pack_size,
                    "available_units": available,
                    "requested_packs": qty // batch.pack_size,
                },
            )

        now = _now()
        txn_id = str(ulid.new())
        ip = _client_ip(request)
        user_agent = request.headers.get("user-agent") if request else None

        # ── Step 2: write the transaction row ───────────────────────────
        txn = TransactionLog(
            txn_id=txn_id,
            from_node_id=sender.node_id,
            to_node_id=receiver.node_id,
            batch_id=batch.batch_id,
            drug_code=batch.drug_code,
            qty=qty,
            invoice_no=invoice_no,
            invoice_date=invoice_date,
            challan_ref=challan_ref,
            vehicle_no=vehicle_no,
            logistics_partner=logistics_partner,
            logistics_phone=logistics_phone,
            invoice_doc_s3_key=invoice_doc_s3_key,
            eway_bill_s3_key=eway_bill_s3_key,
            payment_mode=getattr(payment_mode, "value", payment_mode),
            payment_reference=payment_reference,
            payment_proof_s3_key=payment_proof_s3_key,
            cheque_no=cheque_no,
            cheque_image_s3_key=cheque_image_s3_key,
            txn_type=txn_type,
            status=TxnStatusEnum.INITIATED,
            original_txn_id=original_txn_id,
            reason_note=reason_note,
            logged_by=sender.node_id,
            logged_at=now,
            ip_address=ip,
        )
        self._db.add(txn)

        # ── Step 3: decrement sender's ledger ───────────────────────────
        ledger_row.qty_in_hand -= qty
        ledger_row.last_txn_id = txn_id
        ledger_row.last_updated = now

        # ── Step 4: adjust batch counters ───────────────────────────────
        if update_qty_released_delta:
            batch.qty_released += update_qty_released_delta

        # ── Step 5: audit ───────────────────────────────────────────────
        self._db.add(AuditLog(
            log_id=str(ulid.new()),
            node_id=sender.node_id,
            action=AuditActionEnum.CREATE,
            entity_type="transaction_log",
            entity_id=txn_id,
            old_value=None,
            new_value={
                "txn_type": txn_type.value,
                "from_node_id": sender.node_id,
                "to_node_id": receiver.node_id,
                "batch_id": batch.batch_id,
                "qty": qty,
                "invoice_no": invoice_no,
                "status": TxnStatusEnum.INITIATED.value,
            },
            user_agent=user_agent,
            logged_at=now,
        ))

        async def _commit_translating_integrity(coro):
            """Run a flush/commit, translating the txn-level constraint
            violations into the API error codes callers expect."""
            try:
                await coro
            except IntegrityError as exc:
                await self._db.rollback()
                msg = _constraint_message(exc)
                if "uq_txn_sender_invoice" in msg:
                    raise _bad(
                        "DUPLICATE_INVOICE",
                        f"Invoice {invoice_no} dated {_fmt_date(invoice_date)} has already been "
                        "used by your firm for another transaction.",
                        field="invoice_no",
                        params={"invoice_no": invoice_no, "date": _fmt_date(invoice_date)},
                        http=status.HTTP_409_CONFLICT,
                    ) from exc
                if "chk_stock_non_negative" in msg:
                    raise _bad("STOCK_CHANGED",
                               "Stock of this batch changed while saving (another transaction used it). "
                               "Nothing was saved — check the available stock and try again.",
                               field="num_packs", http=status.HTTP_409_CONFLICT) from exc
                if "chk_batch_qty" in msg:
                    raise _bad("RELEASED_EXCEEDS_PRODUCED",
                               f"This would release more of batch {batch.batch_no} than was produced. "
                               "Nothing was saved.",
                               field="num_packs", params={"batch_no": batch.batch_no},
                               http=status.HTTP_409_CONFLICT) from exc
                if "chk_txn_different_nodes" in msg:
                    raise _bad("SAME_NODE", "You cannot send stock to your own firm.",
                               field="to_ufid") from exc
                logger.exception("Unmapped integrity error while creating a transaction")
                raise _bad("SAVE_CONFLICT", _SAVE_CONFLICT_MESSAGE,
                           http=status.HTTP_409_CONFLICT) from exc

        # Flush the txn/ledger/batch writes now so a duplicate-invoice (or
        # stock) constraint violation is surfaced here and translated — before
        # notify()'s own flush would otherwise raise it untranslated.
        await _commit_translating_integrity(self._db.flush())

        # ── Step 6: notify the receiver (in-app bell) ───────────────────
        verb = "return" if txn_type == TxnTypeEnum.RETURN else "shipment"
        await notify(
            self._db,
            node_id=receiver.node_id,
            kind=NotificationKindEnum.TXN_RECEIVED,
            title=f"New {verb} from {sender.trade_name}",
            body=(
                f"Invoice {invoice_no} · {qty} units of {batch.drug_code} "
                f"(batch {batch.batch_no}). Awaiting your acknowledgement."
            ),
            link=f"/dashboard/inventory?tab=inbound&txn={txn_id}",
        )

        await _commit_translating_integrity(self._db.commit())

        return await self._fetch_txn_response(txn_id)

    # ── Internal: acknowledgement (CONFIRMED / REJECTED / CANCELLED) ────

    async def _acknowledge(
        self,
        *,
        txn_id: str,
        actor: NodeRegistry,
        new_status: TxnStatusEnum,
        reason_code: Optional[AckReasonCodeEnum],
        note: Optional[str],
        request: Request,
    ) -> TransactionResponse:
        """
        Record a state transition on a transaction.

        Locks the relevant ledger rows, applies the ledger delta the new
        state implies, INSERTs the acknowledgement row, writes audit_log,
        and commits — all in one DB transaction.

        We deliberately do NOT update transaction_log.status here. The
        immutability trigger blocks all UPDATEs on that table; the row
        stays INITIATED at rest. Effective status is derived on read from
        the latest acknowledgement row (see _to_txn_response). The ack
        side-table is the source of truth for state transitions.
        """

        txn = await self._load_txn_for_ack(txn_id)

        # ── Authorisation by transition ─────────────────────────────────
        if new_status in (TxnStatusEnum.CONFIRMED, TxnStatusEnum.REJECTED):
            if actor.node_id != txn.to_node_id:
                raise _bad(
                    "ROLE_FORBIDDEN",
                    "Only the receiver of this transaction may accept or reject it",
                    http=status.HTTP_403_FORBIDDEN,
                )
        elif new_status == TxnStatusEnum.CANCELLED:
            if actor.node_id != txn.from_node_id:
                raise _bad(
                    "ROLE_FORBIDDEN",
                    "Only the sender of this transaction may cancel it",
                    http=status.HTTP_403_FORBIDDEN,
                )

        # ── State guard: ack only when still INITIATED ──────────────────
        existing_ack = await self._latest_ack(txn_id)
        if existing_ack is not None:
            raise _bad(
                "ALREADY_FINALIZED",
                f"Transaction is already in terminal state {existing_ack.new_status.value}",
                http=status.HTTP_409_CONFLICT,
            )

        # ── Apply ledger deltas ─────────────────────────────────────────
        # Two-phase escrow: on INITIATED the sender's ledger was already
        # decremented. The acknowledgement either:
        #   - CONFIRMED: credits the receiver
        #   - REJECTED / CANCELLED: re-credits the sender
        now = _now()
        ip = _client_ip(request)

        if new_status == TxnStatusEnum.CONFIRMED:
            # Re-check the receiver's drug authorization at accept time — it may
            # have expired/suspended since the dispatch was created. (Returns
            # are never gated, so only guard SALEs.)
            batch = await self._load_batch(txn.batch_id)
            await _assert_party_can_trade_batch(
                self._db, actor, batch, action="accepting stock",
            )
            excess_crossing = (
                await _excess_crossing_details(self._db, actor, batch, txn.qty)
                if txn.txn_type == TxnTypeEnum.SALE else None
            )
            await self._credit(
                node_id=txn.to_node_id, batch_id=txn.batch_id,
                drug_code=txn.drug_code, qty=txn.qty,
                last_txn_id=txn.txn_id, when=now,
            )
            if excess_crossing is not None:
                cap, qty_before, qty_after = excess_crossing
                self._db.add(SuspiciousMovementAlert(
                    alert_id=str(ulid.new()),
                    txn_id=txn.txn_id,
                    recipient_node_id=actor.node_id,
                    drug_code=txn.drug_code,
                    stock_limit=cap,
                    qty_before=qty_before,
                    qty_after=qty_after,
                    detected_at=now,
                ))
            # On CONFIRMED return: qty_released only decreases when the goods
            # land back with the batch's *manufacturer* (no longer "released"
            # once in the manufacturer's hands). A return that lands at a
            # reseller (e.g. Wholesaler → C&F) leaves qty_released untouched.
            if txn.txn_type == TxnTypeEnum.RETURN:
                batch = await self._load_batch(txn.batch_id)
                if batch.manufacturer_id == txn.to_node_id:
                    batch.qty_released -= txn.qty

        elif new_status in (TxnStatusEnum.REJECTED, TxnStatusEnum.CANCELLED):
            # Sender's ledger row exists (it was decremented at INITIATED).
            # Lock + add the qty back.
            ledger_row = await self._lock_ledger_row(txn.from_node_id, txn.batch_id)
            if ledger_row is None:  # would be a data integrity bug
                raise _bad("LEDGER_MISSING",
                           "Sender ledger row not found while reverting",
                           http=status.HTTP_500_INTERNAL_SERVER_ERROR)
            ledger_row.qty_in_hand += txn.qty
            ledger_row.last_txn_id = txn.txn_id
            ledger_row.last_updated = now
            # Reverse the qty_released bump we applied at SALE INITIATED —
            # but only if there was one. The bump only happens when the
            # manufacturer dispatches its own stock; a reseller's SALE
            # (e.g. C&F → Wholesaler) never moved qty_released.
            if txn.txn_type == TxnTypeEnum.SALE:
                batch = await self._load_batch(txn.batch_id)
                if batch.manufacturer_id == txn.from_node_id:
                    batch.qty_released -= txn.qty

        # ── Acknowledgement row ─────────────────────────────────────────
        self._db.add(TransactionAcknowledgement(
            ack_id=str(ulid.new()),
            txn_id=txn.txn_id,
            new_status=new_status,
            acted_by_node_id=actor.node_id,
            acted_at=now,
            reason_code=reason_code,
            reason_note=note,
            ip_address=ip,
        ))

        # ── Audit ───────────────────────────────────────────────────────
        self._db.add(AuditLog(
            log_id=str(ulid.new()),
            node_id=actor.node_id,
            action=(
                AuditActionEnum.APPROVE if new_status == TxnStatusEnum.CONFIRMED
                else AuditActionEnum.REJECT
            ),
            entity_type="transaction_log",
            entity_id=txn.txn_id,
            old_value={"status": TxnStatusEnum.INITIATED.value},
            new_value={
                "status": new_status.value,
                "reason_code": reason_code.value if reason_code else None,
            },
            user_agent=request.headers.get("user-agent") if request else None,
            logged_at=now,
        ))

        # ── Notify the counter-party ────────────────────────────────────
        # CONFIRMED / REJECTED  → receiver acted, notify sender.
        # CANCELLED              → sender retracted, notify receiver.
        if new_status in (TxnStatusEnum.CONFIRMED, TxnStatusEnum.REJECTED):
            target_id = txn.from_node_id
        else:
            target_id = txn.to_node_id

        kind_map = {
            TxnStatusEnum.CONFIRMED: (
                NotificationKindEnum.TXN_CONFIRMED,
                "Shipment confirmed",
                f"Invoice {txn.invoice_no} ({txn.qty} units) was accepted by the receiver.",
            ),
            TxnStatusEnum.REJECTED: (
                NotificationKindEnum.TXN_REJECTED,
                "Shipment rejected",
                f"Invoice {txn.invoice_no} ({txn.qty} units) was rejected by the receiver."
                + (f" Reason: {reason_code.value}." if reason_code else ""),
            ),
            TxnStatusEnum.CANCELLED: (
                NotificationKindEnum.TXN_CANCELLED,
                "Shipment cancelled",
                f"Invoice {txn.invoice_no} ({txn.qty} units) was cancelled by the sender.",
            ),
        }
        kind, n_title, n_body = kind_map[new_status]
        await notify(
            self._db,
            node_id=target_id,
            kind=kind,
            title=n_title,
            body=n_body,
            link=f"/dashboard/inventory?txn={txn.txn_id}",
        )

        await self._db.commit()
        return await self._fetch_txn_response(txn.txn_id)

    # ── Internal helpers ────────────────────────────────────────────────

    async def _lock_ledger_row(
        self, node_id: str, batch_id: str
    ) -> Optional[StockLedger]:
        """
        SELECT ... FOR UPDATE on a ledger row. Returns None if no row exists
        for this (node, batch) pair.
        """
        result = await self._db.execute(
            select(StockLedger)
            .where(
                StockLedger.node_id == node_id,
                StockLedger.batch_id == batch_id,
            )
            .with_for_update()
        )
        return result.scalar_one_or_none()

    async def _credit(
        self,
        *,
        node_id: str, batch_id: str, drug_code: str, qty: int,
        last_txn_id: str, when: datetime,
    ) -> None:
        """
        Credit a node's ledger by qty. Creates the row if it doesn't exist
        (the receiver may have never held this batch before).

        Locks the row if it exists.
        """
        ledger = await self._lock_ledger_row(node_id, batch_id)
        if ledger is None:
            self._db.add(StockLedger(
                ledger_id=str(ulid.new()),
                node_id=node_id,
                batch_id=batch_id,
                drug_code=drug_code,
                qty_in_hand=qty,
                last_txn_id=last_txn_id,
                last_updated=when,
            ))
        else:
            ledger.qty_in_hand += qty
            ledger.last_txn_id = last_txn_id
            ledger.last_updated = when

    async def _load_owned_batch(
        self, manufacturer_id: str, batch_id: str
    ) -> BatchRegistry:
        batch = await self._load_batch(batch_id)
        if batch.manufacturer_id != manufacturer_id:
            raise _bad("BATCH_NOT_OWNED",
                       f"Batch {batch.batch_no} was not produced by your firm.",
                       field="batch_id", params={"batch_no": batch.batch_no},
                       http=status.HTTP_403_FORBIDDEN)
        return batch

    async def _load_batch(self, batch_id: str) -> BatchRegistry:
        batch = await self._db.get(BatchRegistry, batch_id)
        if batch is None:
            raise _bad("BATCH_NOT_FOUND",
                       "The selected batch no longer exists. Refresh the page and select it again.",
                       field="batch_id", http=status.HTTP_404_NOT_FOUND)
        return batch

    async def _load_txn_for_ack(self, txn_id: str) -> TransactionLog:
        txn = await self._db.get(TransactionLog, txn_id)
        if txn is None:
            raise _bad("TXN_NOT_FOUND", f"No transaction with id {txn_id}",
                       http=status.HTTP_404_NOT_FOUND)
        return txn

    async def _latest_ack(
        self, txn_id: str
    ) -> Optional[TransactionAcknowledgement]:
        """Return the existing terminal acknowledgement for a txn, if any."""
        result = await self._db.execute(
            select(TransactionAcknowledgement)
            .where(TransactionAcknowledgement.txn_id == txn_id)
            .order_by(TransactionAcknowledgement.acted_at.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def _assert_cf_wholesaler_link(
        self, cf: NodeRegistry, wholesaler: NodeRegistry
    ) -> None:
        """Require an APPROVED C&F ↔ Wholesaler partnership before trade."""
        link = (
            await self._db.execute(
                select(CfWholesalerLink).where(
                    CfWholesalerLink.cf_node_id == cf.node_id,
                    CfWholesalerLink.wholesaler_node_id == wholesaler.node_id,
                    CfWholesalerLink.status == CfWholesalerLinkStatusEnum.APPROVED,
                )
            )
        ).scalar_one_or_none()
        if link is None:
            raise _bad(
                "NO_PARTNERSHIP_LINK",
                f"You don't have an approved partnership with {wholesaler.trade_name}. "
                "Request a partnership from the Partners page before dispatching to them.",
                field="to_ufid",
                params={"firm": wholesaler.trade_name},
                http=status.HTTP_403_FORBIDDEN,
            )

    async def _lookup_node_by_ufid(self, ufid: str) -> NodeRegistry:
        result = await self._db.execute(
            select(NodeRegistry).where(NodeRegistry.ufid == ufid)
        )
        node = result.scalar_one_or_none()
        if node is None:
            raise _bad("UNREGISTERED_FIRM",
                       f"No registered firm has the UFID {ufid}. Check the UFID and try again.",
                       field="to_ufid", params={"ufid": ufid},
                       http=status.HTTP_404_NOT_FOUND)
        return node

    async def _assert_firm_in_inspector_scope(
        self, inspector: NodeRegistry, target_node_id: str,
    ) -> None:
        """An inspector may only inspect firms in a district they are assigned to."""
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(self._db, inspector.node_id)
        district_id = await self._db.scalar(
            select(NodeRegistry.district_id).where(NodeRegistry.node_id == target_node_id)
        )
        if district_id is None or district_id not in covered:
            raise _bad(
                "OUT_OF_DISTRICT",
                "This firm is not in a district you are assigned to.",
                http=status.HTTP_403_FORBIDDEN,
            )

    # ── Preflight helpers ───────────────────────────────────────────────

    def _discard_pending_writes(self) -> None:
        """Validate paths only read. Guard that invariant without rolling back
        (a rollback would expire the caller's loaded objects, e.g. the node)."""
        if self._db.new or self._db.dirty or self._db.deleted:
            logger.error("Preflight check left pending ORM changes; discarding them")
            self._db.expunge_all()

    @staticmethod
    def _party(node: NodeRegistry) -> PartySummary:
        return PartySummary(
            node_id=node.node_id,
            ufid=node.ufid,
            trade_name=node.trade_name,
            node_type=node.node_type,
            district=node.district,
        )

    async def _batch_snapshot(self, batch: BatchRegistry) -> BatchSnapshot:
        drug = await self._db.get(ProductMaster, batch.drug_code)
        return BatchSnapshot(
            batch_id=batch.batch_id,
            batch_no=batch.batch_no,
            drug_code=batch.drug_code,
            drug_generic_name=drug.generic_name if drug else None,
            drug_schedule=drug.schedule_class if drug else None,
            expiry_date=batch.expiry_date,
            pack_size=batch.pack_size,
        )

    @staticmethod
    def _warn_near_expiry(pf: Preflight, batch: BatchRegistry) -> None:
        days_left = (batch.expiry_date - date.today()).days
        if 0 <= days_left <= NEAR_EXPIRY_DAYS:
            pf.warn("NEAR_EXPIRY",
                    f"Batch {batch.batch_no} expires on {_fmt_date(batch.expiry_date)} "
                    f"({days_left} days left).",
                    field="batch_id",
                    params={"batch_no": batch.batch_no, "date": _fmt_date(batch.expiry_date),
                            "days": days_left})

    async def _check_active_destruction(
        self, pf: Preflight, node_id: str, batch: BatchRegistry, *, action: str,
    ) -> None:
        """An active destruction request locks the batch from any movement."""
        active = await self._db.scalar(
            select(func.count(StockDestruction.destruction_id)).where(
                StockDestruction.batch_id == batch.batch_id,
                StockDestruction.node_id == node_id,
                StockDestruction.status.in_(self._ACTIVE_DESTRUCTION_STATUSES),
            )
        )
        if active:
            pf.block("ACTIVE_DESTRUCTION_REQUEST",
                     f"Batch {batch.batch_no} has an open destruction request. Cancel or complete "
                     f"it before {action} this batch.",
                     field="batch_id", params={"batch_no": batch.batch_no})

    async def _check_stock(
        self,
        pf: Preflight,
        node_id: str,
        batch: BatchRegistry,
        qty: int,
        *,
        field: str,
    ) -> Optional[int]:
        """Stock on hand vs requested units, without taking a lock.

        Selects the column rather than the ORM row so the identity map is not
        populated — the save path's later SELECT ... FOR UPDATE must load a
        fresh row, not a cached one. Returns qty_in_hand (None if no row).
        """
        qty_in_hand = await self._db.scalar(
            select(StockLedger.qty_in_hand).where(
                StockLedger.node_id == node_id,
                StockLedger.batch_id == batch.batch_id,
            )
        )
        available = qty_in_hand or 0
        if available < qty:
            per_pack = field == "num_packs"
            if per_pack:
                message = (
                    f"Only {available // batch.pack_size} packs ({available} units) of batch "
                    f"{batch.batch_no} are in hand, but {qty // batch.pack_size} packs were requested."
                )
            else:
                message = (
                    f"Only {available} units of batch {batch.batch_no} are in hand, "
                    f"but {qty} were requested."
                )
            pf.block("STOCK_INSUFFICIENT", message, field=field, params={
                "batch_no": batch.batch_no,
                "available_packs": available // batch.pack_size,
                "available_units": available,
                "requested_packs": qty // batch.pack_size,
                "requested_units": qty,
            })
        return qty_in_hand

    async def _check_txn_invoice(
        self, pf: Preflight, sender_node_id: str, invoice_no: str, invoice_date: date,
    ) -> None:
        """Mirror of uq_txn_sender_invoice, so the preview can flag it up front."""
        duplicate = await self._db.scalar(
            select(func.count(TransactionLog.txn_id)).where(
                TransactionLog.from_node_id == sender_node_id,
                TransactionLog.invoice_no == invoice_no,
                TransactionLog.invoice_date == invoice_date,
            )
        )
        if duplicate:
            pf.block("DUPLICATE_INVOICE",
                     f"Invoice {invoice_no} dated {_fmt_date(invoice_date)} has already been used "
                     "by your firm for another transaction.",
                     field="invoice_no",
                     params={"invoice_no": invoice_no, "date": _fmt_date(invoice_date)},
                     http=status.HTTP_409_CONFLICT)

    async def _validate_return_reference(
        self,
        *,
        original_txn_id: str,
        from_node_id: str,
        to_node_id: str,
        batch_id: str,
    ) -> None:
        """If a return references an outward txn, verify it lines up."""
        ref = await self._db.get(TransactionLog, original_txn_id)
        if ref is None or ref.txn_type != TxnTypeEnum.SALE:
            raise _bad("INVALID_REFERENCE",
                       "The referenced transaction is not a dispatch you received.",
                       field="original_txn_id")
        if (ref.from_node_id != from_node_id
                or ref.to_node_id != to_node_id
                or ref.batch_id != batch_id):
            raise _bad("REFERENCE_MISMATCH",
                       "The referenced dispatch does not match this return's supplier or batch.",
                       field="original_txn_id")

    async def _fetch_txn_response(self, txn_id: str) -> TransactionResponse:
        """
        Re-query a transaction with all relationships eager-loaded so we can
        build a TransactionResponse without triggering async lazy-loads.
        """
        result = await self._db.execute(
            select(TransactionLog)
            .options(
                selectinload(TransactionLog.acknowledgements),
                selectinload(TransactionLog.from_node),
                selectinload(TransactionLog.to_node),
                selectinload(TransactionLog.batch),
            )
            .where(TransactionLog.txn_id == txn_id)
        )
        txn = result.scalar_one()
        drug_map = await self._drug_name_map({txn.drug_code})
        return self._to_txn_response(txn, drug_map)

    async def _drug_name_map(self, drug_codes: Iterable[str]) -> dict[str, ProductMaster]:
        codes = list(drug_codes)
        if not codes:
            return {}
        rows = (
            await self._db.execute(
                select(ProductMaster).where(ProductMaster.drug_code.in_(codes))
            )
        ).scalars().all()
        return {p.drug_code: p for p in rows}

    async def _initiated_qty_by_batch(
        self, *, node_id: str, side: str
    ) -> dict[str, int]:
        """
        Sum of INITIATED qty per batch for either inbound (side='to') or
        outbound (side='from') transactions for this node.

        Used to render in-transit columns on the stock ledger view. Only
        rows with NO terminal acknowledgement are counted.
        """
        col = (
            TransactionLog.to_node_id if side == "to"
            else TransactionLog.from_node_id
        )
        # Outer join the ack table; INITIATED == ack row absent.
        stmt = (
            select(TransactionLog.batch_id, func.sum(TransactionLog.qty))
            .outerjoin(
                TransactionAcknowledgement,
                TransactionAcknowledgement.txn_id == TransactionLog.txn_id,
            )
            .where(
                col == node_id,
                TransactionAcknowledgement.ack_id.is_(None),
            )
            .group_by(TransactionLog.batch_id)
        )
        rows = (await self._db.execute(stmt)).all()
        return {batch_id: int(qty) for batch_id, qty in rows}

    @staticmethod
    def _compose_return_note(
        code: ReturnReasonCodeEnum, free_note: Optional[str]
    ) -> str:
        head = f"[RETURN_REASON:{code.value}]"
        return f"{head} {free_note}" if free_note else head

    # ── Response shaping ────────────────────────────────────────────────

    @staticmethod
    def _to_batch_response(
        batch: BatchRegistry,
        drug: ProductMaster,
        qty_in_hand: int,
    ) -> BatchResponse:
        return BatchResponse(
            batch_id=batch.batch_id,
            manufacturer_id=batch.manufacturer_id,
            drug_code=batch.drug_code,
            drug_generic_name=drug.generic_name if drug else None,
            drug_schedule=drug.schedule_class if drug else None,
            batch_no=batch.batch_no,
            brand_name=batch.brand_name,
            mfg_date=batch.mfg_date,
            expiry_date=batch.expiry_date,
            pack_size=batch.pack_size,
            qty_produced=batch.qty_produced,
            qty_released=batch.qty_released,
            qty_destroyed=batch.qty_destroyed,
            qty_in_hand=qty_in_hand,
            is_expired=batch.expiry_date < date.today(),
            created_at=batch.created_at,
        )

    @staticmethod
    def _to_txn_response(
        txn: TransactionLog,
        drug_map: dict[str, ProductMaster],
    ) -> TransactionResponse:
        # Latest acknowledgement (if any) determines effective status.
        latest = (
            sorted(txn.acknowledgements, key=lambda a: a.acted_at)[-1]
            if txn.acknowledgements else None
        )
        effective_status = latest.new_status if latest else TxnStatusEnum.INITIATED
        drug = drug_map.get(txn.drug_code)
        return TransactionResponse(
            txn_id=txn.txn_id,
            txn_type=txn.txn_type,
            status=effective_status,
            from_node_id=txn.from_node_id,
            from_ufid=txn.from_node.ufid if txn.from_node else None,
            from_trade_name=txn.from_node.trade_name if txn.from_node else None,
            to_node_id=txn.to_node_id,
            to_ufid=txn.to_node.ufid if txn.to_node else None,
            to_trade_name=txn.to_node.trade_name if txn.to_node else None,
            batch_id=txn.batch_id,
            batch_no=txn.batch.batch_no if txn.batch else None,
            pack_size=txn.batch.pack_size if txn.batch else None,
            drug_code=txn.drug_code,
            drug_generic_name=drug.generic_name if drug else None,
            qty=txn.qty,
            invoice_no=txn.invoice_no,
            invoice_date=txn.invoice_date,
            challan_ref=txn.challan_ref,
            vehicle_no=txn.vehicle_no,
            logistics_partner=txn.logistics_partner,
            logistics_phone=txn.logistics_phone,
            invoice_doc_s3_key=txn.invoice_doc_s3_key,
            eway_bill_s3_key=txn.eway_bill_s3_key,
            payment_mode=txn.payment_mode,
            payment_reference=txn.payment_reference,
            payment_proof_s3_key=txn.payment_proof_s3_key,
            cheque_no=txn.cheque_no,
            cheque_image_s3_key=txn.cheque_image_s3_key,
            original_txn_id=txn.original_txn_id,
            reason_note=txn.reason_note,
            logged_by=txn.logged_by,
            logged_at=txn.logged_at,
            latest_acknowledgement=(
                AcknowledgementResponse.model_validate(latest)
                if latest is not None else None
            ),
        )

    # ── Destruction requests (two-phase) ────────────────────────────────────

    # Active statuses = in-flight requests that have not yet decremented stock.
    # Used to sum reserved qty when validating new requests.
    _ACTIVE_DESTRUCTION_STATUSES = (
        DestructionStatusEnum.PENDING,
        DestructionStatusEnum.APPROVED,
        DestructionStatusEnum.DOC_PENDING,
        DestructionStatusEnum.DOC_REJECTED,
    )

    async def request_destruction(
        self,
        payload: DestructionRequestCreate,
        node: NodeRegistry,
        ip_address: str,
    ) -> DestructionRequestResponse:
        """Phase 0: manufacturer submits a destruction intent request."""
        batch = await self._load_owned_batch(node.node_id, payload.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)

        # Packs are the unit of trade — convert to atomic units for the ledger.
        qty_to_destroy = payload.num_packs_to_destroy * batch.pack_size

        ledger = await self._lock_ledger_row(node.node_id, payload.batch_id)
        qty_in_hand = ledger.qty_in_hand if ledger else 0

        # Sum qty already reserved in active (in-flight) destruction requests
        reserved_result = await self._db.execute(
            select(func.coalesce(func.sum(StockDestruction.qty_to_destroy), 0)).where(
                StockDestruction.node_id == node.node_id,
                StockDestruction.batch_id == payload.batch_id,
                StockDestruction.status.in_(self._ACTIVE_DESTRUCTION_STATUSES),
            )
        )
        already_reserved = reserved_result.scalar() or 0
        available = qty_in_hand - already_reserved

        if qty_to_destroy > available:
            ps = batch.pack_size
            raise _bad(
                "INSUFFICIENT_STOCK",
                f"{qty_in_hand // ps} packs in hand, {already_reserved // ps} already "
                f"reserved in active requests — only {available // ps} packs available "
                "for a new request",
            )

        dr = StockDestruction(
            destruction_id=str(ulid.new()),
            node_id=node.node_id,
            batch_id=payload.batch_id,
            qty_to_destroy=qty_to_destroy,
            reason=payload.reason,
            status=DestructionStatusEnum.PENDING,
            requested_at=_now(),
            ip_address=ip_address,
        )
        self._db.add(dr)
        await self._db.flush()
        return self._to_destruction_response(dr, batch, drug)

    async def cancel_destruction(
        self,
        destruction_id: str,
        node: NodeRegistry,
    ) -> DestructionRequestResponse:
        """Manufacturer cancels a PENDING request before inspector acts."""
        dr = await self._get_destruction(destruction_id)
        if dr.node_id != node.node_id:
            raise _bad("FORBIDDEN", "This is not your destruction request",
                       http=status.HTTP_403_FORBIDDEN)
        if dr.status != DestructionStatusEnum.PENDING:
            raise _bad(
                "INVALID_STATE",
                f"Cannot cancel a request in {dr.status.value} state — "
                "only PENDING requests can be cancelled",
                http=status.HTTP_409_CONFLICT,
            )
        batch = await self._load_batch(dr.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)
        dr.status = DestructionStatusEnum.CANCELLED
        self._db.add(dr)
        await self._db.flush()
        return self._to_destruction_response(dr, batch, drug)

    async def list_destruction_requests(
        self,
        node: NodeRegistry,
        *,
        status_filter: Optional[DestructionStatusEnum] = None,
    ) -> list[DestructionRequestResponse]:
        """Admin sees all; inspector sees own district; manufacturer sees own."""
        q = (
            select(StockDestruction, BatchRegistry, ProductMaster)
            .join(BatchRegistry, StockDestruction.batch_id == BatchRegistry.batch_id)
            .join(ProductMaster, BatchRegistry.drug_code == ProductMaster.drug_code)
        )
        if node.node_type == NodeTypeEnum.ADMIN:
            pass  # see all
        elif node.node_type == NodeTypeEnum.INSPECTOR:
            from services.inspector_districts import get_inspector_district_ids
            covered = await get_inspector_district_ids(self._db, node.node_id)
            q = q.join(NodeRegistry, NodeRegistry.node_id == StockDestruction.node_id).where(
                NodeRegistry.district_id.in_(covered or {""})
            )
        else:
            q = q.where(StockDestruction.node_id == node.node_id)
        if status_filter:
            q = q.where(StockDestruction.status == status_filter)
        q = q.order_by(StockDestruction.requested_at.desc())
        rows = (await self._db.execute(q)).all()
        return [self._to_destruction_response(dr, batch, drug) for dr, batch, drug in rows]

    async def _assert_destruction_in_scope(
        self, dr: StockDestruction, reviewer: NodeRegistry
    ) -> None:
        """Admins bypass; inspectors can only review destructions in their district."""
        if reviewer.node_type != NodeTypeEnum.INSPECTOR:
            return
        firm_district = (await self._db.execute(
            select(NodeRegistry.district_id).where(NodeRegistry.node_id == dr.node_id)
        )).scalar_one_or_none()
        from services.inspector_districts import get_inspector_district_ids
        covered = await get_inspector_district_ids(self._db, reviewer.node_id)
        if firm_district not in covered:
            raise _bad(
                "OUT_OF_DISTRICT",
                "This destruction belongs to a firm outside your assigned districts.",
                http=status.HTTP_403_FORBIDDEN,
            )

    # ── Phase 1: Inspector approves / rejects intent ──────────────────────

    async def approve_destruction_phase1(
        self,
        destruction_id: str,
        inspector: NodeRegistry,
        notes: Optional[str],
    ) -> DestructionRequestResponse:
        """Inspector approves Phase 1. Stock is NOT yet decremented — just locked."""
        dr = await self._get_destruction(destruction_id, expected=DestructionStatusEnum.PENDING)
        await self._assert_destruction_in_scope(dr, inspector)
        batch = await self._load_batch(dr.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)

        dr.status = DestructionStatusEnum.APPROVED
        dr.phase1_reviewed_by = inspector.node_id
        dr.phase1_reviewed_at = _now()
        dr.phase1_review_notes = notes
        self._db.add(dr)
        await self._db.flush()
        await notify(
            self._db, node_id=dr.node_id,
            kind=NotificationKindEnum.DESTRUCTION_APPROVED,
            title="Destruction approved (Phase 1)",
            body=f"Batch {batch.batch_no} · {dr.qty_to_destroy} units approved for destruction. Upload the destruction certificate to proceed.",
            link=f"/dashboard/inventory?tab=destructions&id={dr.destruction_id}",
        )
        return self._to_destruction_response(dr, batch, drug)

    async def reject_destruction_phase1(
        self,
        destruction_id: str,
        inspector: NodeRegistry,
        notes: Optional[str],
    ) -> DestructionRequestResponse:
        """Inspector rejects Phase 1. Terminal — request closed."""
        dr = await self._get_destruction(destruction_id, expected=DestructionStatusEnum.PENDING)
        await self._assert_destruction_in_scope(dr, inspector)
        batch = await self._load_batch(dr.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)

        dr.status = DestructionStatusEnum.REJECTED
        dr.phase1_reviewed_by = inspector.node_id
        dr.phase1_reviewed_at = _now()
        dr.phase1_review_notes = notes
        self._db.add(dr)
        await self._db.flush()
        await notify(
            self._db, node_id=dr.node_id,
            kind=NotificationKindEnum.DESTRUCTION_REJECTED,
            title="Destruction rejected",
            body=f"Batch {batch.batch_no} destruction request was rejected by the inspector."
                 + (f" Notes: {notes}" if notes else ""),
            link=f"/dashboard/inventory?tab=destructions&id={dr.destruction_id}",
        )
        return self._to_destruction_response(dr, batch, drug)

    # ── Destruction certificate upload ────────────────────────────────────

    async def submit_destruction_doc(
        self,
        destruction_id: str,
        doc_s3_key: str,
        node: NodeRegistry,
    ) -> DestructionRequestResponse:
        """Manufacturer uploads destruction certificate after Phase 1 approval.
        Also used to re-upload after DOC_REJECTED."""
        dr = await self._get_destruction(destruction_id)
        if dr.node_id != node.node_id:
            raise _bad("FORBIDDEN", "This is not your destruction request",
                       http=status.HTTP_403_FORBIDDEN)
        if dr.status not in (DestructionStatusEnum.APPROVED, DestructionStatusEnum.DOC_REJECTED):
            raise _bad(
                "INVALID_STATE",
                f"Cannot submit document in {dr.status.value} state — "
                "only APPROVED or DOC_REJECTED requests accept a document",
                http=status.HTTP_409_CONFLICT,
            )
        batch = await self._load_batch(dr.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)

        dr.doc_s3_key = doc_s3_key
        dr.doc_submitted_at = _now()
        dr.status = DestructionStatusEnum.DOC_PENDING
        self._db.add(dr)
        await self._db.flush()
        return self._to_destruction_response(dr, batch, drug)

    # ── Phase 2: Inspector approves / rejects destruction certificate ─────

    async def approve_destruction_phase2(
        self,
        destruction_id: str,
        inspector: NodeRegistry,
        notes: Optional[str],
    ) -> DestructionRequestResponse:
        """Inspector approves certificate. Stock is written off here."""
        dr = await self._get_destruction(destruction_id, expected=DestructionStatusEnum.DOC_PENDING)
        await self._assert_destruction_in_scope(dr, inspector)

        # Must be same inspector who did Phase 1
        if dr.phase1_reviewed_by != inspector.node_id:
            raise _bad(
                "WRONG_INSPECTOR",
                "Phase 2 must be reviewed by the same inspector who approved Phase 1",
                http=status.HTTP_403_FORBIDDEN,
            )

        batch = await self._load_batch(dr.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)

        # Lock ledger and write off stock
        ledger = await self._lock_ledger_row(dr.node_id, dr.batch_id)
        if ledger is None or ledger.qty_in_hand < dr.qty_to_destroy:
            available = ledger.qty_in_hand if ledger else 0
            raise _bad(
                "INSUFFICIENT_STOCK",
                f"Only {available} units in hand at time of final approval",
            )
        ledger.qty_in_hand -= dr.qty_to_destroy
        ledger.last_updated = _now()
        batch.qty_destroyed += dr.qty_to_destroy

        dr.status = DestructionStatusEnum.COMPLETED
        dr.phase2_reviewed_by = inspector.node_id
        dr.phase2_reviewed_at = _now()
        dr.phase2_review_notes = notes
        self._db.add(ledger)
        self._db.add(batch)
        self._db.add(dr)
        await self._db.flush()
        await notify(
            self._db, node_id=dr.node_id,
            kind=NotificationKindEnum.DESTRUCTION_COMPLETED,
            title="Destruction completed (Phase 2)",
            body=f"Batch {batch.batch_no} · {dr.qty_to_destroy} units written off. Stock ledger updated.",
            link=f"/dashboard/inventory?tab=destructions&id={dr.destruction_id}",
        )
        return self._to_destruction_response(dr, batch, drug)

    async def reject_destruction_phase2(
        self,
        destruction_id: str,
        inspector: NodeRegistry,
        notes: Optional[str],
    ) -> DestructionRequestResponse:
        """Inspector rejects certificate. Non-terminal — manufacturer re-uploads."""
        dr = await self._get_destruction(destruction_id, expected=DestructionStatusEnum.DOC_PENDING)
        await self._assert_destruction_in_scope(dr, inspector)

        if dr.phase1_reviewed_by != inspector.node_id:
            raise _bad(
                "WRONG_INSPECTOR",
                "Phase 2 must be reviewed by the same inspector who approved Phase 1",
                http=status.HTTP_403_FORBIDDEN,
            )

        batch = await self._load_batch(dr.batch_id)
        drug = await self._db.get(ProductMaster, batch.drug_code)

        dr.status = DestructionStatusEnum.DOC_REJECTED
        dr.phase2_reviewed_by = inspector.node_id
        dr.phase2_reviewed_at = _now()
        dr.phase2_review_notes = notes
        self._db.add(dr)
        await self._db.flush()
        await notify(
            self._db, node_id=dr.node_id,
            kind=NotificationKindEnum.DESTRUCTION_DOC_REJECTED,
            title="Destruction certificate rejected",
            body=f"Batch {batch.batch_no}: the inspector rejected the destruction certificate. Re-upload to continue."
                 + (f" Notes: {notes}" if notes else ""),
            link=f"/dashboard/inventory?tab=destructions&id={dr.destruction_id}",
        )
        return self._to_destruction_response(dr, batch, drug)

    # ── Destruction helpers ───────────────────────────────────────────────

    async def _get_destruction(
        self,
        destruction_id: str,
        *,
        expected: Optional[DestructionStatusEnum] = None,
    ) -> StockDestruction:
        dr = (await self._db.execute(
            select(StockDestruction).where(
                StockDestruction.destruction_id == destruction_id
            )
        )).scalar_one_or_none()
        if not dr:
            raise _bad("NOT_FOUND", f"Destruction request {destruction_id} not found",
                       http=status.HTTP_404_NOT_FOUND)
        if expected is not None and dr.status != expected:
            raise _bad(
                "INVALID_STATE",
                f"Expected status {expected.value} but request is {dr.status.value}",
                http=status.HTTP_409_CONFLICT,
            )
        return dr

    @staticmethod
    def _to_destruction_response(
        dr: StockDestruction,
        batch: BatchRegistry,
        drug: Optional[ProductMaster],
    ) -> DestructionRequestResponse:
        return DestructionRequestResponse(
            destruction_id=dr.destruction_id,
            node_id=dr.node_id,
            batch_id=dr.batch_id,
            batch_no=batch.batch_no,
            pack_size=batch.pack_size,
            drug_generic_name=drug.generic_name if drug else None,
            drug_code=batch.drug_code,
            qty_to_destroy=dr.qty_to_destroy,
            reason=dr.reason,
            status=dr.status,
            requested_at=dr.requested_at,
            phase1_reviewed_by=dr.phase1_reviewed_by,
            phase1_reviewed_at=dr.phase1_reviewed_at,
            phase1_review_notes=dr.phase1_review_notes,
            doc_s3_key=dr.doc_s3_key,
            doc_submitted_at=dr.doc_submitted_at,
            phase2_reviewed_by=dr.phase2_reviewed_by,
            phase2_reviewed_at=dr.phase2_reviewed_at,
            phase2_review_notes=dr.phase2_review_notes,
        )
