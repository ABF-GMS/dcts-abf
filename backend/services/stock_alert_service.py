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
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from models.batch_registry import BatchRegistry
from models.enums import NodeStatusEnum, NodeTypeEnum, NotificationKindEnum
from models.excess_stock_cap import ExcessStockCap
from models.manufacturer_sku import ManufacturerSku
from models.node_registry import NodeRegistry
from models.notification import Notification
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger

logger = logging.getLogger(__name__)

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


# ── Dashboard alerts ─────────────────────────────────────────────

# A firm sitting over its cap stays over it for days. Re-notifying every sweep
# would bury the bell, so the same (firm, drug) alert is raised at most once
# within this window.
_ALERT_COOLDOWN = timedelta(days=1)


async def sweep_excess_stock_alerts(db: AsyncSession) -> int:
    """Raise a notification for every firm currently over its excess cap.

    Admins get one notification per offending (firm, drug), and the firm
    itself gets one so it can act. Returns the number raised.

    Thresholds are never read here: `compute_excess_stock` resolves them
    through `get_excess_limits`, so a cap the regulator edits on the admin
    screen takes effect in the bell on the next sweep, and the Excess Stock
    tab and the notification can never disagree. A type in
    `CAPPED_NODE_TYPES` with no configured cap yields nothing.
    """
    now = datetime.now(UTC)
    since = now - _ALERT_COOLDOWN

    firms = (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.node_type.in_(list(CAPPED_NODE_TYPES)),
            NodeRegistry.status == NodeStatusEnum.APPROVED,
        )
    )).scalars().all()
    if not firms:
        return 0

    admin_ids = list((await db.execute(
        select(NodeRegistry.node_id).where(
            NodeRegistry.node_type == NodeTypeEnum.ADMIN
        )
    )).scalars().all())

    # One query for everything raised recently, so the cooldown check does not
    # go back to the database once per firm.
    recent = {
        (node_id, title)
        for node_id, title in (await db.execute(
            select(Notification.node_id, Notification.title).where(
                Notification.kind == NotificationKindEnum.EXCESS_STOCK,
                Notification.created_at >= since,
            )
        )).all()
    }

    from services.notification_service import notify

    raised = 0
    for firm in firms:
        for alert in await compute_excess_stock(db, firm):
            # notification.title is String(200); two names can exceed it.
            title = (
                f"Excess stock · {firm.trade_name} · {alert['generic_name']}"
            )[:200]
            body = (
                f"{alert['qty']:,} units on hand against a "
                f"{alert['high_stock_threshold']:,}-unit cap for a "
                f"{firm.node_type.value.replace('_', ' ').lower()}."
            )
            for recipient in [*admin_ids, firm.node_id]:
                if (recipient, title) in recent:
                    continue
                await notify(
                    db, node_id=recipient,
                    kind=NotificationKindEnum.EXCESS_STOCK,
                    title=title,
                    body=body,
                    link="/admin/stocks/alerts" if recipient in admin_ids
                         else "/dashboard/inventory",
                )
                recent.add((recipient, title))
                raised += 1

    if raised:
        await db.commit()
    logger.info("excess-stock sweep raised %d notification(s)", raised)
    return raised
