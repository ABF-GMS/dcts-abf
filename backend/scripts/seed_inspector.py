"""
Seed one Inspector user into Cognito + node_registry.

Usage (from backend/ dir):
    uv run python scripts/seed_inspector.py \
        --email inspector@dcts.punjab.gov.in \
        --password "Inspector@2025" \
        --name "Ranjit Singh"

Run once per environment. Safe to re-run — resets the Cognito password to the
supplied one each time; reuses the existing DB row instead of duplicating it.
"""
import argparse
import asyncio
import sys
from datetime import UTC, datetime, date

import boto3
import ulid
from botocore.exceptions import ClientError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, ".")   # ensure backend/ is on path when run from backend/

from core.config import get_settings
from models.enums import NodeStatusEnum, NodeTypeEnum
from models.geography_district import GeographyDistrict
from models.inspector_district import InspectorDistrict
from models.node_registry import NodeRegistry


async def _ensure_district_link(
    db: AsyncSession, *, inspector_node_id: str, district_id: str
) -> None:
    """Idempotently pin an inspector to a district. Each district may be held
    by at most one inspector (PK on district_id); collisions are reported."""
    existing = (await db.execute(
        select(InspectorDistrict).where(InspectorDistrict.district_id == district_id)
    )).scalar_one_or_none()
    if existing is None:
        db.add(InspectorDistrict(
            district_id=district_id,
            inspector_node_id=inspector_node_id,
        ))
        await db.flush()
        print(f"✓ inspector_district row linked: district={district_id}")
        return
    if existing.inspector_node_id == inspector_node_id:
        return  # already correct
    print(
        f"⚠ District {district_id} is currently held by a different inspector "
        f"({existing.inspector_node_id}). Skipping link — reassign via admin UI."
    )


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Seed an Inspector account")
    p.add_argument("--email",    required=True)
    p.add_argument("--password", required=True)
    p.add_argument("--name",     default="Drug Inspector")
    return p.parse_args()


async def seed(email: str, password: str, name: str) -> None:
    s = get_settings()
    cognito = boto3.client("cognito-idp", region_name=s.aws_region)

    # ── Cognito ────────────────────────────────────────────────────────────────
    cognito_sub: str | None = None
    try:
        resp = cognito.admin_create_user(
            UserPoolId=s.cognito_user_pool_id,
            Username=email,
            TemporaryPassword=password + "_tmp",
            MessageAction="SUPPRESS",
            UserAttributes=[
                {"Name": "email",          "Value": email},
                {"Name": "email_verified", "Value": "true"},
                {"Name": "custom:node_type", "Value": NodeTypeEnum.INSPECTOR.value},
            ],
        )
        cognito.admin_set_user_password(
            UserPoolId=s.cognito_user_pool_id,
            Username=email,
            Password=password,
            Permanent=True,
        )
        cognito_sub = next(
            a["Value"] for a in resp["User"]["Attributes"] if a["Name"] == "sub"
        )
        print(f"✓ Cognito user created: {email}")
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "UsernameExistsException":
            # Fetch existing sub + reset the password so the seeder-supplied
            # one is always usable (handy when the same Cognito pool serves
            # multiple envs).
            resp = cognito.admin_get_user(
                UserPoolId=s.cognito_user_pool_id, Username=email
            )
            cognito_sub = next(
                a["Value"] for a in resp["UserAttributes"] if a["Name"] == "sub"
            )
            cognito.admin_set_user_password(
                UserPoolId=s.cognito_user_pool_id,
                Username=email,
                Password=password,
                Permanent=True,
            )
            print(f"⚠ Cognito user already exists, sub={cognito_sub} (password reset)")
        else:
            raise

    # ── Database ───────────────────────────────────────────────────────────────
    engine = create_async_engine(s.database_url)
    Session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with Session() as db:
        existing = (await db.execute(
            select(NodeRegistry).where(NodeRegistry.contact_email == email)
        )).scalar_one_or_none()

        if existing:
            # Ensure cognito_sub is linked
            if not existing.cognito_sub:
                existing.cognito_sub = cognito_sub
                await db.commit()
            print(f"⚠ Inspector DB row already exists: {existing.node_id}")
            # Make sure the multi-district join row exists for this inspector's
            # primary district. Without this, all district-scoped gates return
            # empty for upgraded environments where the inspector predates the
            # join-table migration's backfill (or was created by an older script).
            await _ensure_district_link(
                db,
                inspector_node_id=existing.node_id,
                district_id=existing.district_id,
            )
        else:
            # district_id is NOT NULL since the Phase-1 FK migration.
            ludhiana = (await db.execute(
                select(GeographyDistrict)
                .where(GeographyDistrict.state == "Punjab")
                .where(GeographyDistrict.name == "Ludhiana")
                .limit(1)
            )).scalar_one_or_none()
            if not ludhiana:
                print("✗ geography_district row for Ludhiana not found. Run alembic upgrade head first.")
                sys.exit(1)
            node_id = str(ulid.new())
            node = NodeRegistry(
                node_id=node_id,
                node_type=NodeTypeEnum.INSPECTOR,
                status=NodeStatusEnum.APPROVED,
                cognito_sub=cognito_sub,
                license_no=f"INSP-{node_id[-6:]}",   # placeholder — inspectors have staff IDs
                license_authority="Punjab State Drug Controller",
                license_validity=date(2099, 12, 31),
                gstin="00AAAAA0000A1Z5",              # placeholder
                trade_name="Punjab State Drugs Controller",
                legal_name="Punjab State Drugs Controller",
                address="Office of the State Drug Controller, Punjab",
                district="Ludhiana",
                district_id=ludhiana.district_id,
                state="Punjab",
                pincode="141001",
                contact_name=name,
                contact_phone="9988000000",
                contact_email=email,
                approved_at=datetime.now(UTC),
            )
            db.add(node)
            await db.flush()
            # Pin the inspector to their primary district in the multi-district
            # join table. Every district gate (firms, renewals, destruction,
            # molecule approvals) reads from this table — without it the
            # inspector's dashboard would be empty.
            await _ensure_district_link(
                db,
                inspector_node_id=node_id,
                district_id=ludhiana.district_id,
            )
            await db.commit()
            print(f"✓ Inspector DB row created: node_id={node_id}")

    await engine.dispose()
    print(f"\nDone. Inspector can sign in at /sign-in with:\n  Email:    {email}\n  Password: {password}")


if __name__ == "__main__":
    args = parse_args()
    asyncio.run(seed(email=args.email, password=args.password, name=args.name))
