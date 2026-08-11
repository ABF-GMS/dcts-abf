"""Role-scoped operational report data and filters."""
from __future__ import annotations

from datetime import UTC, date, datetime, time
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select, union
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from core.database import get_db
from core.deps import get_current_node
from models.batch_registry import BatchRegistry
from models.customer_sale import CustomerSale
from models.enums import NodeTypeEnum
from models.manufacturer_sku import ManufacturerSku
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from models.transaction_log import TransactionLog
from schemas.common import ApiResponse

router = APIRouter(prefix="/reports", tags=["Reports"])


class ReportFilters:
    """Optional filters shared by report endpoints.

    The date field is report-specific: sale date, transaction date, or batch
    expiry date. All other filters describe the physical batch.
    """

    def __init__(
        self,
        date_from: date | None = Query(default=None, alias="from"),
        date_to: date | None = Query(default=None, alias="to"),
        drug_code: str | None = Query(default=None),
        dosage_form: str | None = Query(default=None, max_length=50),
        strength_value: Decimal | None = Query(default=None),
        strength_unit: str | None = Query(default=None, max_length=30),
        batch_no: str | None = Query(default=None, max_length=100),
        manufacturer_id: str | None = Query(default=None, max_length=50),
        firm_id: str | None = Query(default=None, max_length=50),
    ):
        if date_from and date_to and date_from > date_to:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": "VALIDATION_ERROR", "message": "From date cannot be after to date", "field": "from"},
            )
        self.date_from = date_from
        self.date_to = date_to
        self.drug_code = drug_code
        self.dosage_form = dosage_form.strip() if dosage_form else None
        self.strength_value = strength_value
        self.strength_unit = strength_unit.strip() if strength_unit else None
        self.batch_no = batch_no.strip() if batch_no else None
        self.manufacturer_id = manufacturer_id
        self.firm_id = firm_id


async def _district_scope(db: AsyncSession, node: NodeRegistry) -> list[str]:
    if node.node_type != NodeTypeEnum.INSPECTOR:
        return []
    from services.inspector_districts import get_inspector_district_ids

    return list(await get_inspector_district_ids(db, node.node_id))


async def _scope(db: AsyncSession, node: NodeRegistry, node_id_column):
    if node.node_type == NodeTypeEnum.ADMIN:
        return []
    if node.node_type == NodeTypeEnum.INSPECTOR:
        return [NodeRegistry.district_id.in_((await _district_scope(db, node)) or {""})]
    return [node_id_column == node.node_id]


def _batch_filters(filters: ReportFilters) -> list:
    values = []
    if filters.drug_code:
        values.append(BatchRegistry.drug_code == filters.drug_code)
    if filters.dosage_form:
        values.append(ManufacturerSku.dosage_form.ilike(filters.dosage_form))
    if filters.strength_value is not None:
        values.append(ManufacturerSku.strength_value == filters.strength_value)
    if filters.strength_unit:
        values.append(ManufacturerSku.strength_unit.ilike(filters.strength_unit))
    if filters.batch_no:
        values.append(BatchRegistry.batch_no.ilike(f"%{filters.batch_no}%"))
    if filters.manufacturer_id:
        values.append(BatchRegistry.manufacturer_id == filters.manufacturer_id)
    return values


def _ensure_organisation_filter_allowed(node: NodeRegistry, filters: ReportFilters) -> None:
    if node.node_type not in (NodeTypeEnum.ADMIN, NodeTypeEnum.INSPECTOR) and (
        filters.manufacturer_id or filters.firm_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "ROLE_FORBIDDEN", "message": "Firm users cannot filter other organisations"},
        )


def _formulation(sku: ManufacturerSku) -> str:
    return f"{sku.dosage_form} {sku.strength_value} {sku.strength_unit}"


