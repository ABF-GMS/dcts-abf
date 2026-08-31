"""
Retailer demo seeder — a small, self-contained end-to-end chain ending at a
RETAILER, with one *real* Cognito login plus several DB-only firms.

What it creates
---------------
  1. One REAL Cognito retailer you can log in with:
        email:    test_retailer1@gmail.com
        password: Sky@2025
     …pre-loaded with stock, pending inbound shipments, and a pending return.

  2. A DB-only supply chain (cognito_sub = NULL — these CANNOT log in):
        - 1 manufacturer  → produces a batch
        - 1 C&F agent
        - 1 wholesaler     (linked to the C&F so C&F→WHL dispatch is allowed)
        - 2 extra retailers (so the admin/inspector lists show multiple)

  3. A realistic flow of stock down the chain:
        MFR → C&F, MFR → WHL, C&F → WHL,
        C&F → Retailer, WHL → Retailer  (CONFIRMED, credits stock)
        + 2 INITIATED inbound shipments to the real retailer (pending ack)
        + 1 INITIATED return from the real retailer to its C&F (pending ack)

All DB-only firms are tagged with contact_email ending in `@retailerdemo.dcts`;
the real retailer is matched by its exact email. `--reset` only deletes rows
tied to those firms, so it never touches seed_demo's `@demo.dcts` world.

Usage (from backend/):
    uv run python scripts/seed_retailer_demo.py --yes
    uv run python scripts/seed_retailer_demo.py --reset --yes   # wipe & re-seed

Requires: an ADMIN (seed_admin.py) and Punjab districts (alembic upgrade head)
to already exist. Idempotent with --reset.
"""
from __future__ import annotations

import argparse
import asyncio
import sys
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import boto3
import ulid
from botocore.exceptions import ClientError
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
    CfWholesalerLinkStatusEnum,
    DocVerificationStatusEnum,
    DosageFormEnum,
    GstinVerificationStatusEnum,
    MfrFormulationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
    StrengthUnitEnum,
    TxnStatusEnum,
    TxnTypeEnum,
)
from models.geography_district import GeographyDistrict  # noqa: E402
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval  # noqa: E402
from models.manufacturer_sku import ManufacturerSku  # noqa: E402
from models.node_registry import NodeRegistry  # noqa: E402
from models.official_order import OfficialOrder, OfficialOrderDrug  # noqa: E402
from models.product_master import ProductMaster  # noqa: E402
from models.stock_ledger import StockLedger  # noqa: E402
from models.transaction_acknowledgement import TransactionAcknowledgement  # noqa: E402
from models.transaction_log import TransactionLog  # noqa: E402


# ─── Config ────────────────────────────────────────────────────────────────

RETAILER_PASSWORD = "Sky@2025"
COGNITO_RETAILER_EMAIL = "test_retailer1@gmail.com"
DBONLY_SUFFIX = "@retailerdemo.dcts"   # marks DB-only firms for clean reset
DISTRICT = "Ludhiana"
PACK_SIZE = 10
IMMUTABLE_TRIGGER = "trg_transaction_log_immutable"
ACK_IMMUTABLE_TRIGGER = "trg_transaction_ack_immutable"

PINCODES = {"Ludhiana": "141001", "Gurdaspur": "143521", "Bathinda": "151001"}
POLICE = {"Ludhiana": "Division 5", "Gurdaspur": "City Police Station", "Bathinda": "Kotwali"}


# ─── Cognito ─────────────────────────────────────────────────────────────────


def ensure_cognito_user(client, pool_id: str, email: str, password: str, node_type: str) -> str:
    """Create (or password-reset) a Cognito user; return its `sub`."""
    try:
        resp = client.admin_create_user(
            UserPoolId=pool_id,
            Username=email,
            TemporaryPassword=password + "_tmp",
            MessageAction="SUPPRESS",
            UserAttributes=[
                {"Name": "email", "Value": email},
                {"Name": "email_verified", "Value": "true"},
                {"Name": "custom:node_type", "Value": node_type},
            ],
        )
        sub = next(a["Value"] for a in resp["User"]["Attributes"] if a["Name"] == "sub")
        client.admin_set_user_password(
            UserPoolId=pool_id, Username=email, Password=password, Permanent=True
        )
        return sub
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "UsernameExistsException":
            raise
        resp = client.admin_get_user(UserPoolId=pool_id, Username=email)
        sub = next(a["Value"] for a in resp["UserAttributes"] if a["Name"] == "sub")
        client.admin_set_user_password(
            UserPoolId=pool_id, Username=email, Password=password, Permanent=True
        )
        return sub


