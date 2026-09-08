"""
Excess-stock alerting for controlled life-saving drugs.

Per the Punjab regulator, excess-stock limits are defined ONLY for two
controlled molecules — Tramadol and Tapentadol — and only in **oral solid
dosage** form (tablets / capsules). The cap varies by licensee category:

    Retailer    →   500 units
    Wholesaler  → 5,000 units
    C&F agent   → 50,000 units

(Manufacturers are not capped — Punjab is a consuming, not manufacturing, state.)
No other drug and no other dosage form is alerted on. Low-stock alerting is
intentionally not implemented.
"""
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from models.batch_registry import BatchRegistry
from models.enums import NodeTypeEnum
from models.excess_stock_cap import ExcessStockCap
from models.manufacturer_sku import ManufacturerSku
from models.node_registry import NodeRegistry
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger

# Tapentadol (MOL-004) and Tramadol (MOL-014) — both Schedule H1.
EXCESS_DRUG_CODES: set[str] = {"MOL-004", "MOL-014"}

# Oral solid dosage forms the cap applies to.
OSD_FORMS: set[str] = {"TABLET", "CAPSULE"}

# Initial excess caps (units = tablets/capsules) by licensee category. These
# remain the fallback until the admin-managed settings have been migrated.
EXCESS_LIMIT_BY_TYPE: dict[NodeTypeEnum, int] = {
    NodeTypeEnum.RETAILER: 500,
    NodeTypeEnum.WHOLESALER: 5_000,
    NodeTypeEnum.CF_AGENT: 50_000,
}

# Healthcare establishments may be configured from the same admin screen, but
# intentionally have no pre-filled cap: the regulator must set it explicitly.
CAPPED_NODE_TYPES: tuple[NodeTypeEnum, ...] = (
    NodeTypeEnum.RETAILER,
    NodeTypeEnum.WHOLESALER,
    NodeTypeEnum.CF_AGENT,
    NodeTypeEnum.HOSPITAL,
    NodeTypeEnum.DE_ADDICTION_CENTER,
)


async def get_excess_limits(db: AsyncSession) -> dict[NodeTypeEnum, int]:
    """Return configured caps, retaining statutory defaults until migrated data exists."""
    rows = (await db.execute(select(ExcessStockCap.node_type, ExcessStockCap.cap))).all()
    limits = EXCESS_LIMIT_BY_TYPE.copy()
    for node_type, cap in rows:
        if node_type in CAPPED_NODE_TYPES:
            limits[node_type] = int(cap)
    return limits


async def compute_excess_stock(db: AsyncSession, node: NodeRegistry) -> list[dict]:
    """Return excess-stock alerts for `node` — one entry per capped drug whose
    on-hand OSD quantity exceeds the licensee-category limit.

    Each entry: {drug_code, generic_name, qty, high_stock_threshold}. The
    `high_stock_threshold` key carries the category limit (kept for the existing
    dashboard renderer, which shows "qty / threshold").
    """
    limit = (await get_excess_limits(db)).get(node.node_type)
    if limit is None:
        return []

    rows = (await db.execute(
        select(
            ProductMaster.drug_code,
            ProductMaster.generic_name,
            func.coalesce(func.sum(StockLedger.qty_in_hand), 0).label("qty"),
        )
        .join(BatchRegistry, BatchRegistry.drug_code == ProductMaster.drug_code)
        .join(ManufacturerSku, ManufacturerSku.sku_id == BatchRegistry.mfr_sku_id)
        .join(StockLedger, StockLedger.batch_id == BatchRegistry.batch_id)
        .where(
            StockLedger.node_id == node.node_id,
            ProductMaster.drug_code.in_(EXCESS_DRUG_CODES),
            ManufacturerSku.dosage_form.in_(OSD_FORMS),
            StockLedger.qty_in_hand > 0,
        )
        .group_by(ProductMaster.drug_code, ProductMaster.generic_name)
    )).all()

    out: list[dict] = []
    for r in rows:
        qty = int(r.qty or 0)
        if qty > limit:
            out.append({
                "drug_code": r.drug_code,
                "generic_name": r.generic_name,
                "qty": qty,
                "high_stock_threshold": limit,
            })
    out.sort(key=lambda d: -d["qty"])
    return out
