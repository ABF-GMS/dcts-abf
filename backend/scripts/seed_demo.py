"""
DCTS demo data seeder.

Generates a realistic year of activity for the admin dashboard:

  * 3 districts in geography_district  (Ludhiana, Gurdaspur, Bathinda)
  * Per-drug low/high thresholds on product_master
  * ~12 manufacturers + ~28 C&F agents + ~6 wholesalers + ~24 retailers
    + ~6 hospitals + ~3 de-addiction centres across the 3 districts
  * Drug authorizations for every wholesaler + retailer
  * Downstream flow: C&F→wholesaler→retailer, retailer→hospital/de-addiction,
    and retailer→customer terminal sales
  * Edge-case firms: PENDING approval, expiring license, rejected docs
  * Initial batches per manufacturer (mix of fresh, near-expiry, expired)
  * ~30k transactions spread across the last 365 days
        - weekday-heavy, weekend-light volume
        - cross-district flow
        - mostly SALE; some RETURN; some ADJUSTMENT
        - mix of CONFIRMED (majority), REJECTED, CANCELLED, INITIATED (in-flight)
  * Destructions in all 7 statuses
  * License renewals: a few PENDING, some APPROVED, one REJECTED
  * Demo credentials written to docs/DEMO-CREDENTIALS.md

All demo firms are identified by contact_email ending in `@demo.dcts`.
The wipe path keys off that suffix and only touches rows it created.

Usage (from backend/):
    uv run python scripts/seed_demo.py --yes
    uv run python scripts/seed_demo.py --reset --yes   # wipe prior demo data first
"""
from __future__ import annotations

import argparse
import asyncio
import random
import sys
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import ulid
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, ".")

from core.config import get_settings  # noqa: E402

