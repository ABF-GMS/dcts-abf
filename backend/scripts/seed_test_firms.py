"""
Seed named test firms (2 per type — MFR, C&F, Wholesaler, Retailer, Hospital,
De-addiction Centre) linked to real Cognito users.

Use this alongside seed_demo.py when you need a handful of *real* accounts
to log in with — distinct from the 39 stage-prop demo firms (which have
cognito_sub = NULL and can't log in).

Each entry in TEST_FIRMS produces:
  - A Cognito user (created if missing, password reset if it exists)
  - A node_registry row in APPROVED state with district_id wired up

It's a skeleton: no batches, no transactions, no molecule approvals.
The user lands in /dashboard with an empty inventory — perfect for
walking through registration flows / batch creation manually.

Usage (from backend/ dir, container or host):
    uv run python scripts/seed_test_firms.py

Idempotent. Safe to re-run. Picks up where it left off.

Add or edit users in the TEST_FIRMS list below.
"""
from __future__ import annotations

import asyncio
import sys
from dataclasses import dataclass
from datetime import UTC, date, datetime

import boto3
import ulid
from botocore.exceptions import ClientError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, ".")  # so this works when run from backend/

from core.config import get_settings  # noqa: E402
import models  # noqa: F401, E402  — registers all ORM relationships
from models.enums import NodeStatusEnum, NodeTypeEnum  # noqa: E402
from models.geography_district import GeographyDistrict  # noqa: E402
from models.node_registry import NodeRegistry  # noqa: E402


# ─── Test firms config ────────────────────────────────────────────────────────
#
# All accounts get the same password by default — `TEST_PASSWORD`. Override
# per-user if you want different ones.

TEST_PASSWORD = "Sky@2025"


@dataclass
class TestFirm:
    email: str
    node_type: NodeTypeEnum
    district: str            # must exist in geography_district as a Punjab district
    trade_name: str
    legal_name: str
    contact_name: str
    contact_phone: str
    password: str = TEST_PASSWORD


TEST_FIRMS: list[TestFirm] = [
    # ── Manufacturers (existing Cognito users — restored to DB) ──────────────
    TestFirm(
        email="abc@gmail.com",
        node_type=NodeTypeEnum.MANUFACTURER,
        district="Ludhiana",
        trade_name="ABC Pharma Works",
        legal_name="ABC Pharmaceuticals Pvt Ltd",
        contact_name="Owner ABC",
        contact_phone="9990000001",
    ),
    TestFirm(
        email="test_manu1@gmail.com",
        node_type=NodeTypeEnum.MANUFACTURER,
        district="Ludhiana",
        trade_name="Test Manufacturing 1",
        legal_name="Test Manufacturing 1 Pvt Ltd",
        contact_name="Owner Manu1",
        contact_phone="9990000002",
    ),
    # ── C&F agents (fresh Cognito users — auto-created) ──────────────────────
    TestFirm(
        email="test_cfa1@gmail.com",
        node_type=NodeTypeEnum.CF_AGENT,
        district="Gurdaspur",
        trade_name="Test C&F Agent 1",
        legal_name="Test C&F Distribution 1 LLP",
        contact_name="Owner CFA1",
        contact_phone="9990000003",
    ),
    TestFirm(
        email="test_cfa2@gmail.com",
        node_type=NodeTypeEnum.CF_AGENT,
        district="Bathinda",
        trade_name="Test C&F Agent 2",
        legal_name="Test C&F Distribution 2 LLP",
        contact_name="Owner CFA2",
        contact_phone="9990000004",
    ),
    # ── Wholesalers ───────────────────────────────────────────────────────────
    TestFirm(
        email="test_whl1@gmail.com",
        node_type=NodeTypeEnum.WHOLESALER,
        district="Ludhiana",
        trade_name="Test Wholesaler 1",
        legal_name="Test Wholesale Pharma 1 Pvt Ltd",
        contact_name="Owner WHL1",
        contact_phone="9990000005",
    ),
    TestFirm(
        email="test_whl2@gmail.com",
        node_type=NodeTypeEnum.WHOLESALER,
        district="Ludhiana",
        trade_name="Test Wholesaler 2",
        legal_name="Test Wholesale Pharma 2 Pvt Ltd",
        contact_name="Owner WHL2",
        contact_phone="9990000006",
    ),
    # ── Retailers ─────────────────────────────────────────────────────────────
    TestFirm(
        email="test_ret1@gmail.com",
        node_type=NodeTypeEnum.RETAILER,
        district="Ludhiana",
        trade_name="Test Retail Pharmacy 1",
        legal_name="Test Retail Pharmacy 1",
        contact_name="Owner RET1",
        contact_phone="9990000007",
    ),
    TestFirm(
        email="test_ret2@gmail.com",
        node_type=NodeTypeEnum.RETAILER,
        district="Ludhiana",
        trade_name="Test Retail Pharmacy 2",
        legal_name="Test Retail Pharmacy 2",
        contact_name="Owner RET2",
        contact_phone="9990000008",
    ),
    # ── Hospitals (retailer-outbound destination; GST-exempt) ─────────────────
    TestFirm(
        email="test_hosp1@gmail.com",
        node_type=NodeTypeEnum.HOSPITAL,
        district="Ludhiana",
        trade_name="Test Hospital 1",
        legal_name="Test Hospital 1 Trust",
        contact_name="Owner HOSP1",
        contact_phone="9990000009",
    ),
    TestFirm(
        email="test_hosp2@gmail.com",
        node_type=NodeTypeEnum.HOSPITAL,
        district="Ludhiana",
        trade_name="Test Hospital 2",
        legal_name="Test Hospital 2 Trust",
        contact_name="Owner HOSP2",
        contact_phone="9990000010",
    ),
    # ── De-addiction centres (retailer-outbound destination; GST-exempt) ──────
    TestFirm(
        email="test_dac1@gmail.com",
        node_type=NodeTypeEnum.DE_ADDICTION_CENTER,
        district="Ludhiana",
        trade_name="Test De-addiction Centre 1",
        legal_name="Test De-addiction Centre 1 Society",
        contact_name="Owner DAC1",
        contact_phone="9990000011",
    ),
    TestFirm(
        email="test_dac2@gmail.com",
        node_type=NodeTypeEnum.DE_ADDICTION_CENTER,
        district="Ludhiana",
        trade_name="Test De-addiction Centre 2",
        legal_name="Test De-addiction Centre 2 Society",
        contact_name="Owner DAC2",
        contact_phone="9990000012",
    ),
]