@router.get("/filter-options", response_model=ApiResponse[dict])
async def filter_options(
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(get_current_node),
):
    """Return options appropriate to the caller's report scope."""
    if node.node_type == NodeTypeEnum.ADMIN:
        batch_ids = select(BatchRegistry.batch_id)
        organisation_scope = []
    elif node.node_type == NodeTypeEnum.INSPECTOR:
        districts = (await _district_scope(db, node)) or [""]
        batch_ids = union(
            select(StockLedger.batch_id).join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id).where(NodeRegistry.district_id.in_(districts)),
            select(TransactionLog.batch_id).join(NodeRegistry, TransactionLog.from_node_id == NodeRegistry.node_id).where(NodeRegistry.district_id.in_(districts)),
            select(CustomerSale.batch_id).join(NodeRegistry, CustomerSale.retailer_node_id == NodeRegistry.node_id).where(NodeRegistry.district_id.in_(districts)),
        )
        organisation_scope = [NodeRegistry.district_id.in_(districts)]
    else:
        batch_ids = union(
            select(StockLedger.batch_id).where(StockLedger.node_id == node.node_id),
            select(TransactionLog.batch_id).where(TransactionLog.from_node_id == node.node_id),
            select(CustomerSale.batch_id).where(CustomerSale.retailer_node_id == node.node_id),
        )
        organisation_scope = []

    batch_ids = batch_ids.subquery()
    sku_rows = (await db.execute(
        select(ManufacturerSku)
        .join(BatchRegistry, BatchRegistry.mfr_sku_id == ManufacturerSku.sku_id)
        .join(batch_ids, batch_ids.c.batch_id == BatchRegistry.batch_id)
        .order_by(ManufacturerSku.dosage_form, ManufacturerSku.strength_value, ManufacturerSku.strength_unit)
    )).scalars().all()
    drug_rows = (await db.execute(
        select(ProductMaster.drug_code, ProductMaster.generic_name)
        .join(BatchRegistry, BatchRegistry.drug_code == ProductMaster.drug_code)
        .join(batch_ids, batch_ids.c.batch_id == BatchRegistry.batch_id)
        .distinct()
        .order_by(ProductMaster.generic_name)
    )).all()

    organisations: list[dict] = []
    manufacturers: list[dict] = []
    if node.node_type in (NodeTypeEnum.ADMIN, NodeTypeEnum.INSPECTOR):
        org_rows = (await db.execute(
            select(NodeRegistry.node_id, NodeRegistry.trade_name, NodeRegistry.node_type)
            .where(*organisation_scope)
            .order_by(NodeRegistry.trade_name)
        )).all()
        organisations = [
            {"node_id": node_id, "trade_name": name, "node_type": node_type.value}
            for node_id, name, node_type in org_rows
        ]
        manufacturers = [item for item in organisations if item["node_type"] == NodeTypeEnum.MANUFACTURER.value]

    formulations = []
    seen = set()
    for sku in sku_rows:
        key = (sku.dosage_form, str(sku.strength_value), sku.strength_unit)
        if key not in seen:
            seen.add(key)
            formulations.append({
                "dosage_form": sku.dosage_form,
                "strength_value": str(sku.strength_value),
                "strength_unit": sku.strength_unit,
                "label": _formulation(sku),
            })
    return ApiResponse.ok({
        "drugs": [{"drug_code": code, "name": name} for code, name in drug_rows],
        "formulations": formulations,
        "manufacturers": manufacturers,
        "firms": organisations,
    })


@router.get("/sales", response_model=ApiResponse[list[dict]])
async def sale_list(
    filters: ReportFilters = Depends(),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(get_current_node),
):
    _ensure_organisation_filter_allowed(node, filters)
    scope = await _scope(db, node, CustomerSale.retailer_node_id)
    manufacturer = aliased(NodeRegistry)
    values = [*scope, *_batch_filters(filters)]
    if filters.firm_id:
        values.append(CustomerSale.retailer_node_id == filters.firm_id)
    if filters.date_from:
        values.append(CustomerSale.invoice_date >= filters.date_from)
    if filters.date_to:
        values.append(CustomerSale.invoice_date <= filters.date_to)
    rows = (await db.execute(
        select(CustomerSale, BatchRegistry, ProductMaster, ManufacturerSku, NodeRegistry, manufacturer)
        .join(BatchRegistry, CustomerSale.batch_id == BatchRegistry.batch_id)
        .join(ManufacturerSku, BatchRegistry.mfr_sku_id == ManufacturerSku.sku_id)
        .join(ProductMaster, CustomerSale.drug_code == ProductMaster.drug_code)
        .join(NodeRegistry, CustomerSale.retailer_node_id == NodeRegistry.node_id)
        .join(manufacturer, BatchRegistry.manufacturer_id == manufacturer.node_id)
        .where(*values).order_by(CustomerSale.sold_at.desc()).limit(500)
    )).all()
    return ApiResponse.ok([{
        "date": sale.invoice_date.isoformat(), "firm": firm.trade_name,
        "patient": sale.customer_name, "manufacturer": manufacturer_node.trade_name,
        "drug": drug.generic_name, "formulation": _formulation(sku), "batch_no": batch.batch_no,
        "units_dispensed": sale.qty, "invoice_no": sale.invoice_no,
    } for sale, batch, drug, sku, firm, manufacturer_node in rows])