# ─── Helpers ─────────────────────────────────────────────────────────────────

_UFID_PREFIX = {
    NodeTypeEnum.MANUFACTURER: "MFR",
    NodeTypeEnum.CF_AGENT: "CNF",
    NodeTypeEnum.WHOLESALER: "WHL",
    NodeTypeEnum.RETAILER: "RET",
    NodeTypeEnum.HOSPITAL: "HOSP",
    NodeTypeEnum.DE_ADDICTION_CENTER: "DAC",
}


def _ufid(node_type: NodeTypeEnum, n: int) -> str:
    prefix = _UFID_PREFIX.get(node_type, "FRM")
    return f"{prefix}-{date.today():%Y%m%d}-{90000 + n:05d}"


def _stub_s3(kind: str, owner_id: str) -> str:
    return f"retailerdemo/{kind}/{owner_id}.pdf"


def _build_firm(
    *,
    seq: int,
    node_type: NodeTypeEnum,
    trade_name: str,
    district_id: str,
    contact_email: str,
    admin_id: str,
    cognito_sub: str | None,
) -> NodeRegistry:
    node_id = str(ulid.new())
    # Healthcare establishments (hospital / de-addiction centre) register
    # GST-exempt and without a CIN; retailers have no CIN either.
    is_healthcare = node_type in (
        NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER,
    )
    is_company = node_type not in (NodeTypeEnum.RETAILER,) and not is_healthcare
    return NodeRegistry(
        node_id=node_id,
        ufid=_ufid(node_type, seq),
        node_type=node_type,
        status=NodeStatusEnum.APPROVED,
        cognito_sub=cognito_sub,
        license_no=f"PB-{node_type.value[:3]}-{node_id[-5:]}",
        license_authority="State Drugs Controller, Punjab",
        license_validity=date(2028, 12, 31),
        cin=(f"U24299PB2020PTC{seq:06d}" if is_company else None),
        gstin=(None if is_healthcare else f"03ABCDE{1000 + seq}F1Z{seq % 9 + 1}"),
        gstin_verification_status=(
            GstinVerificationStatusEnum.UNAVAILABLE if is_healthcare
            else GstinVerificationStatusEnum.VERIFIED
        ),
        drug_license_verification_status=DocVerificationStatusEnum.VERIFIED,
        gst_cert_verification_status=DocVerificationStatusEnum.VERIFIED,
        trade_name=trade_name,
        legal_name=f"{trade_name} Pvt Ltd",
        address=f"{10 + seq} Model Town, {DISTRICT}",
        district=DISTRICT,
        district_id=district_id,
        state="Punjab",
        pincode=PINCODES[DISTRICT],
        police_station=POLICE[DISTRICT],
        contact_name=f"Owner {seq:02d}",
        contact_phone=f"9810{100000 + seq:06d}",
        contact_email=contact_email,
        drug_license_doc=_stub_s3("drug-license", node_id),
        gst_cert_doc=(None if is_healthcare else _stub_s3("gst-cert", node_id)),
        cin_doc_s3_key=(_stub_s3("cin-cert", node_id) if is_company else None),
        approved_by=admin_id,
        approved_at=datetime.now(UTC) - timedelta(days=60),
    )


# ─── Reset ───────────────────────────────────────────────────────────────────