import models  # noqa: F401,E402 — register relationships
from models.batch_registry import BatchRegistry  # noqa: E402
from models.cf_wholesaler_link import CfWholesalerLink  # noqa: E402
from models.customer_sale import CustomerSale  # noqa: E402
from models.firm_drug_authorization import FirmDrugAuthorization  # noqa: E402
from models.enums import (  # noqa: E402
    AckReasonCodeEnum,
    CfWholesalerLinkStatusEnum,
    DestructionStatusEnum,
    DocVerificationStatusEnum,
    DosageFormEnum,
    GstinVerificationStatusEnum,
    LicenseRenewalStatusEnum,
    MfrFormulationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    StrengthUnitEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from models.firm_premise_photo import FirmPremisePhoto  # noqa: E402
from models.geography_district import GeographyDistrict  # noqa: E402
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval  # noqa: E402
from models.manufacturer_sku import ManufacturerSku  # noqa: E402
from models.license_renewal import LicenseRenewalRequest  # noqa: E402
from models.node_registry import NodeRegistry  # noqa: E402
from models.notification import Notification  # noqa: E402
from models.product_master import ProductMaster  # noqa: E402
from models.stock_destruction import StockDestruction  # noqa: E402
from models.stock_ledger import StockLedger  # noqa: E402
from models.transaction_acknowledgement import TransactionAcknowledgement  # noqa: E402
from models.transaction_log import TransactionLog  # noqa: E402

# ─── Tunables ─────────────────────────────────────────────────────────────────

DEMO_EMAIL_SUFFIX = "@demo.dcts"
DEMO_PASSWORD = "Demo@2025"        # not actually used — cognito_sub stays NULL
DEMO_BANNER_DISTRICTS = ["Ludhiana", "Gurdaspur", "Bathinda"]

MFR_PER_DISTRICT = 4               # 12 total
CFA_PER_DISTRICT = 9               # 27 total (>2x manufacturers)
WHL_PER_DISTRICT = 2               # 6 total — exercises the partner UI
RET_PER_DISTRICT = 8               # 24 total — lots of pharmacies
HOSP_PER_DISTRICT = 2              # 6 total — retailer-outbound destination
DAC_PER_DISTRICT = 1               # 3 total — de-addiction centres

TARGET_TXNS = 30_000               # spread across 365 days
SEED_DAYS = 365
SEED_RNG = random.Random(20260520)

PUNJAB_PINCODES = {
    "Ludhiana": "141001",
    "Gurdaspur": "143521",
    "Bathinda": "151001",
}

PUNJAB_POLICE = {
    "Ludhiana": "Division 5",
    "Gurdaspur": "City Police Station",
    "Bathinda": "Kotwali",
}

# Per-drug thresholds (state-wide). These ranges roughly reflect each
# molecule's typical inventory footprint — H1 / X drugs (controlled) sit
# at lower volumes than schedule-H bulk molecules.
PRODUCT_THRESHOLDS: dict[str, tuple[int, int]] = {
    "MOL-001": (3000, 25000),   # Pregabalin
    "MOL-002": (3000, 25000),   # Gabapentin
    "MOL-003": (5000, 30000),   # Dicyclomine
    "MOL-004": (1500, 12000),   # Tapentadol H1
    "MOL-005": (2000, 15000),   # Zopiclone
    "MOL-006": (2000, 15000),   # Flupentixol
    "MOL-007": (2000, 15000),   # Carisoprodol
    "MOL-008": (1500, 12000),   # Lorazepam
    "MOL-009": (2000, 15000),   # Zolpidem
    "MOL-010": (2000, 15000),   # Chlordiazepoxide
    "MOL-011": (1500, 12000),   # Etizolam
    "MOL-012": (1500, 12000),   # Alprazolam
    "MOL-013": (1500, 12000),   # Clonazepam
    "MOL-014": (1500, 12000),   # Tramadol H1
    "MOL-015": (2000, 15000),   # Diazepam
    "MOL-016": (800, 6000),     # Buprenorphine X
    "MOL-017": (2500, 18000),   # Diphenoxylate
    "MOL-018": (800, 5000),     # Pentazocine X
    "MOL-019": (1500, 12000),   # Nitrazepam
    "MOL-020": (2000, 15000),   # Dextropropoxyphene
    "MOL-021": (800, 6000),     # Codeine X
}

# Trade-name pool — gives the firm list some variety without being clever.
MFR_NAME_POOL = [
    "Orion Pharma", "Hindlabs Formulations", "Vinodyl Healthcare",
    "Trident Remedies", "Apex Biotech", "Sumit Pharmaceuticals",
    "Punjab Bio Sciences", "Akal Drug House", "Nimbus Labs",
    "Greenleaf Pharma", "Mehta Therapeutics", "Sahota Healthcare",
    "Concord Lifesciences", "Maxwell Generics", "Premier Pharma Works",
    "Sukhmani Drug Co", "Khalsa Healthcare", "Bharat Bioformulations",
]
CFA_NAME_POOL = [
    "Singh & Co. Agencies", "Gill Drug Distributors", "Bedi C&F Services",
    "Bansal Logistics", "Garg Pharma Agency", "Verma Distributors",
    "Khanna Drug Carriers", "Mehrok Agencies", "Punj Drug Distributors",
    "Bajwa Healthcare Agencies", "Sandhu Distributors", "Brar & Sons C&F",
    "Sodhi Drug Agency", "Walia Pharma Distributors", "Ratan Pharma Agencies",
    "Madhok Distributors", "Sehgal Drug Co", "Chawla Agencies",
    "Suri Pharma Carriers", "Goyal Pharma Distributors",
    "Mongia Pharma", "Mahindru Agencies", "Aulakh Distributors",
    "Sodhi Brothers C&F", "Talwar Agencies", "Wadhwa Pharma Distributors",
    "Behl & Co C&F", "Kohli Drug Agency", "Saini Distributors",
    "Dhillon Drug Carriers",
]
WHL_NAME_POOL = [
    "Ravi Wholesale Pharma", "Prime Drug Wholesalers", "Northern Pharma Hub",
    "Trinity Wholesale Drugs", "Punjab Drug Wholesalers", "Anand Wholesale Agency",
    "Sehgal Drug Wholesale", "Hari Pharma Wholesale", "Aastha Wholesalers",
]
RET_NAME_POOL = [
    "MedPlus Pharmacy", "City Chemist", "Apollo Pharmacy", "Wellness Forever",
    "Guru Nanak Medicos", "Sharma Medical Store", "New Life Pharmacy",
    "Janta Medical Hall", "Sahni Chemists", "Care & Cure Pharmacy",
    "Bansal Medicos", "Shri Ram Medical Store", "Health First Pharmacy",
    "Singla Medical Hall", "Verma Chemists", "Goyal Medicos",
    "Lifeline Pharmacy", "Punjab Medical Store", "Dhillon Chemists",
    "Arora Medical Hall", "Kalyan Pharmacy", "Sukhdev Medicos",
    "Trust Pharmacy", "Galaxy Chemists",
]
HOSP_NAME_POOL = [
    "Civil Hospital", "Sacred Heart Hospital", "Dayanand Medical Centre",
    "Christian Medical Hospital", "Guru Teg Bahadur Hospital",
    "Fortis Care Hospital", "Mohan Dai Oswal Hospital",
]
DAC_NAME_POOL = [
    "Nava Jeevan De-addiction Centre", "Hope Rehabilitation Centre",
    "New Dawn De-addiction Centre", "Sanjeevani Rehab Centre",
]

# Anomaly mix for transactions
TXN_OUTCOME_WEIGHTS = [
    ("CONFIRMED",  88),
    ("REJECTED",    4),
    ("CANCELLED",   3),
    ("INITIATED",   5),    # still in-flight; populates pending ACKs
]

REJECTION_REASONS = [
    AckReasonCodeEnum.DAMAGED,
    AckReasonCodeEnum.WRONG_QTY,
    AckReasonCodeEnum.WRONG_BATCH,
    AckReasonCodeEnum.EXPIRED,
    AckReasonCodeEnum.NEVER_RECEIVED,
]
CANCEL_REASONS = [
    AckReasonCodeEnum.DATA_ENTRY_ERROR,
    AckReasonCodeEnum.OTHER,
]

# ─── Small helpers ────────────────────────────────────────────────────────────


def _ufid(node_type: NodeTypeEnum, approved_at: datetime, n: int) -> str:
    prefix = {
        NodeTypeEnum.MANUFACTURER: "MFR",
        NodeTypeEnum.CF_AGENT: "CFA",       # legacy seed prefix (vs prod "CNF")
        NodeTypeEnum.WHOLESALER: "WHL",
        NodeTypeEnum.RETAILER: "RET",
        NodeTypeEnum.HOSPITAL: "HOSP",
        NodeTypeEnum.DE_ADDICTION_CENTER: "DAC",
    }.get(node_type, "FRM")
    return f"{prefix}-{approved_at.strftime('%Y%m%d')}-{n:05d}"


def _weighted_pick(weighted: list[tuple[str, int]]) -> str:
    total = sum(w for _, w in weighted)
    r = SEED_RNG.uniform(0, total)
    acc = 0.0
    for key, w in weighted:
        acc += w
        if r <= acc:
            return key
    return weighted[-1][0]


def _txns_for_day(day_offset: int) -> int:
    """Roughly `TARGET_TXNS / SEED_DAYS` per day with weekday weight."""
    d = date.today() - timedelta(days=day_offset)
    base = TARGET_TXNS / SEED_DAYS
    weekday = d.weekday()
    factor = 1.25 if weekday < 5 else 0.4                 # weekdays heavier
    if weekday == 6:
        factor *= 0.5                                     # Sunday dead
    return max(1, int(SEED_RNG.gauss(mu=base * factor, sigma=base * 0.15)))


def _backdated_dt(days_ago: int, *, hour_jitter: bool = True) -> datetime:
    d = datetime.now(UTC) - timedelta(days=days_ago)
    if hour_jitter:
        d = d.replace(
            hour=SEED_RNG.randint(8, 19),
            minute=SEED_RNG.randint(0, 59),
            second=SEED_RNG.randint(0, 59),
            microsecond=0,
        )
    return d


def _stub_s3(kind: str, owner_id: str) -> str:
    return f"s3://demo-dcts/{kind}/{owner_id}.pdf"


# ─── Wipe path ───────────────────────────────────────────────────────────────


async def wipe_demo(db: AsyncSession) -> None:
    """
    Delete every row this seeder is responsible for.

    Keys off contact_email LIKE %@demo.dcts on node_registry. We need to
    temporarily disable the transaction_log immutability trigger because
    the seeder previously wrote backdated rows that the wipe must DELETE.
    """
    # Resolve demo node ids
    rows = (await db.execute(
        select(NodeRegistry.node_id).where(NodeRegistry.contact_email.like(f"%{DEMO_EMAIL_SUFFIX}"))
    )).scalars().all()
    if not rows:
        print("  (no prior demo firms found)")
        return
    demo_ids = list(rows)
    print(f"  wiping {len(demo_ids)} demo firms and their dependent rows…")

    # Both transaction_log AND transaction_acknowledgement carry an
    # immutability trigger (BEFORE UPDATE/DELETE) — disable both so the wipe
    # can delete the backdated rows it wrote.
    await db.execute(text("ALTER TABLE transaction_log DISABLE TRIGGER trg_transaction_log_immutable"))
    await db.execute(text("ALTER TABLE transaction_acknowledgement DISABLE TRIGGER trg_transaction_ack_immutable"))
    try:
        # Order matters — children before parents
        await db.execute(delete(Notification).where(Notification.node_id.in_(demo_ids)))
        # Wholesaler partnership links — CASCADE-d by the FKs once the node
        # rows go, but deleting explicitly keeps the demo idempotent if a
        # cross-link was added by hand.
        await db.execute(delete(CfWholesalerLink).where(
            CfWholesalerLink.cf_node_id.in_(demo_ids)
            | CfWholesalerLink.wholesaler_node_id.in_(demo_ids)
        ))
        await db.execute(delete(TransactionAcknowledgement).where(
            TransactionAcknowledgement.acted_by_node_id.in_(demo_ids)
        ))
        await db.execute(delete(TransactionLog).where(
            TransactionLog.from_node_id.in_(demo_ids) | TransactionLog.to_node_id.in_(demo_ids)
        ))
        # customer_sale references node + batch (RESTRICT) — clear before batches.
        await db.execute(delete(CustomerSale).where(CustomerSale.retailer_node_id.in_(demo_ids)))
        await db.execute(delete(FirmDrugAuthorization).where(FirmDrugAuthorization.node_id.in_(demo_ids)))
        await db.execute(delete(StockLedger).where(StockLedger.node_id.in_(demo_ids)))
        await db.execute(delete(StockDestruction).where(StockDestruction.node_id.in_(demo_ids)))
        await db.execute(delete(LicenseRenewalRequest).where(LicenseRenewalRequest.node_id.in_(demo_ids)))
        await db.execute(delete(BatchRegistry).where(BatchRegistry.manufacturer_id.in_(demo_ids)))
        await db.execute(
            delete(ManufacturerMoleculeApproval)
            .where(ManufacturerMoleculeApproval.mfr_node_id.in_(demo_ids))
        )
        await db.execute(delete(FirmPremisePhoto).where(FirmPremisePhoto.node_id.in_(demo_ids)))
        await db.execute(delete(NodeRegistry).where(NodeRegistry.node_id.in_(demo_ids)))
        # Re-enable inside the same transaction, then commit atomically.
        await db.execute(text("ALTER TABLE transaction_acknowledgement ENABLE TRIGGER trg_transaction_ack_immutable"))
        await db.execute(text("ALTER TABLE transaction_log ENABLE TRIGGER trg_transaction_log_immutable"))
        await db.commit()
    except Exception:
        # Roll back so the real error propagates instead of being masked by a
        # follow-up "transaction is aborted" on the trigger re-enable. DDL is
        # transactional in Postgres, so the rollback also reverts the DISABLEs.
        await db.rollback()
        raise
    print("  wipe complete.")


# ─── Build phases ────────────────────────────────────────────────────────────


async def ensure_districts(db: AsyncSession) -> None:
    existing = (await db.execute(
        select(GeographyDistrict.name).where(GeographyDistrict.state == "Punjab")
    )).scalars().all()
    have = set(existing)
    added = 0
    for name in DEMO_BANNER_DISTRICTS:
        if name in have:
            continue
        db.add(GeographyDistrict(
            district_id=str(ulid.new()),
            state="Punjab",
            name=name,
            is_active=True,
        ))
        added += 1
    if added:
        await db.commit()
    print(f"  districts: {added} added, {len(have)} existed")


async def set_thresholds(db: AsyncSession) -> None:
    rows = (await db.execute(select(ProductMaster))).scalars().all()
    n = 0
    for row in rows:
        thr = PRODUCT_THRESHOLDS.get(row.drug_code)
        if not thr:
            continue
        row.low_stock_threshold, row.high_stock_threshold = thr
        n += 1
    await db.commit()
    print(f"  thresholds set on {n} products")


async def find_admin(db: AsyncSession) -> NodeRegistry:
    admin = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_type == NodeTypeEnum.ADMIN).limit(1)
    )).scalar_one_or_none()
    if not admin:
        raise SystemExit("ERROR: No ADMIN user found. Run seed_admin.py first.")
    return admin


async def find_inspector(db: AsyncSession) -> NodeRegistry:
    insp = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.node_type == NodeTypeEnum.INSPECTOR).limit(1)
    )).scalar_one_or_none()
    if not insp:
        raise SystemExit("ERROR: No INSPECTOR found. Run seed_inspector.py first.")
    return insp


