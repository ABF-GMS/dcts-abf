"""
One-shot admin seeder.

Usage:
    cd backend
    ADMIN_EMAIL=admin@dcts.gov.in \
    ADMIN_PASSWORD=SecurePass123! \
    ADMIN_NAME="System Administrator" \
    python seed_admin.py

Reads .env automatically. Re-running is safe — exits early if an ADMIN already exists.
"""
import asyncio
import os
import sys

import ulid
from dotenv import load_dotenv

load_dotenv()

# Resolve config before importing SQLAlchemy machinery
from core.config import get_settings  # noqa: E402

settings = get_settings()


async def main() -> None:
    email    = os.environ.get("ADMIN_EMAIL", "").strip()
    password = os.environ.get("ADMIN_PASSWORD", "").strip()
    name     = os.environ.get("ADMIN_NAME", "System Administrator").strip()

    if not email or not password:
        print("ERROR: Set ADMIN_EMAIL and ADMIN_PASSWORD env vars before running.")
        sys.exit(1)

    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
    from sqlalchemy.orm import sessionmaker

    import models  # noqa: F401 — registers all ORM relationships before any query
    from models.enums import NodeStatusEnum, NodeTypeEnum
    from models.geography_district import GeographyDistrict
    from models.node_registry import NodeRegistry
    from services.cognito_service import get_cognito_service
    from services.firm_service import generate_temp_password

    engine = create_async_engine(settings.database_url, echo=False)
    async_session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with async_session() as db:
        existing = (await db.execute(
            select(NodeRegistry).where(NodeRegistry.node_type == NodeTypeEnum.ADMIN)
        )).scalar_one_or_none()

        if existing:
            print(f"Admin already exists: {existing.contact_email} (node_id={existing.node_id})")
            print("Seeder aborted — re-run only needed if you want a second admin (not recommended).")
            return

        # district_id is NOT NULL since the Phase-1 FK migration. Admin sits in
        # Ludhiana (any valid Punjab district works — admin scope is state-wide).
        admin_district = (await db.execute(
            select(GeographyDistrict)
            .where(GeographyDistrict.state == "Punjab")
            .where(GeographyDistrict.name == "Ludhiana")
            .limit(1)
        )).scalar_one_or_none()
        if not admin_district:
            print("ERROR: geography_district row for Ludhiana not found. Run alembic upgrade head first.")
            sys.exit(1)

        node_id = str(ulid.new())

        # Create Cognito user
        cognito = get_cognito_service()
        temp = generate_temp_password()
        try:
            cognito_sub = cognito.admin_create_user(
                email=email,
                node_id=node_id,
                node_type=NodeTypeEnum.ADMIN.value,
                temp_password=temp,
            )
            cognito.admin_set_permanent_password(email=email, password=password)
        except ValueError as exc:
            print(f"Cognito error: {exc}")
            print("Tip: if the user already exists in Cognito, delete it manually or use a different email.")
            sys.exit(1)

        node = NodeRegistry(
            node_id=node_id,
            ufid=None,
            node_type=NodeTypeEnum.ADMIN,
            status=NodeStatusEnum.APPROVED,
            cognito_sub=cognito_sub,
            license_no=f"ADMIN-{node_id[:8]}",
            license_authority="DCTS System",
            license_validity=__import__("datetime").date(2099, 12, 31),
            cin=None,
            gstin="00AAAAA0000A1Z5",
            trade_name="DCTS Administration",
            legal_name=name,
            address="Punjab State Drugs Controller Office",
            district="Ludhiana",
            district_id=admin_district.district_id,
            state="Punjab",
            pincode="141001",
            police_station=None,
            contact_name=name,
            contact_phone="9999999999",
            contact_email=email,
            drug_license_doc=None,
            gst_cert_doc=None,
        )
        db.add(node)
        await db.commit()
        await db.refresh(node)

    print()
    print("=" * 50)
    print("  Admin created successfully")
    print("=" * 50)
    print(f"  Email   : {email}")
    print(f"  Password: {password}")
    print(f"  node_id : {node_id}")
    print(f"  Login at: /sign-in  (then redirects to /admin)")
    print("=" * 50)
    print()


if __name__ == "__main__":
    asyncio.run(main())
