"""
Test fixtures for inventory integration tests.

These hit the real Postgres database (docker-compose at localhost:5441) so we
exercise actual DB constraints, triggers, and FOR UPDATE locking. Tests are
isolated by deleting all data they create after each test, scoped under
fixture-created node_ids.
"""
import os
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta

import pytest
import pytest_asyncio
import ulid
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from models.audit_log import AuditLog
from models.batch_registry import BatchRegistry
from models.enums import (
    DocVerificationStatusEnum,
    GstinVerificationStatusEnum,
    MfrFormulationStatusEnum,
    NodeStatusEnum,
    NodeTypeEnum,
)
from models.node_registry import NodeRegistry
from models.firm_drug_authorization import FirmDrugAuthorization
from models.official_order import OfficialOrder, OfficialOrderDrug
from models.product_master import ProductMaster
from models.stock_ledger import StockLedger
from models.transaction_acknowledgement import TransactionAcknowledgement
from models.transaction_log import TransactionLog


TEST_DB_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://dcts:dcts@localhost:5441/dcts",
)


# Mark all tests in this folder as asyncio
pytest_plugins = ("pytest_asyncio",)


@pytest_asyncio.fixture(autouse=True)
async def _bind_app_sessions(engine):
    """Point the application's own sessionmaker at the test database.

    Prescription reading is committed on a session of its own, so that a
    transaction preview can cache it without writing to the transaction being
    previewed. Without this, those commits would land in the development
    database instead of the test one.
    """
    from core import database

    original = database.AsyncSessionLocal
    database.AsyncSessionLocal = async_sessionmaker(
        bind=engine, class_=AsyncSession, expire_on_commit=False,
        autocommit=False, autoflush=False,
    )
    try:
        yield
    finally:
        database.AsyncSessionLocal = original


@pytest_asyncio.fixture
async def engine():
    """
    Function-scoped engine. We deliberately avoid session scope here:
    pytest-asyncio's strict mode binds session-scoped async fixtures to the
    first test's event loop, and subsequent tests' connections then hang
    forever waiting on a dead loop. A fresh engine per test is fast enough
    for our small suite and immune to that failure mode.
    """
    eng = create_async_engine(TEST_DB_URL, pool_pre_ping=True)
    try:
        yield eng
    finally:
        await eng.dispose()


@pytest_asyncio.fixture
async def db(engine) -> AsyncIterator[AsyncSession]:
    """
    Per-test session. Closes the session BEFORE cleanup runs so any FOR UPDATE
    locks acquired by the test are released and the cleanup DELETE statements
    don't deadlock against them.

    Cleanup uses session_replication_role = 'replica' to bypass the
    immutability trigger on append-only tables.
    """
    SessionMaker = async_sessionmaker(engine, expire_on_commit=False)
    async with SessionMaker() as session:
        try:
            yield session
        finally:
            await session.close()

    # ── Now that the session is closed, wipe test data ────────────────────
    async with engine.begin() as conn:
        await conn.execute(text("SET session_replication_role = 'replica'"))
        try:
            await conn.execute(text("DELETE FROM transaction_acknowledgement"))
            await conn.execute(text("DELETE FROM audit_log"))
            await conn.execute(text("DELETE FROM official_order_drug"))
            await conn.execute(text("DELETE FROM official_order"))
            await conn.execute(text("DELETE FROM firm_drug_authorization"))
            await conn.execute(text("DELETE FROM customer_sale"))
            # customer_sale and the prescription's own children reference it,
            # so they go first.
            await conn.execute(text("DELETE FROM prescription_use"))
            await conn.execute(text("DELETE FROM prescription_match_key"))
            await conn.execute(text("DELETE FROM prescription"))
            await conn.execute(text("DELETE FROM stock_ledger"))
            await conn.execute(text("DELETE FROM transaction_log"))
            await conn.execute(text("DELETE FROM batch_registry"))
            # Molecule approvals used to survive the wipe while the firms that
            # owned them did not, leaving orphans in the test database. Most
            # tests never noticed, because they query one manufacturer — but
            # anything that scans globally, such as sweep_expired_approvals,
            # tripped over the leftovers and failed on a dangling foreign key.
            await conn.execute(text("DELETE FROM notification"))
            await conn.execute(text("DELETE FROM manufacturer_sku"))
            await conn.execute(text("DELETE FROM manufacturer_molecule_approval"))
            # session_replication_role='replica' also disables FK cascades, so
            # a test inspector's district assignments have to go explicitly —
            # otherwise the one-inspector-per-district PK blocks the next test.
            await conn.execute(
                text("DELETE FROM inspector_district WHERE inspector_node_id LIKE 'test-%'")
            )
            await conn.execute(
                text("DELETE FROM node_registry WHERE node_id LIKE 'test-%'")
            )
        finally:
            await conn.execute(text("SET session_replication_role = 'origin'"))


@pytest_asyncio.fixture
async def cleanup_db() -> AsyncIterator[None]:
    """No-op shim; cleanup is now performed by the `db` fixture teardown.
    Kept so existing tests that include `cleanup_db` in their signature
    continue to type-check without modification."""
    yield


@pytest_asyncio.fixture
async def seed_drug(db: AsyncSession) -> ProductMaster:
    """Make sure at least one drug is in product_master (seed migration runs it)."""
    result = await db.execute(
        text("SELECT drug_code FROM product_master ORDER BY drug_code LIMIT 1")
    )
    code = result.scalar_one_or_none()
    assert code is not None, "product_master should be seeded by migration e9a3b2d41c87"
    return await db.get(ProductMaster, code)