def _build_firm(
    *,
    seq: int,
    node_type: NodeTypeEnum,
    trade_name: str,
    district: str,
    district_id: str,
    status: NodeStatusEnum,
    license_validity: date,
    license_no: str,
    cin: str | None,
    contact_email: str,
    approved_at: datetime | None,
) -> NodeRegistry:
    node_id = str(ulid.new())
    ufid = _ufid(node_type, approved_at, seq) if approved_at else None
    # Healthcare establishments (hospital / de-addiction centre) register
    # GST-exempt and without a CIN — mirrors the registration schema rules.
    is_healthcare = node_type in (
        NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER,
    )
    return NodeRegistry(
        node_id=node_id,
        ufid=ufid,
        node_type=node_type,
        status=status,
        cognito_sub=None,
        license_no=license_no,
        license_authority="State Drugs Controller, Punjab",
        license_validity=license_validity,
        cin=cin,
        gstin=None if is_healthcare
              else f"03ABCDE{SEED_RNG.randint(1000, 9999)}{SEED_RNG.choice('ABCDEFGHJK')}1Z{SEED_RNG.randint(1, 9)}",
        gstin_verification_status=GstinVerificationStatusEnum.UNAVAILABLE if is_healthcare
                                  else GstinVerificationStatusEnum.VERIFIED,
        drug_license_verification_status=DocVerificationStatusEnum.VERIFIED,
        gst_cert_verification_status=DocVerificationStatusEnum.SKIPPED if is_healthcare
                                     else DocVerificationStatusEnum.VERIFIED,
        trade_name=trade_name,
        legal_name=f"{trade_name} Pvt Ltd",
        address=f"{SEED_RNG.randint(1, 250)} Industrial Area Phase {SEED_RNG.randint(1, 8)}, {district}",
        district=district,
        district_id=district_id,
        state="Punjab",
        pincode=PUNJAB_PINCODES[district],
        police_station=PUNJAB_POLICE[district],
        contact_name=f"Owner {seq:02d}",
        contact_phone=f"98{SEED_RNG.randint(10_000_000, 99_999_999)}",
        contact_email=contact_email,
        drug_license_doc=_stub_s3("drug-license", node_id),
        gst_cert_doc=None if is_healthcare else _stub_s3("gst-cert", node_id),
        cin_doc_s3_key=_stub_s3("cin-cert", node_id) if cin else None,
        approved_at=approved_at,
        rejection_reason=None,
    )


async def _district_id_map(db: AsyncSession) -> dict[str, str]:
    """name → district_id for the Punjab districts the demo banners use."""
    rows = (await db.execute(
        select(GeographyDistrict).where(GeographyDistrict.state == "Punjab")
    )).scalars().all()
    return {r.name: r.district_id for r in rows}


async def create_firms(
    db: AsyncSession, admin: NodeRegistry
) -> tuple[list[NodeRegistry], list[NodeRegistry]]:
    """Populate manufacturers and C&F agents across the 3 districts."""
    mfrs: list[NodeRegistry] = []
    cfas: list[NodeRegistry] = []

    SEED_RNG.shuffle(MFR_NAME_POOL)
    SEED_RNG.shuffle(CFA_NAME_POOL)

    today = date.today()
    mfr_seq = 0
    cfa_seq = 0
    name_idx_mfr = 0
    name_idx_cfa = 0
    district_ids = await _district_id_map(db)

    for district in DEMO_BANNER_DISTRICTS:
        for _ in range(MFR_PER_DISTRICT):
            mfr_seq += 1
            trade = MFR_NAME_POOL[name_idx_mfr % len(MFR_NAME_POOL)] + f" {district[:3].upper()}-{mfr_seq:02d}"
            name_idx_mfr += 1
            validity = today + timedelta(days=SEED_RNG.randint(180, 900))
            approved = _backdated_dt(SEED_RNG.randint(120, 350))
            firm = _build_firm(
                seq=mfr_seq,
                node_type=NodeTypeEnum.MANUFACTURER,
                trade_name=trade,
                district=district,
                district_id=district_ids[district],
                status=NodeStatusEnum.APPROVED,
                license_validity=validity,
                license_no=f"PB-MFG-{SEED_RNG.randint(10000, 99999)}",
                cin=f"U24299PB{SEED_RNG.randint(1990, 2024)}PTC{SEED_RNG.randint(100000, 999999)}",
                contact_email=f"mfr-{district.lower()}-{mfr_seq:02d}{DEMO_EMAIL_SUFFIX}",
                approved_at=approved,
            )
            firm.approved_by = admin.node_id
            db.add(firm)
            mfrs.append(firm)
            # premise photos
            for i in range(SEED_RNG.randint(2, 4)):
                db.add(FirmPremisePhoto(
                    photo_id=str(ulid.new()),
                    node_id=firm.node_id,
                    s3_key=_stub_s3(f"premise-{i}", firm.node_id),
                    caption=f"Premise photo {i + 1}",
                ))

        for _ in range(CFA_PER_DISTRICT):
            cfa_seq += 1
            trade = CFA_NAME_POOL[name_idx_cfa % len(CFA_NAME_POOL)] + f" {district[:3].upper()}-{cfa_seq:02d}"
            name_idx_cfa += 1
            validity = today + timedelta(days=SEED_RNG.randint(180, 900))
            approved = _backdated_dt(SEED_RNG.randint(100, 350))
            firm = _build_firm(
                seq=cfa_seq,
                node_type=NodeTypeEnum.CF_AGENT,
                trade_name=trade,
                district=district,
                district_id=district_ids[district],
                status=NodeStatusEnum.APPROVED,
                license_validity=validity,
                license_no=f"PB-CFA-{SEED_RNG.randint(10000, 99999)}",
                cin=f"U51900PB{SEED_RNG.randint(1990, 2024)}PTC{SEED_RNG.randint(100000, 999999)}",
                contact_email=f"cfa-{district.lower()}-{cfa_seq:02d}{DEMO_EMAIL_SUFFIX}",
                approved_at=approved,
            )
            firm.approved_by = admin.node_id
            db.add(firm)
            cfas.append(firm)

    await db.commit()
    print(f"  firms: {len(mfrs)} manufacturers, {len(cfas)} C&F agents")
    return mfrs, cfas


async def create_wholesalers(
    db: AsyncSession, admin: NodeRegistry
) -> list[NodeRegistry]:
    """Populate APPROVED Wholesaler firms across the demo districts.

    Wholesalers don't yet participate in stock transactions (the C&F → Wholesaler
    dispatch flow is a follow-up), but they need to exist for the partnership UI,
    admin firm lists, and search endpoints to render meaningfully.
    """
    whls: list[NodeRegistry] = []
    today = date.today()
    seq = 0
    name_idx = 0
    district_ids = await _district_id_map(db)
    SEED_RNG.shuffle(WHL_NAME_POOL)

    for district in DEMO_BANNER_DISTRICTS:
        for _ in range(WHL_PER_DISTRICT):
            seq += 1
            trade = WHL_NAME_POOL[name_idx % len(WHL_NAME_POOL)] + f" {district[:3].upper()}-{seq:02d}"
            name_idx += 1
            firm = _build_firm(
                seq=seq,
                node_type=NodeTypeEnum.WHOLESALER,
                trade_name=trade,
                district=district,
                district_id=district_ids[district],
                status=NodeStatusEnum.APPROVED,
                license_validity=today + timedelta(days=SEED_RNG.randint(180, 900)),
                license_no=f"PB-WHL-{SEED_RNG.randint(10000, 99999)}",
                cin=f"U51900PB{SEED_RNG.randint(1990, 2024)}PTC{SEED_RNG.randint(100000, 999999)}",
                contact_email=f"whl-{district.lower()}-{seq:02d}{DEMO_EMAIL_SUFFIX}",
                approved_at=_backdated_dt(SEED_RNG.randint(80, 300)),
            )
            firm.approved_by = admin.node_id
            db.add(firm)
            whls.append(firm)

    await db.commit()
    print(f"  firms: {len(whls)} wholesalers")
    return whls


async def create_retailers(
    db: AsyncSession, admin: NodeRegistry
) -> list[NodeRegistry]:
    """APPROVED retailers across the demo districts (pharmacies / chemists)."""
    rets: list[NodeRegistry] = []
    today = date.today()
    seq = 0
    name_idx = 0
    district_ids = await _district_id_map(db)
    SEED_RNG.shuffle(RET_NAME_POOL)

    for district in DEMO_BANNER_DISTRICTS:
        for _ in range(RET_PER_DISTRICT):
            seq += 1
            trade = RET_NAME_POOL[name_idx % len(RET_NAME_POOL)] + f" {district[:3].upper()}-{seq:02d}"
            name_idx += 1
            firm = _build_firm(
                seq=seq,
                node_type=NodeTypeEnum.RETAILER,
                trade_name=trade,
                district=district,
                district_id=district_ids[district],
                status=NodeStatusEnum.APPROVED,
                license_validity=today + timedelta(days=SEED_RNG.randint(180, 900)),
                license_no=f"PB-RET-{SEED_RNG.randint(10000, 99999)}",
                cin=None,  # retailers are proprietorships — no CIN
                contact_email=f"ret-{district.lower()}-{seq:02d}{DEMO_EMAIL_SUFFIX}",
                approved_at=_backdated_dt(SEED_RNG.randint(60, 280)),
            )
            firm.approved_by = admin.node_id
            db.add(firm)
            rets.append(firm)

    await db.commit()
    print(f"  firms: {len(rets)} retailers")
    return rets