async def reset(db: AsyncSession) -> None:
    """Delete every row tied to this demo's firms (real retailer + DB-only)."""
    node_ids = [
        n for (n,) in (await db.execute(
            select(NodeRegistry.node_id).where(
                NodeRegistry.contact_email.like(f"%{DBONLY_SUFFIX}")
                | (NodeRegistry.contact_email == COGNITO_RETAILER_EMAIL)
            )
        )).all()
    ]
    if not node_ids:
        print("  reset: nothing to remove")
        return

    # Both transaction_log and transaction_acknowledgement carry an
    # immutability trigger — disable both so the wipe can delete their rows.
    await db.execute(text(f"ALTER TABLE transaction_log DISABLE TRIGGER {IMMUTABLE_TRIGGER}"))
    await db.execute(text(f"ALTER TABLE transaction_acknowledgement DISABLE TRIGGER {ACK_IMMUTABLE_TRIGGER}"))
    try:
        txn_ids = [
            t for (t,) in (await db.execute(
                select(TransactionLog.txn_id).where(
                    TransactionLog.from_node_id.in_(node_ids)
                    | TransactionLog.to_node_id.in_(node_ids)
                )
            )).all()
        ]
        if txn_ids:
            await db.execute(delete(TransactionAcknowledgement).where(
                TransactionAcknowledgement.txn_id.in_(txn_ids)))
            await db.execute(delete(TransactionLog).where(TransactionLog.txn_id.in_(txn_ids)))

        await db.execute(delete(CustomerSale).where(
            CustomerSale.retailer_node_id.in_(node_ids)))
        order_ids = [
            order_id for (order_id,) in (await db.execute(
                select(OfficialOrder.order_id).where(OfficialOrder.node_id.in_(node_ids))
            )).all()
        ]
        if order_ids:
            await db.execute(delete(OfficialOrderDrug).where(OfficialOrderDrug.order_id.in_(order_ids)))
            await db.execute(delete(OfficialOrder).where(OfficialOrder.order_id.in_(order_ids)))
        await db.execute(delete(FirmDrugAuthorization).where(
            FirmDrugAuthorization.node_id.in_(node_ids)))
        await db.execute(delete(StockLedger).where(StockLedger.node_id.in_(node_ids)))
        await db.execute(delete(CfWholesalerLink).where(
            CfWholesalerLink.cf_node_id.in_(node_ids)
            | CfWholesalerLink.wholesaler_node_id.in_(node_ids)))

        approval_ids = [
            a for (a,) in (await db.execute(
                select(ManufacturerMoleculeApproval.approval_id).where(
                    ManufacturerMoleculeApproval.mfr_node_id.in_(node_ids))
            )).all()
        ]
        await db.execute(delete(BatchRegistry).where(BatchRegistry.manufacturer_id.in_(node_ids)))
        if approval_ids:
            await db.execute(delete(ManufacturerSku).where(
                ManufacturerSku.approval_id.in_(approval_ids)))
        await db.execute(delete(ManufacturerMoleculeApproval).where(
            ManufacturerMoleculeApproval.mfr_node_id.in_(node_ids)))
        await db.execute(delete(NodeRegistry).where(NodeRegistry.node_id.in_(node_ids)))
        await db.commit()
    finally:
        await db.execute(text(f"ALTER TABLE transaction_acknowledgement ENABLE TRIGGER {ACK_IMMUTABLE_TRIGGER}"))
        await db.execute(text(f"ALTER TABLE transaction_log ENABLE TRIGGER {IMMUTABLE_TRIGGER}"))
        await db.commit()
    print(f"  reset: removed {len(node_ids)} firms and their data")


# ─── Seed ────────────────────────────────────────────────────────────────────


