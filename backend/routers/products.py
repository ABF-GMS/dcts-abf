"""
Public read of the 21 notified molecules.

The list is required at sign-up (manufacturers picking which molecules
they make), which happens before the firm has any credentials — so this
endpoint is intentionally unauthenticated. The molecules are
government-published; nothing sensitive here.
"""
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from models.product_master import ProductMaster
from schemas.common import ApiResponse

router = APIRouter(prefix="/products", tags=["Products"])


@router.get(
    "",
    response_model=ApiResponse[list[dict]],
    summary="List the 21 notified molecules (public — usable at sign-up)",
)
async def list_products_public(db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(select(ProductMaster).order_by(ProductMaster.generic_name))
    ).scalars().all()
    return ApiResponse.ok([
        {
            "drug_code": p.drug_code,
            "generic_name": p.generic_name,
            "brand_name": p.brand_name,
            "pack_size": p.pack_size,
            "schedule_class": p.schedule_class.value,
        }
        for p in rows
    ])