async def create_healthcare(
    db: AsyncSession, admin: NodeRegistry
) -> tuple[list[NodeRegistry], list[NodeRegistry]]:
    """APPROVED hospitals + de-addiction centres (retailer-outbound sinks).

    Both register GST-exempt and without a CIN — see _build_firm.
    """
    hosps: list[NodeRegistry] = []
    dacs: list[NodeRegistry] = []
    today = date.today()
    seq = 0
    h_idx = 0
    d_idx = 0
    district_ids = await _district_id_map(db)
    SEED_RNG.shuffle(HOSP_NAME_POOL)
    SEED_RNG.shuffle(DAC_NAME_POOL)

    for district in DEMO_BANNER_DISTRICTS:
        for _ in range(HOSP_PER_DISTRICT):
            seq += 1
            trade = HOSP_NAME_POOL[h_idx % len(HOSP_NAME_POOL)] + f" {district[:3].upper()}"
            h_idx += 1
            firm = _build_firm(
                seq=seq,
                node_type=NodeTypeEnum.HOSPITAL,
                trade_name=trade,
                district=district,
                district_id=district_ids[district],
                status=NodeStatusEnum.APPROVED,
                license_validity=today + timedelta(days=SEED_RNG.randint(180, 900)),
                license_no=f"PB-HOSP-{SEED_RNG.randint(10000, 99999)}",
                cin=None,
                contact_email=f"hosp-{district.lower()}-{seq:02d}{DEMO_EMAIL_SUFFIX}",
                approved_at=_backdated_dt(SEED_RNG.randint(60, 280)),
            )
            firm.approved_by = admin.node_id
            db.add(firm)
            hosps.append(firm)

        for _ in range(DAC_PER_DISTRICT):
            seq += 1
            trade = DAC_NAME_POOL[d_idx % len(DAC_NAME_POOL)] + f" {district[:3].upper()}"
            d_idx += 1
            firm = _build_firm(
                seq=seq,
                node_type=NodeTypeEnum.DE_ADDICTION_CENTER,
                trade_name=trade,
                district=district,
                district_id=district_ids[district],
                status=NodeStatusEnum.APPROVED,
                license_validity=today + timedelta(days=SEED_RNG.randint(180, 900)),
                license_no=f"PB-DAC-{SEED_RNG.randint(10000, 99999)}",
                cin=None,
                contact_email=f"dac-{district.lower()}-{seq:02d}{DEMO_EMAIL_SUFFIX}",
                approved_at=_backdated_dt(SEED_RNG.randint(60, 280)),
            )
            firm.approved_by = admin.node_id
            db.add(firm)
            dacs.append(firm)

    await db.commit()
    print(f"  firms: {len(hosps)} hospitals, {len(dacs)} de-addiction centres")
    return hosps, dacs


async def grant_drug_authorizations(
    db: AsyncSession,
    resellers: list[NodeRegistry],
) -> int:
    """Give wholesalers + retailers an ACTIVE authorization for every product,
    so the drug-authorization UI shows data and downstream trade is consistent.
    (Hospitals / de-addiction centres carry no authorizations — they're sinks.)
    """
    products = (await db.execute(select(ProductMaster))).scalars().all()
    today = date.today()
    n = 0
    for firm in resellers:
        for p in products:
            db.add(FirmDrugAuthorization(
                authorization_id=str(ulid.new()),
                node_id=firm.node_id,
                drug_code=p.drug_code,
                doc_s3_key=_stub_s3("drug-auth", f"{firm.node_id}-{p.drug_code}"),
                doc_expires_at=today + timedelta(days=SEED_RNG.randint(200, 500)),
                status=MfrFormulationStatusEnum.ACTIVE,
                reviewed_at=datetime.now(UTC) - timedelta(days=SEED_RNG.randint(10, 90)),
                review_notes="Seed: auto-approved",
            ))
            n += 1
    await db.commit()
    print(f"  authorizations: {n} (wholesalers + retailers × {len(products)} drugs)")
    return n


async def seed_partnerships(
    db: AsyncSession,
    cfas: list[NodeRegistry],
    whls: list[NodeRegistry],
) -> None:
    """Create a handful of C&F ↔ Wholesaler links so the partners UI lights up.

    Mix of states:
      - One APPROVED link per district pair (most common case)
      - A few PENDING outgoing requests (so the C&F sees a 'Sent' tab populated)
      - One REJECTED row (for the wholesaler-side UX)
    """
    from collections import defaultdict
    by_district: dict[str, list[NodeRegistry]] = defaultdict(list)
    for n in cfas + whls:
        by_district[n.district].append(n)

    approved_n = 0
    pending_n = 0
    rejected_n = 0
    now = datetime.now(UTC)

    for district, nodes in by_district.items():
        district_cfs = [n for n in nodes if n.node_type == NodeTypeEnum.CF_AGENT]
        district_whls = [n for n in nodes if n.node_type == NodeTypeEnum.WHOLESALER]
        if not district_cfs or not district_whls:
            continue

        # APPROVED: first two C&Fs each link with the first wholesaler.
        for cf in district_cfs[:2]:
            db.add(CfWholesalerLink(
                link_id=str(ulid.new()),
                cf_node_id=cf.node_id,
                wholesaler_node_id=district_whls[0].node_id,
                status=CfWholesalerLinkStatusEnum.APPROVED,
                requested_by_node_id=cf.node_id,
                requested_at=now - timedelta(days=SEED_RNG.randint(15, 60)),
                responded_at=now - timedelta(days=SEED_RNG.randint(1, 14)),
            ))
            approved_n += 1

        # PENDING outgoing from the third C&F to the second wholesaler.
        if len(district_cfs) > 2 and len(district_whls) > 1:
            db.add(CfWholesalerLink(
                link_id=str(ulid.new()),
                cf_node_id=district_cfs[2].node_id,
                wholesaler_node_id=district_whls[1].node_id,
                status=CfWholesalerLinkStatusEnum.PENDING,
                requested_by_node_id=district_cfs[2].node_id,
                requested_at=now - timedelta(days=SEED_RNG.randint(1, 7)),
            ))
            pending_n += 1

        # REJECTED: fourth C&F got declined by the second wholesaler.
        if len(district_cfs) > 3 and len(district_whls) > 1:
            db.add(CfWholesalerLink(
                link_id=str(ulid.new()),
                cf_node_id=district_cfs[3].node_id,
                wholesaler_node_id=district_whls[1].node_id,
                status=CfWholesalerLinkStatusEnum.REJECTED,
                requested_by_node_id=district_cfs[3].node_id,
                requested_at=now - timedelta(days=SEED_RNG.randint(30, 60)),
                responded_at=now - timedelta(days=SEED_RNG.randint(15, 29)),
                response_note="Capacity full this quarter — please retry next month.",
            ))
            rejected_n += 1

    await db.commit()
    print(
        f"  partnerships: {approved_n} approved · {pending_n} pending · {rejected_n} rejected"
    )


async def sprinkle_edge_case_firms(db: AsyncSession, admin: NodeRegistry) -> None:
    """A few firms in PENDING / REJECTED-docs / soon-expiring license states.

    These light up the Action Center + Compliance Watch on the admin dashboard.
    """
    today = date.today()
    added = 0
    district_ids = await _district_id_map(db)

    # 3 pending approvals (no UFID, status=PENDING, recently registered)
    for i in range(3):
        district = SEED_RNG.choice(DEMO_BANNER_DISTRICTS)
        firm = _build_firm(
            seq=900 + i,
            node_type=SEED_RNG.choice([NodeTypeEnum.MANUFACTURER, NodeTypeEnum.CF_AGENT]),
            trade_name=f"Pending Applicant {i+1} {district[:3]}",
            district=district,
            district_id=district_ids[district],
            status=NodeStatusEnum.PENDING,
            license_validity=today + timedelta(days=365),
            license_no=f"PB-PEND-{SEED_RNG.randint(10000, 99999)}",
            cin=None,
            contact_email=f"pending-{i+1}{DEMO_EMAIL_SUFFIX}",
            approved_at=None,
        )
        firm.gstin_verification_status = GstinVerificationStatusEnum.PENDING
        firm.drug_license_verification_status = DocVerificationStatusEnum.PENDING
        firm.gst_cert_verification_status = DocVerificationStatusEnum.PENDING
        db.add(firm)
        added += 1

    # 2 firms with rejected documents (gstin = MISMATCH)
    for i in range(2):
        district = SEED_RNG.choice(DEMO_BANNER_DISTRICTS)
        firm = _build_firm(
            seq=950 + i,
            node_type=NodeTypeEnum.CF_AGENT,
            trade_name=f"Bad-Docs C&F {i+1} {district[:3]}",
            district=district,
            district_id=district_ids[district],
            status=NodeStatusEnum.APPROVED,
            license_validity=today + timedelta(days=600),
            license_no=f"PB-BADDOC-{SEED_RNG.randint(10000, 99999)}",
            cin=f"U51900PB2018PTC{SEED_RNG.randint(100000, 999999)}",
            contact_email=f"baddoc-{i+1}{DEMO_EMAIL_SUFFIX}",
            approved_at=_backdated_dt(60),
        )
        firm.approved_by = admin.node_id
        firm.gstin_verification_status = GstinVerificationStatusEnum.MISMATCH
        firm.drug_license_verification_status = DocVerificationStatusEnum.MISMATCH
        db.add(firm)
        added += 1

    await db.commit()
    print(f"  edge-case firms: {added}")