async def main() -> None:
    ap = argparse.ArgumentParser(description="DCTS retailer demo seeder")
    ap.add_argument("--yes", action="store_true", help="Confirm — required to run.")
    ap.add_argument("--reset", action="store_true", help="Wipe prior retailer-demo data first.")
    args = ap.parse_args()
    if not args.yes:
        print("Refusing to run without --yes.")
        sys.exit(1)

    settings = get_settings()
    cognito = boto3.client("cognito-idp", region_name=settings.aws_region)
    engine = create_async_engine(settings.database_url, echo=False)
    Session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with Session() as db:
        if args.reset:
            print("[0] Reset")
            await reset(db)

        # Guard against double-seeding (without --reset).
        dupe = (await db.execute(
            select(NodeRegistry).where(NodeRegistry.contact_email.like(f"%{DBONLY_SUFFIX}")).limit(1)
        )).scalar_one_or_none()
        if dupe:
            print("Retailer demo data already present. Re-run with --reset --yes.")
            sys.exit(1)

        admin = (await db.execute(
            select(NodeRegistry).where(NodeRegistry.node_type == NodeTypeEnum.ADMIN).limit(1)
        )).scalar_one_or_none()
        if not admin:
            print("ERROR: no ADMIN found. Run seed_admin.py first.")
            sys.exit(1)

        district = (await db.execute(
            select(GeographyDistrict).where(
                GeographyDistrict.state == "Punjab", GeographyDistrict.name == DISTRICT)
        )).scalar_one_or_none()
        if not district:
            print(f"ERROR: district '{DISTRICT}' not found. Run alembic upgrade head.")
            sys.exit(1)

        product = (await db.execute(select(ProductMaster).limit(1))).scalar_one_or_none()
        if not product:
            print("ERROR: no products in product_master. Run migrations/seed first.")
            sys.exit(1)

        # ── 1. Real Cognito retailer ──────────────────────────────────────────
        print("[1] Cognito retailer")
        sub = ensure_cognito_user(
            cognito, settings.cognito_user_pool_id,
            COGNITO_RETAILER_EMAIL, RETAILER_PASSWORD, NodeTypeEnum.RETAILER.value,
        )
        retailer = _build_firm(
            seq=1, node_type=NodeTypeEnum.RETAILER, trade_name="MedPlus Pharmacy (You)",
            district_id=district.district_id, contact_email=COGNITO_RETAILER_EMAIL,
            admin_id=admin.node_id, cognito_sub=sub,
        )
        db.add(retailer)

        # ── 2. DB-only supply chain ───────────────────────────────────────────
        print("[2] DB-only firms")
        mfr = _build_firm(seq=2, node_type=NodeTypeEnum.MANUFACTURER, trade_name="Orion Pharma",
                          district_id=district.district_id,
                          contact_email=f"mfr{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        cfa = _build_firm(seq=3, node_type=NodeTypeEnum.CF_AGENT, trade_name="Gill Drug Distributors",
                          district_id=district.district_id,
                          contact_email=f"cfa{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        whl = _build_firm(seq=4, node_type=NodeTypeEnum.WHOLESALER, trade_name="Prime Drug Wholesalers",
                          district_id=district.district_id,
                          contact_email=f"whl{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        ret2 = _build_firm(seq=5, node_type=NodeTypeEnum.RETAILER, trade_name="City Chemist",
                           district_id=district.district_id,
                           contact_email=f"ret2{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        ret3 = _build_firm(seq=6, node_type=NodeTypeEnum.RETAILER, trade_name="Apollo Pharmacy",
                           district_id=district.district_id,
                           contact_email=f"ret3{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        hosp = _build_firm(seq=7, node_type=NodeTypeEnum.HOSPITAL, trade_name="Civil Hospital Ludhiana",
                           district_id=district.district_id,
                           contact_email=f"hosp{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        dac = _build_firm(seq=8, node_type=NodeTypeEnum.DE_ADDICTION_CENTER,
                          trade_name="Nava Jeevan De-addiction Centre",
                          district_id=district.district_id,
                          contact_email=f"dac{DBONLY_SUFFIX}", admin_id=admin.node_id, cognito_sub=None)
        for f in (mfr, cfa, whl, ret2, ret3, hosp, dac):
            db.add(f)

        # C&F ↔ Wholesaler partnership (required for C&F → WHL dispatch)
        db.add(CfWholesalerLink(
            link_id=str(ulid.new()),
            cf_node_id=cfa.node_id,
            wholesaler_node_id=whl.node_id,
            status=CfWholesalerLinkStatusEnum.APPROVED,
            requested_by_node_id=cfa.node_id,
            requested_at=datetime.now(UTC) - timedelta(days=40),
            responded_at=datetime.now(UTC) - timedelta(days=39),
        ))
        await db.flush()

        # ── 3. Manufacturer batch (approval → SKU → batch) ────────────────────
        # (drug authorization for the real retailer is added after the batch,
        #  once we know the drug_code — see below.)
        print("[3] Batch")
        approval = ManufacturerMoleculeApproval(
            approval_id=str(ulid.new()), mfr_node_id=mfr.node_id, drug_code=product.drug_code,
            xln_id=f"PB-XLN-RET{date.today():%y%m%d}", doc_s3_key=_stub_s3("approval", mfr.node_id),
            doc_expires_at=date.today() + timedelta(days=400), status=MfrFormulationStatusEnum.ACTIVE,
            reviewed_at=datetime.now(UTC) - timedelta(days=50), review_notes="Seed: auto-approved",
        )
        db.add(approval)
        await db.flush()
        sku = ManufacturerSku(
            sku_id=str(ulid.new()), approval_id=approval.approval_id,
            dosage_form=DosageFormEnum.TABLET, strength_value=Decimal("10"), strength_unit=StrengthUnitEnum.MG,
        )
        db.add(sku)
        await db.flush()

        qty_produced = 5000
        batch = BatchRegistry(
            batch_id=str(ulid.new()), manufacturer_id=mfr.node_id, mfr_sku_id=sku.sku_id,
            drug_code=product.drug_code, batch_no=f"B-RET-{mfr.node_id[-4:]}", brand_name=None,
            mfg_date=date.today() - timedelta(days=90),
            expiry_date=date.today() + timedelta(days=600),
            pack_size=PACK_SIZE, qty_produced=qty_produced, qty_released=0, qty_destroyed=0,
        )
        db.add(batch)

        # Authorize the real retailer to trade this drug so the retailer-outbound
        # (dispatch + customer sale) UI works out of the box for the demo login.
        db.add(FirmDrugAuthorization(
            authorization_id=str(ulid.new()),
            node_id=retailer.node_id,
            drug_code=product.drug_code,
            doc_s3_key=_stub_s3("drug-auth", retailer.node_id),
            doc_expires_at=date.today() + timedelta(days=400),
            status=MfrFormulationStatusEnum.ACTIVE,
            reviewed_at=datetime.now(UTC) - timedelta(days=50),
            review_notes="Seed: auto-approved",
        ))
        await db.flush()

        # In-memory ledger: (node_id, batch_id) -> qty_in_hand
        ledger: dict[tuple[str, str], int] = {(mfr.node_id, batch.batch_id): qty_produced}

        # ── 4. Transactions down the chain ────────────────────────────────────
        print("[4] Transactions")
        await db.execute(text(f"ALTER TABLE transaction_log DISABLE TRIGGER {IMMUTABLE_TRIGGER}"))
        inv_seq = 1

        def dispatch(sender, receiver, packs, *, days_ago, status, txn_type=TxnTypeEnum.SALE):
            """Write a transaction + (for CONFIRMED) ack, and mutate the ledger."""
            nonlocal inv_seq
            qty = packs * PACK_SIZE
            logged_at = datetime.now(UTC) - timedelta(days=days_ago)
            txn_id = str(ulid.new())
            inv_no = f"INV-RET-{logged_at:%Y%m%d}-{inv_seq:05d}"
            inv_seq += 1
            db.add(TransactionLog(
                txn_id=txn_id, from_node_id=sender.node_id, to_node_id=receiver.node_id,
                batch_id=batch.batch_id, drug_code=batch.drug_code, qty=qty,
                invoice_no=inv_no, invoice_date=logged_at.date(), challan_ref=None,
                vehicle_no=f"PB12EF{inv_seq % 10000:04d}",
                logistics_partner="Retail Chain Logistics",
                logistics_phone="9810003000",
                invoice_doc_s3_key=_stub_s3("invoice", txn_id), eway_bill_s3_key=_stub_s3("eway", txn_id),
                txn_type=txn_type, status=status, original_txn_id=None, reason_note=None,
                logged_by=sender.node_id, logged_at=logged_at, ip_address="10.0.0.1",
            ))
            # Escrow: sender debited at INITIATED.
            ledger[(sender.node_id, batch.batch_id)] = (
                ledger.get((sender.node_id, batch.batch_id), 0) - qty
            )
            # qty_released only moves when the manufacturer ships its own stock.
            if txn_type == TxnTypeEnum.SALE and sender.node_id == mfr.node_id:
                batch.qty_released += qty
            if status == TxnStatusEnum.CONFIRMED:
                ledger[(receiver.node_id, batch.batch_id)] = (
                    ledger.get((receiver.node_id, batch.batch_id), 0) + qty
                )
                db.add(TransactionAcknowledgement(
                    ack_id=str(ulid.new()), txn_id=txn_id, new_status=TxnStatusEnum.CONFIRMED,
                    acted_by_node_id=receiver.node_id,
                    acted_at=logged_at + timedelta(hours=6), reason_code=None, reason_note=None,
                    ip_address="10.0.0.2",
                ))

        # Confirmed flow filling everyone's shelves
        dispatch(mfr, cfa, 200, days_ago=45, status=TxnStatusEnum.CONFIRMED)   # MFR → C&F
        dispatch(mfr, whl, 150, days_ago=44, status=TxnStatusEnum.CONFIRMED)   # MFR → WHL
        dispatch(cfa, whl, 50,  days_ago=40, status=TxnStatusEnum.CONFIRMED)   # C&F → WHL (needs link)
        dispatch(cfa, retailer, 40, days_ago=30, status=TxnStatusEnum.CONFIRMED)  # C&F → you
        dispatch(whl, retailer, 30, days_ago=25, status=TxnStatusEnum.CONFIRMED)  # WHL → you
        dispatch(cfa, ret2, 30, days_ago=28, status=TxnStatusEnum.CONFIRMED)      # C&F → City Chemist
        dispatch(whl, ret3, 20, days_ago=22, status=TxnStatusEnum.CONFIRMED)      # WHL → Apollo

        # Retailer outbound to registered end-points (hospital / de-addiction)
        dispatch(retailer, hosp, 8, days_ago=12, status=TxnStatusEnum.CONFIRMED)   # → Civil Hospital
        dispatch(retailer, dac, 5,  days_ago=8,  status=TxnStatusEnum.CONFIRMED)   # → De-addiction centre
        # Pending outbound to the hospital (awaits its acknowledgement)
        dispatch(retailer, hosp, 4, days_ago=1, status=TxnStatusEnum.INITIATED)

        # Pending inbound to the real retailer (await acknowledgement)
        dispatch(cfa, retailer, 20, days_ago=3, status=TxnStatusEnum.INITIATED)
        dispatch(whl, retailer, 25, days_ago=1, status=TxnStatusEnum.INITIATED)

        # Pending return from the real retailer up to its C&F
        dispatch(retailer, cfa, 10, days_ago=2, status=TxnStatusEnum.INITIATED,
                 txn_type=TxnTypeEnum.RETURN)

        # Terminal sale to a walk-in customer (no UFID, single-phase).
        cs_qty = 3 * PACK_SIZE
        ledger[(retailer.node_id, batch.batch_id)] = (
            ledger.get((retailer.node_id, batch.batch_id), 0) - cs_qty
        )
        db.add(CustomerSale(
            sale_id=str(ulid.new()),
            retailer_node_id=retailer.node_id,
            batch_id=batch.batch_id,
            drug_code=batch.drug_code,
            qty=cs_qty,
            customer_name="Walk-in Customer",
            invoice_no=f"CS-{date.today():%Y%m%d}-0001",
            invoice_date=date.today() - timedelta(days=5),
            logged_by=retailer.node_id,
            sold_at=datetime.now(UTC) - timedelta(days=5),
            ip_address="10.0.0.1",
        ))

        # ── 5. Persist ledger snapshot ────────────────────────────────────────
        now = datetime.now(UTC)
        for (node_id, batch_id), qty in ledger.items():
            db.add(StockLedger(
                ledger_id=str(ulid.new()), node_id=node_id, batch_id=batch_id,
                drug_code=batch.drug_code, qty_in_hand=max(0, qty),
                last_txn_id=None, last_updated=now,
            ))

        await db.commit()
        await db.execute(text(f"ALTER TABLE transaction_log ENABLE TRIGGER {IMMUTABLE_TRIGGER}"))
        await db.commit()

    await engine.dispose()

    print("\n" + "=" * 64)
    print("  Retailer demo seed complete.")
    print("=" * 64)
    print(f"  Log in:   {COGNITO_RETAILER_EMAIL}")
    print(f"  Password: {RETAILER_PASSWORD}")
    print("  → Inventory: confirmed stock, 2 pending inbound, 1 pending return,")
    print("    retailer-outbound dispatches + a customer sale.")
    print("  DB-only firms (no login): Orion Pharma, Gill Drug Distributors,")
    print("    Prime Drug Wholesalers, City Chemist, Apollo Pharmacy,")
    print("    Civil Hospital Ludhiana, Nava Jeevan De-addiction Centre.")
    print("  Re-seed: uv run python scripts/seed_retailer_demo.py --reset --yes")


if __name__ == "__main__":
    asyncio.run(main())