# ─── Cognito helpers ──────────────────────────────────────────────────────────


def ensure_cognito_user(
    client, pool_id: str, email: str, password: str, node_type: str
) -> str:
    """
    Ensure a Cognito user exists for `email` with the given password.

    - If absent: create with SUPPRESSed welcome email + permanent password.
    - If present: reset the password to the one passed (seeder is the source
      of truth — handy when local + prod share a pool).

    Returns the Cognito `sub`.
    """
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
            UserPoolId=pool_id, Username=email, Password=password, Permanent=True,
        )
        return sub
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "UsernameExistsException":
            raise
        # Already exists — fetch sub + reset password.
        resp = client.admin_get_user(UserPoolId=pool_id, Username=email)
        sub = next(a["Value"] for a in resp["UserAttributes"] if a["Name"] == "sub")
        client.admin_set_user_password(
            UserPoolId=pool_id, Username=email, Password=password, Permanent=True,
        )
        return sub


# ─── DB helpers ───────────────────────────────────────────────────────────────


PINCODES = {"Ludhiana": "141001", "Gurdaspur": "143521", "Bathinda": "151001"}
POLICE = {"Ludhiana": "Division 5", "Gurdaspur": "City Police Station", "Bathinda": "Kotwali"}


def build_ufid(node_type: NodeTypeEnum, seq_seed: str) -> str:
    prefix = {
        NodeTypeEnum.MANUFACTURER: "MFR",
        NodeTypeEnum.CF_AGENT: "CFA",
        NodeTypeEnum.WHOLESALER: "WHL",
        NodeTypeEnum.RETAILER: "RET",
        NodeTypeEnum.HOSPITAL: "HOSP",
        NodeTypeEnum.DE_ADDICTION_CENTER: "DAC",
    }.get(node_type, "FRM")
    today = date.today()
    # Stable-ish suffix from the seq_seed string, mod 100k so it fits the demo format.
    suffix = int(seq_seed[-6:], 36) % 100_000
    return f"{prefix}-{today:%Y%m%d}-{suffix:05d}"