async def adjust_a_few_license_expiries(db: AsyncSession) -> None:
    """Force a handful of demo firms' license_validity into the next 30 days."""
    rows = (await db.execute(
        select(NodeRegistry).where(
            NodeRegistry.contact_email.like(f"%{DEMO_EMAIL_SUFFIX}"),
            NodeRegistry.status == NodeStatusEnum.APPROVED,
        ).limit(6)
    )).scalars().all()
    today = date.today()
    for i, row in enumerate(rows[:5]):
        row.license_validity = today + timedelta(days=SEED_RNG.randint(3, 28))
    await db.commit()
    print(f"  forced {min(len(rows), 5)} licenses to expire within 30 days")


# ─── Batches ─────────────────────────────────────────────────────────────────


async def create_batches(
    db: AsyncSession, mfrs: list[NodeRegistry]
) -> dict[str, list[BatchRegistry]]:
    """For each manufacturer, create batches across a random subset of drugs.

    Phase 3.1: each batch references a manufacturer_sku whose parent
    molecule approval is ACTIVE. We pre-create one ACTIVE approval per
    (mfr, drug), then 1–3 SKU variants under it, then batches off those.
    """
    from decimal import Decimal as _Decimal

    products = (await db.execute(select(ProductMaster))).scalars().all()
    products_list = list(products)
    by_mfr: dict[str, list[BatchRegistry]] = defaultdict(list)
    today = date.today()
    total = 0
    xln_seq = 1  # global running counter for synthetic XLN IDs

    _DOSAGES = list(DosageFormEnum)
    _STRENGTHS = [
        (_Decimal("0.25"), StrengthUnitEnum.MG),
        (_Decimal("0.5"),  StrengthUnitEnum.MG),
        (_Decimal("5"),    StrengthUnitEnum.MG),
        (_Decimal("10"),   StrengthUnitEnum.MG),
        (_Decimal("25"),   StrengthUnitEnum.MG),
        (_Decimal("50"),   StrengthUnitEnum.MG),
        (_Decimal("100"),  StrengthUnitEnum.MG),
        (_Decimal("250"),  StrengthUnitEnum.MG),
    ]

    for mfr in mfrs:
        # Each mfr handles 5-10 distinct drugs
        my_drugs = SEED_RNG.sample(products_list, k=SEED_RNG.randint(5, 10))

        # One ACTIVE molecule approval per (mfr, drug) + 1–3 SKUs under each.
        drug_to_skus: dict[str, list[ManufacturerSku]] = {}
        for drug in my_drugs:
            xln_id = f"PB-XLN-{xln_seq:06d}"
            xln_seq += 1
            approval = ManufacturerMoleculeApproval(
                approval_id=str(ulid.new()),
                mfr_node_id=mfr.node_id,
                drug_code=drug.drug_code,
                xln_id=xln_id,
                doc_s3_key=f"demo/approvals/{mfr.node_id}-{drug.drug_code}.pdf",
                doc_expires_at=today + timedelta(days=SEED_RNG.randint(330, 540)),
                status=MfrFormulationStatusEnum.ACTIVE,
                reviewed_at=datetime.now(UTC) - timedelta(days=SEED_RNG.randint(10, 90)),
                review_notes="Seed: auto-approved",
            )
            db.add(approval)
            await db.flush()  # need approval_id committed for SKU FK

            # Pick 1–3 distinct (dosage, strength_value, strength_unit) variants
            sku_specs: set[tuple] = set()
            while len(sku_specs) < SEED_RNG.randint(1, 3):
                strength_value, strength_unit = SEED_RNG.choice(_STRENGTHS)
                sku_specs.add((SEED_RNG.choice(_DOSAGES), strength_value, strength_unit))
            skus: list[ManufacturerSku] = []
            for dosage, sv, su in sku_specs:
                sku = ManufacturerSku(
                    sku_id=str(ulid.new()),
                    approval_id=approval.approval_id,
                    dosage_form=dosage,
                    strength_value=sv,
                    strength_unit=su,
                )
                db.add(sku)
                skus.append(sku)
            drug_to_skus[drug.drug_code] = skus
        await db.flush()

        for drug in my_drugs:
            skus = drug_to_skus[drug.drug_code]
            # 3-6 batches per drug for this mfr, spread over the last 14 months
            for _ in range(SEED_RNG.randint(3, 6)):
                mfg_days_ago = SEED_RNG.randint(30, 420)
                mfg = today - timedelta(days=mfg_days_ago)
                # Most batches valid for ~24 months; sprinkle near-expiry/expired
                roll = SEED_RNG.random()
                if roll < 0.04:
                    expiry = today - timedelta(days=SEED_RNG.randint(1, 60))  # already expired
                elif roll < 0.10:
                    expiry = today + timedelta(days=SEED_RNG.randint(1, 30))  # expiring soon
                else:
                    expiry = mfg + timedelta(days=SEED_RNG.randint(540, 900))
                pack_size = 10
                num_packs = SEED_RNG.randint(200, 2500)
                qty_produced = pack_size * num_packs

                sku = SEED_RNG.choice(skus)
                batch = BatchRegistry(
                    batch_id=str(ulid.new()),
                    manufacturer_id=mfr.node_id,
                    mfr_sku_id=sku.sku_id,
                    drug_code=drug.drug_code,
                    batch_no=f"B{mfr.node_id[-4:]}-{drug.drug_code[-3:]}-{SEED_RNG.randint(1000, 9999)}",
                    brand_name=None,
                    mfg_date=mfg,
                    expiry_date=expiry,
                    pack_size=pack_size,
                    qty_produced=qty_produced,
                    qty_released=0,
                    qty_destroyed=0,
                )
                db.add(batch)
                # Initial ledger row
                db.add(StockLedger(
                    ledger_id=str(ulid.new()),
                    node_id=mfr.node_id,
                    batch_id=batch.batch_id,
                    drug_code=drug.drug_code,
                    qty_in_hand=qty_produced,
                    last_txn_id=None,
                    last_updated=datetime.now(UTC) - timedelta(days=mfg_days_ago),
                ))
                by_mfr[mfr.node_id].append(batch)
                total += 1

    await db.commit()
    print(f"  batches: {total}")
    return by_mfr


# ─── Transactions ────────────────────────────────────────────────────────────


def _pick_cross_district_pair(
    mfrs: list[NodeRegistry], cfas: list[NodeRegistry]
) -> tuple[NodeRegistry, NodeRegistry]:
    """Bias toward cross-district routes so the flow matrix is interesting."""
    mfr = SEED_RNG.choice(mfrs)
    # 70% cross-district, 30% same-district
    if SEED_RNG.random() < 0.7:
        candidates = [c for c in cfas if c.district != mfr.district]
    else:
        candidates = [c for c in cfas if c.district == mfr.district]
    if not candidates:
        candidates = cfas
    return mfr, SEED_RNG.choice(candidates)


