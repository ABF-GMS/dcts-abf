"""Integration coverage for official orders as an alternative drug gate."""
from datetime import date, timedelta

import pytest

from models.enums import MfrFormulationStatusEnum
from models.official_order import OfficialOrder
from schemas.official_orders import OfficialOrderCreateRequest
from services import official_order_service

pytestmark = pytest.mark.asyncio


async def test_active_official_order_covers_only_selected_drug(
    db, cf_agent, seed_drug, cleanup_db,
):
    result = await official_order_service.create(
        db, cf_agent,
        OfficialOrderCreateRequest(
            order_no="ORDER-2026-001",
            issuing_authority="State Drugs Controller",
            expires_at=date.today() + timedelta(days=30),
            doc_s3_key="s3://demo-dcts/orders/order-2026-001.pdf",
            drug_codes=[seed_drug.drug_code],
        ),
    )
    order = await db.get(OfficialOrder, result.order_id)
    order.status = MfrFormulationStatusEnum.ACTIVE
    await db.commit()

    assert await official_order_service.has_active_order_for_drug(
        db, cf_agent.node_id, seed_drug.drug_code,
    )
    assert not await official_order_service.has_active_order_for_drug(
        db, cf_agent.node_id, "NOT-COVERED",
    )


async def test_official_order_must_not_already_be_expired(db, cf_agent, seed_drug, cleanup_db):
    with pytest.raises(ValueError, match="expiry"):
        await official_order_service.create(
            db, cf_agent,
            OfficialOrderCreateRequest(
                order_no="ORDER-EXPIRED", issuing_authority="State Drugs Controller",
                expires_at=date.today(), doc_s3_key="s3://demo-dcts/orders/expired.pdf",
                drug_codes=[seed_drug.drug_code],
            ),
        )