async def upsert_node(
    db: AsyncSession,
    *,
    firm: TestFirm,
    cognito_sub: str,
    admin: NodeRegistry,
    districts_by_name: dict[str, GeographyDistrict],
) -> tuple[NodeRegistry, str]:
    """
    Returns (node, action) where action is one of:
      - "CREATED"          → new row inserted
      - "RELINKED"         → existing row's cognito_sub was rewired to current sub
      - "ALREADY_LINKED"   → no-op (same email + same sub already present)
    """
    existing = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.contact_email == firm.email)
    )).scalar_one_or_none()

    if existing:
        if existing.cognito_sub != cognito_sub:
            existing.cognito_sub = cognito_sub
            await db.commit()
            return existing, "RELINKED"
        return existing, "ALREADY_LINKED"

    district = districts_by_name.get(firm.district)
    if not district:
        raise SystemExit(
            f"ERROR: district '{firm.district}' not found in geography_district "
            f"(state=Punjab). Did you run alembic upgrade head?"
        )

    node_id = str(ulid.new())
    ufid = build_ufid(firm.node_type, node_id)
    prefix = {
        NodeTypeEnum.MANUFACTURER: "PB-MFG",
        NodeTypeEnum.CF_AGENT: "PB-CFA",
        NodeTypeEnum.WHOLESALER: "PB-WHL",
        NodeTypeEnum.RETAILER: "PB-RET",
        NodeTypeEnum.HOSPITAL: "PB-HOSP",
        NodeTypeEnum.DE_ADDICTION_CENTER: "PB-DAC",
    }.get(firm.node_type, "PB-FRM")

    # Healthcare establishments (hospital / de-addiction centre) register
    # GST-exempt and without a CIN — mirrors the registration schema rules.
    is_healthcare = firm.node_type in (
        NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER,
    )

    node = NodeRegistry(
        node_id=node_id,
        ufid=ufid,
        node_type=firm.node_type,
        status=NodeStatusEnum.APPROVED,
        cognito_sub=cognito_sub,
        license_no=f"{prefix}-TEST-{node_id[-5:]}",
        license_authority="State Drugs Controller, Punjab",
        license_validity=date(2028, 12, 31),
        cin=None,
        gstin=None if is_healthcare else "03ABCDE1234F1Z5",
        trade_name=firm.trade_name,
        legal_name=firm.legal_name,
        address=f"Industrial Area, {firm.district}",
        district=firm.district,
        district_id=district.district_id,
        state="Punjab",
        pincode=PINCODES.get(firm.district, "141001"),
        police_station=POLICE.get(firm.district),
        contact_name=firm.contact_name,
        contact_phone=firm.contact_phone,
        contact_email=firm.email,
        gstin_verification_status="UNAVAILABLE" if is_healthcare else "VERIFIED",
        drug_license_verification_status="VERIFIED",
        gst_cert_verification_status="SKIPPED" if is_healthcare else "VERIFIED",
        created_by_node_id=admin.node_id,
        approved_by=admin.node_id,
        approved_at=datetime.now(UTC),
    )
    db.add(node)
    await db.commit()
    await db.refresh(node)
    return node, "CREATED"


# ─── Main ─────────────────────────────────────────────────────────────────────


async def main() -> None:
    settings = get_settings()
    cognito = boto3.client("cognito-idp", region_name=settings.aws_region)

    engine = create_async_engine(settings.database_url, echo=False)
    Session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with Session() as db:
        admin = (await db.execute(
            select(NodeRegistry).where(NodeRegistry.node_type == NodeTypeEnum.ADMIN).limit(1)
        )).scalar_one_or_none()
        if not admin:
            print("ERROR: no ADMIN found. Run seed_admin.py first.")
            sys.exit(1)

        district_rows = (await db.execute(
            select(GeographyDistrict).where(GeographyDistrict.state == "Punjab")
        )).scalars().all()
        districts_by_name = {d.name: d for d in district_rows}

        print(f"Seeding {len(TEST_FIRMS)} test firms…\n")

        for firm in TEST_FIRMS:
            try:
                sub = ensure_cognito_user(
                    cognito,
                    settings.cognito_user_pool_id,
                    firm.email,
                    firm.password,
                    firm.node_type.value,
                )
            except Exception as exc:  # noqa: BLE001
                print(f"  ✗ {firm.email}: Cognito setup failed — {exc}")
                continue

            node, action = await upsert_node(
                db, firm=firm, cognito_sub=sub, admin=admin,
                districts_by_name=districts_by_name,
            )
            tag = {
                "CREATED":        "✓ CREATED ",
                "RELINKED":       "↺ RELINKED",
                "ALREADY_LINKED": "= EXISTS  ",
            }[action]
            print(
                f"  {tag} {firm.email:32s} "
                f"{firm.node_type.value:13s} {firm.district:10s} "
                f"ufid={node.ufid} pwd={firm.password}"
            )

    await engine.dispose()

    print()
    print("=" * 70)
    print("  Test firms ready. Sign in at /sign-in with any of the emails above.")
    print("  All passwords default to:", TEST_PASSWORD)
    print("=" * 70)


if __name__ == "__main__":
    asyncio.run(main())