async def generate_transactions(
    db: AsyncSession,
    mfrs: list[NodeRegistry],
    cfas: list[NodeRegistry],
    batches_by_mfr: dict[str, list[BatchRegistry]],
) -> int:
    """Generate ~TARGET_TXNS rows across SEED_DAYS days with realistic shape."""
    # Per-(node, batch) running stock for ledger updates
    ledger_qty: dict[tuple[str, str], int] = {}
    rows = (await db.execute(select(StockLedger))).scalars().all()
    for r in rows:
        ledger_qty[(r.node_id, r.batch_id)] = r.qty_in_hand

    txn_count = 0
    invoice_seq = 1

    # Disable the immutability trigger so we can write backdated rows with
    # ON CONFLICT-safe re-runs (and so the wipe path can clean up later).
    await db.execute(text("ALTER TABLE transaction_log DISABLE TRIGGER trg_transaction_log_immutable"))

    try:
        for day_offset in range(SEED_DAYS, 0, -1):
            day_count = _txns_for_day(day_offset)
            for _ in range(day_count):
                mfr, cfa = _pick_cross_district_pair(mfrs, cfas)
                batches = batches_by_mfr.get(mfr.node_id, [])
                if not batches:
                    continue
                # Pick a batch the mfr still has stock of
                batch = SEED_RNG.choice(batches)
                in_hand = ledger_qty.get((mfr.node_id, batch.batch_id), 0)
                if in_hand < batch.pack_size:
                    continue
                # Dispatch 1-12 packs (clamped to availability)
                max_packs = min(12, in_hand // batch.pack_size)
                qty = SEED_RNG.randint(1, max_packs) * batch.pack_size

                outcome = _weighted_pick(TXN_OUTCOME_WEIGHTS)
                # In-flight txns only happen in the last 14 days
                if outcome == "INITIATED" and day_offset > 14:
                    outcome = "CONFIRMED"

                logged_at = _backdated_dt(day_offset)
                invoice_date = logged_at.date()
                invoice_no = f"INV-{logged_at.strftime('%Y%m%d')}-{invoice_seq:06d}"
                invoice_seq += 1

                status = TxnStatusEnum[outcome]
                txn_id = str(ulid.new())

                db.add(TransactionLog(
                    txn_id=txn_id,
                    from_node_id=mfr.node_id,
                    to_node_id=cfa.node_id,
                    batch_id=batch.batch_id,
                    drug_code=batch.drug_code,
                    qty=qty,
                    invoice_no=invoice_no,
                    invoice_date=invoice_date,
                    challan_ref=None,
                    vehicle_no=f"PB10AB{invoice_seq % 10000:04d}",
                    logistics_partner="Punjab State Transport Co.",
                    logistics_phone="9810001000",
                    invoice_doc_s3_key=_stub_s3("invoice", txn_id),
                    eway_bill_s3_key=_stub_s3("eway", txn_id),
                    txn_type=TxnTypeEnum.SALE,
                    status=status,
                    original_txn_id=None,
                    reason_note=None,
                    logged_by=mfr.node_id,
                    logged_at=logged_at,
                    ip_address="10.0.0.1",
                ))

                # Ledger + ack effects
                if status == TxnStatusEnum.INITIATED:
                    # sender debited, receiver not yet credited
                    ledger_qty[(mfr.node_id, batch.batch_id)] = in_hand - qty
                elif status == TxnStatusEnum.CONFIRMED:
                    ledger_qty[(mfr.node_id, batch.batch_id)] = in_hand - qty
                    ledger_qty[(cfa.node_id, batch.batch_id)] = (
                        ledger_qty.get((cfa.node_id, batch.batch_id), 0) + qty
                    )
                    db.add(TransactionAcknowledgement(
                        ack_id=str(ulid.new()),
                        txn_id=txn_id,
                        new_status=TxnStatusEnum.CONFIRMED,
                        acted_by_node_id=cfa.node_id,
                        acted_at=logged_at + timedelta(hours=SEED_RNG.randint(2, 36)),
                        reason_code=None,
                        reason_note=None,
                        ip_address="10.0.0.2",
                    ))
                elif status == TxnStatusEnum.REJECTED:
                    # sender debited then reverted — net zero
                    db.add(TransactionAcknowledgement(
                        ack_id=str(ulid.new()),
                        txn_id=txn_id,
                        new_status=TxnStatusEnum.REJECTED,
                        acted_by_node_id=cfa.node_id,
                        acted_at=logged_at + timedelta(hours=SEED_RNG.randint(4, 48)),
                        reason_code=SEED_RNG.choice(REJECTION_REASONS),
                        reason_note="Auto-generated demo rejection",
                        ip_address="10.0.0.2",
                    ))
                elif status == TxnStatusEnum.CANCELLED:
                    db.add(TransactionAcknowledgement(
                        ack_id=str(ulid.new()),
                        txn_id=txn_id,
                        new_status=TxnStatusEnum.CANCELLED,
                        acted_by_node_id=mfr.node_id,
                        acted_at=logged_at + timedelta(minutes=SEED_RNG.randint(15, 240)),
                        reason_code=SEED_RNG.choice(CANCEL_REASONS),
                        reason_note="Auto-generated demo cancellation",
                        ip_address="10.0.0.1",
                    ))

                txn_count += 1
                if txn_count >= TARGET_TXNS:
                    break

                if txn_count % 2000 == 0:
                    await db.flush()

            # Periodic commit so memory doesn't balloon
            if day_offset % 30 == 0:
                await db.commit()
                print(f"    progress: ~{txn_count:,} txns generated (day -{day_offset})")
            if txn_count >= TARGET_TXNS:
                break

        # Write back the running stock ledger snapshot — UPDATE existing rows
        # and INSERT new (mfr→cfa) ones.
        now = datetime.now(UTC)
        existing = {(r.node_id, r.batch_id): r for r in (await db.execute(select(StockLedger))).scalars().all()}
        for (node_id, batch_id), qty_in_hand in ledger_qty.items():
            row = existing.get((node_id, batch_id))
            if row is None:
                drug_code_row = (await db.execute(
                    select(BatchRegistry.drug_code).where(BatchRegistry.batch_id == batch_id)
                )).scalar_one()
                db.add(StockLedger(
                    ledger_id=str(ulid.new()),
                    node_id=node_id,
                    batch_id=batch_id,
                    drug_code=drug_code_row,
                    qty_in_hand=max(0, qty_in_hand),
                    last_txn_id=None,
                    last_updated=now,
                ))
            else:
                row.qty_in_hand = max(0, qty_in_hand)
                row.last_updated = now
        await db.commit()
    finally:
        await db.execute(text("ALTER TABLE transaction_log ENABLE TRIGGER trg_transaction_log_immutable"))
        await db.commit()

    print(f"  transactions: {txn_count:,}")
    return txn_count


# ─── Downstream flow (retailer outbound) ──────────────────────────────────────

_CUSTOMER_NAMES = [
    "Walk-in Customer", "Ramesh Kumar", "Simran Kaur", "Harpreet Singh",
    "Anjali Sharma", "Mohit Verma", "Gurpreet Kaur", "Vijay Gupta",
    "Neha Bansal", "Sandeep Singh",
]


async def generate_downstream(
    db: AsyncSession,
    cfas: list[NodeRegistry],
    whls: list[NodeRegistry],
    rets: list[NodeRegistry],
    hosps: list[NodeRegistry],
    dacs: list[NodeRegistry],
) -> None:
    """Push stock past the C&F level: C&F→WHL, C&F/WHL→retailer,
    retailer→hospital/de-addiction, and retailer→customer terminal sales.

    Runs after generate_transactions has settled stock at the C&F level. Uses an
    in-memory ledger mirror so we never oversell, then writes the snapshot back.
    """
    ledger: dict[tuple[str, str], int] = {
        (r.node_id, r.batch_id): r.qty_in_hand
        for r in (await db.execute(select(StockLedger))).scalars().all()
    }
    batch_meta = {
        b.batch_id: b for b in (await db.execute(select(BatchRegistry))).scalars().all()
    }
    counter = {"inv": 1, "cs": 1}
    stats = {"txns": 0, "sales": 0}

    def holdings(node_id: str) -> list[tuple[str, int]]:
        return [(bid, q) for (nid, bid), q in ledger.items() if nid == node_id and q > 0]

    def dispatch(sender, receiver, batch_id, packs, *, days_ago, status):
        b = batch_meta[batch_id]
        qty = packs * b.pack_size
        held = ledger.get((sender.node_id, batch_id), 0)
        if qty <= 0 or qty > held:
            return
        logged_at = _backdated_dt(days_ago)
        txn_id = str(ulid.new())
        invoice_no = f"INVD-{logged_at:%Y%m%d}-{counter['inv']:06d}"
        counter["inv"] += 1
        db.add(TransactionLog(
            txn_id=txn_id,
            from_node_id=sender.node_id,
            to_node_id=receiver.node_id,
            batch_id=batch_id,
            drug_code=b.drug_code,
            qty=qty,
            invoice_no=invoice_no,
            invoice_date=logged_at.date(),
            challan_ref=None,
            vehicle_no=f"PB11CD{counter['inv'] % 10000:04d}",
            logistics_partner="Majha Logistics",
            logistics_phone="9810002000",
            invoice_doc_s3_key=_stub_s3("invoice", txn_id),
            eway_bill_s3_key=_stub_s3("eway", txn_id),
            txn_type=TxnTypeEnum.SALE,
            status=status,
            original_txn_id=None,
            reason_note=None,
            logged_by=sender.node_id,
            logged_at=logged_at,
            ip_address="10.0.0.1",
        ))
        ledger[(sender.node_id, batch_id)] = held - qty
        if status == TxnStatusEnum.CONFIRMED:
            ledger[(receiver.node_id, batch_id)] = ledger.get((receiver.node_id, batch_id), 0) + qty
            db.add(TransactionAcknowledgement(
                ack_id=str(ulid.new()),
                txn_id=txn_id,
                new_status=TxnStatusEnum.CONFIRMED,
                acted_by_node_id=receiver.node_id,
                acted_at=logged_at + timedelta(hours=SEED_RNG.randint(2, 36)),
                reason_code=None,
                reason_note=None,
                ip_address="10.0.0.2",
            ))
        stats["txns"] += 1

    def customer_sale(retailer, batch_id, packs, *, days_ago):
        b = batch_meta[batch_id]
        qty = packs * b.pack_size
        held = ledger.get((retailer.node_id, batch_id), 0)
        if qty <= 0 or qty > held:
            return
        sold_at = _backdated_dt(days_ago)
        db.add(CustomerSale(
            sale_id=str(ulid.new()),
            retailer_node_id=retailer.node_id,
            batch_id=batch_id,
            drug_code=b.drug_code,
            qty=qty,
            customer_name=SEED_RNG.choice(_CUSTOMER_NAMES),
            invoice_no=f"CS-{sold_at:%Y%m%d}-{counter['cs']:06d}",
            invoice_date=sold_at.date(),
            logged_by=retailer.node_id,
            sold_at=sold_at,
            ip_address="10.0.0.1",
        ))
        counter["cs"] += 1
        ledger[(retailer.node_id, batch_id)] = held - qty
        stats["sales"] += 1

    def _sample(items, k):
        return SEED_RNG.sample(items, min(k, len(items)))

    await db.execute(text("ALTER TABLE transaction_log DISABLE TRIGGER trg_transaction_log_immutable"))
    try:
        # 1. C&F → Wholesaler (give wholesalers real stock to pass on)
        for whl in whls:
            suppliers = [c for c in cfas if holdings(c.node_id)]
            for cfa in _sample(suppliers, 3):
                for bid, q in _sample(holdings(cfa.node_id), 3):
                    avail = q // batch_meta[bid].pack_size
                    if avail >= 1:
                        dispatch(cfa, whl, bid, SEED_RNG.randint(1, min(20, avail)),
                                 days_ago=SEED_RNG.randint(40, 200), status=TxnStatusEnum.CONFIRMED)

        # 2. C&F / Wholesaler → Retailer
        for ret in rets:
            suppliers = [n for n in (cfas + whls) if holdings(n.node_id)]
            for sup in _sample(suppliers, 2):
                for bid, q in _sample(holdings(sup.node_id), 4):
                    avail = q // batch_meta[bid].pack_size
                    if avail >= 1:
                        dispatch(sup, ret, bid, SEED_RNG.randint(1, min(12, avail)),
                                 days_ago=SEED_RNG.randint(10, 120), status=TxnStatusEnum.CONFIRMED)

        # 3. Retailer → Hospital / De-addiction + customer sales
        sinks = hosps + dacs
        for ret in rets:
            hs = holdings(ret.node_id)
            if not hs or not sinks:
                continue
            # Outbound dispatches to registered sinks (mostly confirmed, one pending)
            for i in range(SEED_RNG.randint(1, 3)):
                hs = holdings(ret.node_id)
                if not hs:
                    break
                bid, q = SEED_RNG.choice(hs)
                avail = q // batch_meta[bid].pack_size
                if avail < 1:
                    continue
                status = TxnStatusEnum.INITIATED if i == 0 and SEED_RNG.random() < 0.3 \
                    else TxnStatusEnum.CONFIRMED
                dispatch(ret, SEED_RNG.choice(sinks), bid, SEED_RNG.randint(1, min(5, avail)),
                         days_ago=SEED_RNG.randint(1, 60), status=status)
            # Terminal customer sales
            for _ in range(SEED_RNG.randint(2, 5)):
                hs = holdings(ret.node_id)
                if not hs:
                    break
                bid, q = SEED_RNG.choice(hs)
                avail = q // batch_meta[bid].pack_size
                if avail >= 1:
                    customer_sale(ret, bid, SEED_RNG.randint(1, min(3, avail)),
                                  days_ago=SEED_RNG.randint(1, 90))

        # Persist the mutated ledger (update existing rows, insert new holdings)
        now = datetime.now(UTC)
        existing = {
            (r.node_id, r.batch_id): r
            for r in (await db.execute(select(StockLedger))).scalars().all()
        }
        for (node_id, batch_id), qty in ledger.items():
            row = existing.get((node_id, batch_id))
            if row is None:
                db.add(StockLedger(
                    ledger_id=str(ulid.new()),
                    node_id=node_id,
                    batch_id=batch_id,
                    drug_code=batch_meta[batch_id].drug_code,
                    qty_in_hand=max(0, qty),
                    last_txn_id=None,
                    last_updated=now,
                ))
            else:
                row.qty_in_hand = max(0, qty)
                row.last_updated = now
        await db.commit()
    finally:
        await db.execute(text("ALTER TABLE transaction_log ENABLE TRIGGER trg_transaction_log_immutable"))
        await db.commit()

    print(f"  downstream: {stats['txns']:,} txns, {stats['sales']:,} customer sales")


# ─── Destructions ────────────────────────────────────────────────────────────


async def create_destructions(
    db: AsyncSession,
    mfrs: list[NodeRegistry],
    inspector: NodeRegistry,
    batches_by_mfr: dict[str, list[BatchRegistry]],
) -> None:
    """One destruction in each of the 7 statuses (plus a few extras)."""
    statuses = list(DestructionStatusEnum)
    chosen: list[tuple[NodeRegistry, BatchRegistry, DestructionStatusEnum]] = []

    # 2 of each status — feeds the destruction-by-status table on the summary page
    for st in statuses:
        for _ in range(2):
            for _attempt in range(8):
                mfr = SEED_RNG.choice(mfrs)
                batches = batches_by_mfr.get(mfr.node_id, [])
                if batches:
                    chosen.append((mfr, SEED_RNG.choice(batches), st))
                    break

    for mfr, batch, st in chosen:
        requested = _backdated_dt(SEED_RNG.randint(10, 180))
        d = StockDestruction(
            destruction_id=str(ulid.new()),
            node_id=mfr.node_id,
            batch_id=batch.batch_id,
            qty_to_destroy=batch.pack_size * SEED_RNG.randint(1, 20),
            reason=SEED_RNG.choice([
                "Damaged in storage", "Past expiry", "Quality test failure",
                "Recall received", "Cold chain breach",
            ]),
            status=st,
            requested_at=requested,
            ip_address="10.0.0.1",
        )
        # Fill phase 1 / phase 2 fields based on status
        if st in (DestructionStatusEnum.APPROVED, DestructionStatusEnum.REJECTED,
                  DestructionStatusEnum.DOC_PENDING, DestructionStatusEnum.COMPLETED,
                  DestructionStatusEnum.DOC_REJECTED):
            d.phase1_reviewed_by = inspector.node_id
            d.phase1_reviewed_at = requested + timedelta(days=1)
            d.phase1_review_notes = "Approved on premise inspection." if st != DestructionStatusEnum.REJECTED \
                else "Cert not on letterhead. Re-submit."
        if st in (DestructionStatusEnum.DOC_PENDING, DestructionStatusEnum.COMPLETED,
                  DestructionStatusEnum.DOC_REJECTED):
            d.doc_s3_key = _stub_s3("destruction-cert", d.destruction_id)
            d.doc_submitted_at = (d.phase1_reviewed_at or requested) + timedelta(days=2)
        if st in (DestructionStatusEnum.COMPLETED, DestructionStatusEnum.DOC_REJECTED):
            d.phase2_reviewed_by = inspector.node_id
            d.phase2_reviewed_at = (d.doc_submitted_at or requested) + timedelta(days=1)
            d.phase2_review_notes = "Cert verified." if st == DestructionStatusEnum.COMPLETED \
                else "Cert images blurry. Re-upload."
        db.add(d)

    await db.commit()
    print(f"  destructions: {len(chosen)} ({len(statuses)} statuses × 2)")


# ─── License renewals ─────────────────────────────────────────────────────────


async def create_renewals(
    db: AsyncSession, mfrs: list[NodeRegistry], cfas: list[NodeRegistry], admin: NodeRegistry
) -> None:
    pool = mfrs + cfas
    SEED_RNG.shuffle(pool)
    today = date.today()
    n_pending, n_approved, n_rejected = 4, 6, 1
    targets = pool[: n_pending + n_approved + n_rejected]
    for i, firm in enumerate(targets):
        if i < n_pending:
            st = LicenseRenewalStatusEnum.PENDING
        elif i < n_pending + n_approved:
            st = LicenseRenewalStatusEnum.APPROVED
        else:
            st = LicenseRenewalStatusEnum.REJECTED
        old_validity = firm.license_validity
        submitted = _backdated_dt(SEED_RNG.randint(5, 90))
        reviewed = submitted + timedelta(days=SEED_RNG.randint(1, 5)) if st != LicenseRenewalStatusEnum.PENDING else None
        new_validity = today + timedelta(days=730)
        db.add(LicenseRenewalRequest(
            renewal_id=str(ulid.new()),
            node_id=firm.node_id,
            new_license_no=firm.license_no,
            new_license_authority=firm.license_authority,
            new_license_validity=new_validity,
            new_doc_s3_key=_stub_s3("renewal-doc", firm.node_id),
            old_license_no=firm.license_no,
            old_license_authority=firm.license_authority,
            old_license_validity=old_validity,
            old_doc_s3_key=firm.drug_license_doc,
            status=st,
            submitted_at=submitted,
            submitted_ip="10.0.0.1",
            reviewed_by=admin.node_id if reviewed else None,
            reviewed_at=reviewed,
            review_notes={
                LicenseRenewalStatusEnum.APPROVED: "Approved on document verification.",
                LicenseRenewalStatusEnum.REJECTED: "Validity date on cert does not match application.",
            }.get(st),
        ))
        if st == LicenseRenewalStatusEnum.APPROVED:
            firm.license_validity = new_validity
    await db.commit()
    print(f"  renewals: {n_pending} pending, {n_approved} approved, {n_rejected} rejected")


# ─── Cleanup ─────────────────────────────────────────────────────────────────


async def cleanup_notifications(db: AsyncSession) -> None:
    """We bypassed the services, so no notifications fired. Still, clean any
    stale notifications belonging to demo firms to keep counts honest."""
    rows = (await db.execute(
        select(NodeRegistry.node_id).where(NodeRegistry.contact_email.like(f"%{DEMO_EMAIL_SUFFIX}"))
    )).scalars().all()
    if not rows:
        return
    await db.execute(delete(Notification).where(Notification.node_id.in_(rows)))
    await db.commit()


# ─── Credentials dump ────────────────────────────────────────────────────────


async def dump_credentials(db: AsyncSession) -> Path:
    rows = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.contact_email.like(f"%{DEMO_EMAIL_SUFFIX}"))
        .order_by(NodeRegistry.node_type, NodeRegistry.district, NodeRegistry.trade_name)
    )).scalars().all()

    # Write next to the script's parent (i.e. backend/DEMO-CREDENTIALS.md).
    # The original host-side path (`<repo>/docs/`) isn't visible inside the
    # backend container, which only mounts `./backend` → `/app`.
    out = Path(__file__).resolve().parent.parent / "DEMO-CREDENTIALS.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# Demo Credentials (synthetic data)",
        "",
        f"Generated by `backend/scripts/seed_demo.py` on {date.today().isoformat()}.",
        "",
        "All demo firms have `cognito_sub = NULL` and **cannot log in** — they exist",
        "for admin-side dashboard testing only. Delete this file before any public",
        "demo to avoid confusion.",
        "",
        f"Demo email suffix: `{DEMO_EMAIL_SUFFIX}`  ·  Total firms: {len(rows)}",
        "",
        "| Type | District | UFID | Trade name | Contact email | Status |",
        "|---|---|---|---|---|---|",
    ]
    for r in rows:
        lines.append(
            f"| {r.node_type.value} | {r.district} | {r.ufid or '—'} | {r.trade_name} | `{r.contact_email}` | {r.status.value} |"
        )
    out.write_text("\n".join(lines) + "\n")
    return out