async def _district_id(db: AsyncSession) -> str:
    """Return a seeded geography_district id. The migrations seed Punjab
    districts, so one always exists — node_registry.district_id is NOT NULL."""
    from models.geography_district import GeographyDistrict
    row = (await db.execute(select(GeographyDistrict).limit(1))).scalars().first()
    assert row is not None, "No geography_district seeded — run alembic upgrade head"
    return row.district_id


def _firm(node_type: NodeTypeEnum, suffix: str, district_id: str) -> NodeRegistry:
    nid = f"test-{suffix}-{ulid.new().str[-8:].lower()}"
    ufid = f"TST-{suffix.upper()}-{nid[-5:]}"
    # Healthcare establishments register GST-exempt; everyone else carries GST.
    is_healthcare = node_type in (
        NodeTypeEnum.HOSPITAL, NodeTypeEnum.DE_ADDICTION_CENTER,
    )
    return NodeRegistry(
        node_id=nid,
        ufid=ufid,
        node_type=node_type,
        status=NodeStatusEnum.APPROVED,
        cognito_sub=f"cog-{nid}",
        license_no=f"LIC-{nid}",
        license_authority="Punjab DCA",
        license_validity=date.today() + timedelta(days=365),
        cin=None,
        gstin=None if is_healthcare else "03ABCDE1234F1Z5",
        trade_name=f"Test {suffix.title()}",
        legal_name=f"Test {suffix.title()} Pvt Ltd",
        address="221B Baker Street, Punjab",
        district="Ludhiana",
        district_id=district_id,
        state="Punjab",
        pincode="141001",
        contact_name="Tester",
        contact_phone="9999999999",
        contact_email=f"{suffix}@test.local",
        gstin_verification_status=GstinVerificationStatusEnum.VERIFIED,
        drug_license_verification_status=DocVerificationStatusEnum.VERIFIED,
        gst_cert_verification_status=DocVerificationStatusEnum.VERIFIED,
    )


async def _persist_firm(
    db: AsyncSession, node_type: NodeTypeEnum, suffix: str
) -> NodeRegistry:
    node = _firm(node_type, suffix, await _district_id(db))
    db.add(node)
    await db.commit()
    await db.refresh(node)
    return node


@pytest_asyncio.fixture
async def manufacturer(db: AsyncSession) -> NodeRegistry:
    return await _persist_firm(db, NodeTypeEnum.MANUFACTURER, "mfr")


@pytest_asyncio.fixture
async def admin(db: AsyncSession) -> NodeRegistry:
    return await _persist_firm(db, NodeTypeEnum.ADMIN, "admin")


@pytest_asyncio.fixture
async def inspector(db: AsyncSession) -> NodeRegistry:
    return await _persist_firm(db, NodeTypeEnum.INSPECTOR, "inspector")


@pytest_asyncio.fixture
async def cf_agent(db: AsyncSession, seed_drug: ProductMaster) -> NodeRegistry:
    node = await _persist_firm(db, NodeTypeEnum.CF_AGENT, "cnf")
    db.add(FirmDrugAuthorization(
        authorization_id=str(ulid.new()), node_id=node.node_id,
        drug_code=seed_drug.drug_code, doc_s3_key="test/cf-drug-license.pdf",
        doc_expires_at=date.today() + timedelta(days=365),
        license_group_id=str(ulid.new()), license_no="CF-TEST-001",
        license_authority="Punjab Drug Control",
        status=MfrFormulationStatusEnum.ACTIVE,
    ))
    await db.commit()
    return node


@pytest_asyncio.fixture
async def second_cf_agent(db: AsyncSession, seed_drug: ProductMaster) -> NodeRegistry:
    node = await _persist_firm(db, NodeTypeEnum.CF_AGENT, "cnf2")
    db.add(FirmDrugAuthorization(
        authorization_id=str(ulid.new()), node_id=node.node_id,
        drug_code=seed_drug.drug_code, doc_s3_key="test/cf-drug-license.pdf",
        doc_expires_at=date.today() + timedelta(days=365),
        license_group_id=str(ulid.new()), license_no="CF-TEST-002",
        license_authority="Punjab Drug Control",
        status=MfrFormulationStatusEnum.ACTIVE,
    ))
    await db.commit()
    return node


@pytest_asyncio.fixture
async def retailer(db: AsyncSession) -> NodeRegistry:
    return await _persist_firm(db, NodeTypeEnum.RETAILER, "ret")


@pytest_asyncio.fixture
async def hospital(db: AsyncSession) -> NodeRegistry:
    return await _persist_firm(db, NodeTypeEnum.HOSPITAL, "hosp")


@pytest_asyncio.fixture
async def de_addiction_center(db: AsyncSession) -> NodeRegistry:
    return await _persist_firm(db, NodeTypeEnum.DE_ADDICTION_CENTER, "dac")


class FakeRequest:
    """Minimal stand-in for fastapi.Request used inside service methods."""
    def __init__(self) -> None:
        self.headers = {"user-agent": "pytest"}

        class _Client:
            host = "127.0.0.1"
        self.client = _Client()


@pytest.fixture
def fake_request() -> FakeRequest:
    return FakeRequest()
