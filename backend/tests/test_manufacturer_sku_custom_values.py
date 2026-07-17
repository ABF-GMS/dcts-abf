from datetime import date, timedelta
from decimal import Decimal

import pytest
import ulid
from pydantic import ValidationError

from models.enums import MfrFormulationStatusEnum
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from schemas.manufacturer_formulations import SkuCreateRequest
from services.manufacturer_formulation_service import active_sku_options_for_mfr, sku_add


pytestmark = pytest.mark.asyncio


async def _active_approval(db, manufacturer, drug_code: str) -> ManufacturerMoleculeApproval:
    approval = ManufacturerMoleculeApproval(
        approval_id=str(ulid.new()),
        mfr_node_id=manufacturer.node_id,
        drug_code=drug_code,
        doc_s3_key="s3://demo-dcts/approval.pdf",
        doc_expires_at=date.today() + timedelta(days=365),
        status=MfrFormulationStatusEnum.ACTIVE,
    )
    db.add(approval)
    await db.commit()
    await db.refresh(approval)
    return approval


async def test_custom_dosage_and_strength_unit_are_saved(
    db, manufacturer, seed_drug
):
    approval = await _active_approval(db, manufacturer, seed_drug.drug_code)

    sku = await sku_add(
        db,
        manufacturer,
        approval.approval_id,
        SkuCreateRequest(
            dosage_form="Sachet",
            strength_value=Decimal("2.5"),
            strength_unit="Units/ml",
        ),
    )
    await db.commit()

    assert sku.dosage_form == "Sachet"
    assert sku.strength_unit == "Units/ml"

    active = await active_sku_options_for_mfr(db, manufacturer)
    option = next(item for item in active.items if item.sku_id == sku.sku_id)
    assert option.dosage_form == "Sachet"
    assert option.strength_unit == "Units/ml"
    assert "2.5 Units/ml Sachet" in option.label


def test_blank_custom_sku_values_are_rejected():
    with pytest.raises(ValidationError):
        SkuCreateRequest(
            dosage_form="   ",
            strength_value=Decimal("1"),
            strength_unit="MG",
        )

    with pytest.raises(ValidationError):
        SkuCreateRequest(
            dosage_form="TABLET",
            strength_value=Decimal("1"),
            strength_unit="   ",
        )