# ─── Excess-stock demo ───────────────────────────────────────────────────────

# Controlled molecules the excess-stock rule applies to (see stock_alert_service):
# Tapentadol (MOL-004) + Tramadol (MOL-014), oral solid only. The random batch
# generator rarely produces these in tablet form *and* above the per-category
# cap, so we plant a handful of deliberate over-cap holdings here to make the
# admin "Excess Stock" page demonstrable. Caps: RET 500 / WHL 5k / C&F 50k.
_EXCESS_MOLECULES = ("MOL-004", "MOL-014")
_EXCESS_TARGETS = [
    (NodeTypeEnum.RETAILER, 4, (650, 1_200)),
    (NodeTypeEnum.WHOLESALER, 2, (6_500, 9_000)),
    (NodeTypeEnum.CF_AGENT, 3, (55_000, 80_000)),
]


async def plant_excess_stock(
    db: AsyncSession,
    mfrs: list[NodeRegistry],
    rets: list[NodeRegistry],
    whls: list[NodeRegistry],
    cfas: list[NodeRegistry],
) -> None:
    """Give a few firms over-cap TABLET holdings of the controlled molecules so
    the admin excess-stock view has rows to show."""
    if not mfrs:
        return
    from decimal import Decimal as _Decimal

    mfr = mfrs[0]
    today = date.today()
    by_type = {
        NodeTypeEnum.RETAILER: rets,
        NodeTypeEnum.WHOLESALER: whls,
        NodeTypeEnum.CF_AGENT: cfas,
    }

    # One ACTIVE approval + TABLET SKU + batch per molecule, held by the mfr.
    mol_batch: dict[str, BatchRegistry] = {}
    for drug_code in _EXCESS_MOLECULES:
        approval = ManufacturerMoleculeApproval(
            approval_id=str(ulid.new()),
            mfr_node_id=mfr.node_id,
            drug_code=drug_code,
            xln_id=f"PB-XLN-EXC-{drug_code[-3:]}",
            doc_s3_key=f"demo/excess/{mfr.node_id}-{drug_code}.pdf",
            doc_expires_at=today + timedelta(days=540),
            status=MfrFormulationStatusEnum.ACTIVE,
            reviewed_at=datetime.now(UTC) - timedelta(days=30),
            review_notes="Seed: excess-stock demo",
        )
        db.add(approval)
        await db.flush()
        sku = ManufacturerSku(
            sku_id=str(ulid.new()),
            approval_id=approval.approval_id,
            dosage_form=DosageFormEnum.TABLET,
            strength_value=_Decimal("100"),
            strength_unit=StrengthUnitEnum.MG,
        )
        db.add(sku)
        await db.flush()
        batch = BatchRegistry(
            batch_id=str(ulid.new()),
            manufacturer_id=mfr.node_id,
            mfr_sku_id=sku.sku_id,
            drug_code=drug_code,
            batch_no=f"EXC-{drug_code[-3:]}-{SEED_RNG.randint(1000, 9999)}",
            brand_name=None,
            mfg_date=today - timedelta(days=60),
            expiry_date=today + timedelta(days=600),
            pack_size=10,
            qty_produced=1_000_000,
            qty_released=1_000_000,
            qty_destroyed=0,
        )
        db.add(batch)
        mol_batch[drug_code] = batch
    await db.flush()

    planted = 0
    for node_type, count, (lo, hi) in _EXCESS_TARGETS:
        pool = by_type.get(node_type) or []
        if not pool:
            continue
        chosen = SEED_RNG.sample(pool, k=min(count, len(pool)))
        for firm in chosen:
            for drug_code in _EXCESS_MOLECULES:
                db.add(StockLedger(
                    ledger_id=str(ulid.new()),
                    node_id=firm.node_id,
                    batch_id=mol_batch[drug_code].batch_id,
                    drug_code=drug_code,
                    qty_in_hand=SEED_RNG.randint(lo, hi),
                    last_txn_id=None,
                    last_updated=datetime.now(UTC),
                ))
                planted += 1
    await db.commit()
    print(f"  excess holdings planted: {planted} (firm × molecule, over cap)")


