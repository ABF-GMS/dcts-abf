"""
Document access scoping for inspectors.

An inspector may open a document only when it belongs to a firm in a district
they are assigned to. Without this, a signed CloudFront URL could be minted for
any S3 key in the bucket.

Keys are matched against the places a firm's documents are recorded, rather
than parsed out of the key itself: the key layout (`documents/<type>/<uuid>`)
carries no owner, so ownership has to come from the database.
"""
from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from models.customer_sale import CustomerSale
from models.firm_license import FirmLicense
from models.firm_premise_photo import FirmPremisePhoto
from models.firm_drug_authorization import FirmDrugAuthorization
from models.license_renewal import LicenseRenewalRequest
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from models.node_registry import NodeRegistry
from models.official_order import OfficialOrder
from models.stock_destruction import StockDestruction
from models.transaction_log import TransactionLog
from services.inspector_districts import get_inspector_district_ids


def _forbidden() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            "code": "OUT_OF_DISTRICT",
            "message": "This document belongs to a firm outside the districts you are assigned to.",
        },
    )


async def assert_document_in_inspector_scope(
    db: AsyncSession, inspector: NodeRegistry, key: str,
) -> None:
    """Raise 403 unless `key` belongs to a firm in the inspector's districts."""
    covered = await get_inspector_district_ids(db, inspector.node_id)
    if not covered:
        raise _forbidden()

    # Each entry: a select() of the owning node_id for rows carrying this key.
    owners = (
        select(NodeRegistry.node_id).where(
            or_(
                NodeRegistry.drug_license_doc == key,
                NodeRegistry.gst_cert_doc == key,
                NodeRegistry.cin_doc_s3_key == key,
            ),
        ),
        select(FirmLicense.node_id).where(FirmLicense.doc_s3_key == key),
        select(FirmPremisePhoto.node_id).where(FirmPremisePhoto.s3_key == key),
        select(FirmDrugAuthorization.node_id).where(FirmDrugAuthorization.doc_s3_key == key),
        select(OfficialOrder.node_id).where(OfficialOrder.doc_s3_key == key),
        select(StockDestruction.node_id).where(StockDestruction.doc_s3_key == key),
        select(CustomerSale.retailer_node_id).where(CustomerSale.prescription_doc_s3_key == key),
        select(ManufacturerMoleculeApproval.mfr_node_id).where(
            ManufacturerMoleculeApproval.doc_s3_key == key
        ),
        select(LicenseRenewalRequest.node_id).where(
            or_(
                LicenseRenewalRequest.new_doc_s3_key == key,
                LicenseRenewalRequest.old_doc_s3_key == key,
            )
        ),
    )

    owner_ids: set[str] = set()
    for stmt in owners:
        owner_ids.update(nid for nid in (await db.execute(stmt)).scalars().all() if nid)

    # Transaction documents belong to both ends of the movement.
    txn_rows = (await db.execute(
        select(TransactionLog.from_node_id, TransactionLog.to_node_id).where(
            or_(
                TransactionLog.invoice_doc_s3_key == key,
                TransactionLog.eway_bill_s3_key == key,
                TransactionLog.payment_proof_s3_key == key,
                TransactionLog.cheque_image_s3_key == key,
            )
        )
    )).all()
    for row in txn_rows:
        owner_ids.update(nid for nid in row if nid)

    if not owner_ids:
        # An unknown key is refused rather than signed blindly.
        raise _forbidden()

    in_scope = await db.scalar(
        select(NodeRegistry.node_id)
        .where(
            NodeRegistry.node_id.in_(owner_ids),
            NodeRegistry.district_id.in_(covered),
        )
        .limit(1)
    )
    if in_scope is None:
        raise _forbidden()