@router.get("/stock", response_model=ApiResponse[list[dict]])
async def current_stock(
    filters: ReportFilters = Depends(),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(get_current_node),
):
    _ensure_organisation_filter_allowed(node, filters)
    scope = await _scope(db, node, StockLedger.node_id)
    values = [StockLedger.qty_in_hand > 0, *scope, *_batch_filters(filters)]
    if filters.firm_id:
        values.append(StockLedger.node_id == filters.firm_id)
    if filters.date_from:
        values.append(BatchRegistry.expiry_date >= filters.date_from)
    if filters.date_to:
        values.append(BatchRegistry.expiry_date <= filters.date_to)
    rows = (await db.execute(
        select(StockLedger, BatchRegistry, ProductMaster, ManufacturerSku, NodeRegistry)
        .join(BatchRegistry, StockLedger.batch_id == BatchRegistry.batch_id)
        .join(ManufacturerSku, BatchRegistry.mfr_sku_id == ManufacturerSku.sku_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .where(*values).order_by(BatchRegistry.expiry_date).limit(500)
    )).all()
    return ApiResponse.ok([{
        "firm": firm.trade_name, "drug": drug.generic_name, "formulation": _formulation(sku),
        "batch_no": batch.batch_no, "expiry_date": batch.expiry_date.isoformat(),
        "units_in_hand": ledger.qty_in_hand,
    } for ledger, batch, drug, sku, firm in rows])


@router.get("/stock-register", response_model=ApiResponse[list[dict]])
async def stock_register(
    filters: ReportFilters = Depends(),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(get_current_node),
):
    _ensure_organisation_filter_allowed(node, filters)
    scope = await _scope(db, node, TransactionLog.from_node_id)
    values = [*scope, *_batch_filters(filters)]
    if filters.firm_id:
        values.append(TransactionLog.from_node_id == filters.firm_id)
    if filters.date_from:
        values.append(TransactionLog.initiated_at >= datetime.combine(filters.date_from, time.min, tzinfo=UTC))
    if filters.date_to:
        values.append(TransactionLog.initiated_at <= datetime.combine(filters.date_to, time.max, tzinfo=UTC))
    rows = (await db.execute(
        select(TransactionLog, BatchRegistry, ProductMaster, ManufacturerSku, NodeRegistry)
        .join(BatchRegistry, TransactionLog.batch_id == BatchRegistry.batch_id)
        .join(ManufacturerSku, BatchRegistry.mfr_sku_id == ManufacturerSku.sku_id)
        .join(ProductMaster, TransactionLog.drug_code == ProductMaster.drug_code)
        .join(NodeRegistry, TransactionLog.from_node_id == NodeRegistry.node_id)
        .where(*values).order_by(TransactionLog.initiated_at.desc()).limit(500)
    )).all()
    return ApiResponse.ok([{
        "date": txn.initiated_at.isoformat(), "firm": firm.trade_name,
        "type": txn.txn_type.value, "status": txn.status.value, "drug": drug.generic_name,
        "formulation": _formulation(sku), "batch_no": batch.batch_no,
        "units": txn.qty, "invoice_no": txn.invoice_no,
    } for txn, batch, drug, sku, firm in rows])


@router.get("/expiry", response_model=ApiResponse[list[dict]])
async def expired_stock(
    filters: ReportFilters = Depends(),
    db: AsyncSession = Depends(get_db),
    node: NodeRegistry = Depends(get_current_node),
):
    _ensure_organisation_filter_allowed(node, filters)
    scope = await _scope(db, node, StockLedger.node_id)
    values = [StockLedger.qty_in_hand > 0, BatchRegistry.expiry_date < date.today(), *scope, *_batch_filters(filters)]
    if filters.firm_id:
        values.append(StockLedger.node_id == filters.firm_id)
    if filters.date_from:
        values.append(BatchRegistry.expiry_date >= filters.date_from)
    if filters.date_to:
        values.append(BatchRegistry.expiry_date <= filters.date_to)
    rows = (await db.execute(
        select(StockLedger, BatchRegistry, ProductMaster, ManufacturerSku, NodeRegistry)
        .join(BatchRegistry, StockLedger.batch_id == BatchRegistry.batch_id)
        .join(ManufacturerSku, BatchRegistry.mfr_sku_id == ManufacturerSku.sku_id)
        .join(ProductMaster, StockLedger.drug_code == ProductMaster.drug_code)
        .join(NodeRegistry, StockLedger.node_id == NodeRegistry.node_id)
        .where(*values).order_by(BatchRegistry.expiry_date).limit(500)
    )).all()
    return ApiResponse.ok([{
        "firm": firm.trade_name, "drug": drug.generic_name, "formulation": _formulation(sku),
        "batch_no": batch.batch_no, "expiry_date": batch.expiry_date.isoformat(),
        "units_in_hand": ledger.qty_in_hand,
    } for ledger, batch, drug, sku, firm in rows])