# ─── Entry point ─────────────────────────────────────────────────────────────


async def main() -> None:
    p = argparse.ArgumentParser(description="DCTS demo data seeder")
    p.add_argument("--yes", action="store_true", help="Confirm — required to run.")
    p.add_argument("--reset", action="store_true", help="Wipe prior demo data first.")
    args = p.parse_args()

    if not args.yes:
        print("Refusing to run without --yes. This writes ~30k rows + dozens of firms.")
        sys.exit(1)

    settings = get_settings()
    engine = create_async_engine(settings.database_url, echo=False)
    Session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with Session() as db:
        # ── 0. Optional wipe ──────────────────────────────────────────────────
        if args.reset:
            print("[0] Wiping prior demo data…")
            await wipe_demo(db)

        existing_demo = (await db.execute(
            select(NodeRegistry).where(NodeRegistry.contact_email.like(f"%{DEMO_EMAIL_SUFFIX}")).limit(1)
        )).scalar_one_or_none()
        if existing_demo:
            print("Demo data already present. Re-run with --reset --yes to wipe and regenerate.")
            sys.exit(1)

        admin = await find_admin(db)
        inspector = await find_inspector(db)
        print(f"  admin: {admin.contact_email}  ·  inspector: {inspector.contact_email}")

        print("\n[1] Districts")
        await ensure_districts(db)

        print("\n[2] Product thresholds")
        await set_thresholds(db)

        print("\n[3] Firms")
        mfrs, cfas = await create_firms(db, admin)

        print("\n[3b] Wholesalers")
        whls = await create_wholesalers(db, admin)

        print("\n[3c] Retailers")
        rets = await create_retailers(db, admin)

        print("\n[3d] Hospitals & de-addiction centres")
        hosps, dacs = await create_healthcare(db, admin)

        print("\n[3e] C&F ↔ Wholesaler partnerships")
        await seed_partnerships(db, cfas, whls)

        print("\n[3f] Drug authorizations (wholesalers + retailers)")
        await grant_drug_authorizations(db, whls + rets + hosps + dacs)

        print("\n[4] Edge-case firms")
        await sprinkle_edge_case_firms(db, admin)
        await adjust_a_few_license_expiries(db)

        print("\n[5] Batches")
        batches_by_mfr = await create_batches(db, mfrs)

        print("\n[6] Transactions  (this is the long step)")
        await generate_transactions(db, mfrs, cfas, batches_by_mfr)

        print("\n[6b] Downstream flow (retailer outbound + customer sales)")
        await generate_downstream(db, cfas, whls, rets, hosps, dacs)

        print("\n[6c] Excess-stock holdings (admin alerts demo)")
        await plant_excess_stock(db, mfrs, rets, whls, cfas)

        print("\n[7] Destructions")
        await create_destructions(db, mfrs, inspector, batches_by_mfr)

        print("\n[8] License renewals")
        await create_renewals(db, mfrs, cfas, admin)

        print("\n[9] Notifications cleanup")
        await cleanup_notifications(db)

        print("\n[10] Credentials dump")
        path = await dump_credentials(db)
        print(f"  wrote {path}")

    print("\n" + "=" * 60)
    print("  Demo seed complete.")
    print("=" * 60)
    print("  Sign in as your admin and open /admin to see the data.")
    print("  To regenerate: uv run python scripts/seed_demo.py --reset --yes")


if __name__ == "__main__":
    asyncio.run(main())
