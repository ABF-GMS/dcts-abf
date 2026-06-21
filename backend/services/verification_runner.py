"""
Coordinates async verification of a freshly-registered firm.

Runs out-of-band (FastAPI BackgroundTasks) so the registration response
returns quickly. Each step writes its result back to node_registry /
firm_licenses; nothing here can block or fail the registration itself.
"""
from __future__ import annotations

import asyncio
import logging

from sqlalchemy import select

from core.database import AsyncSessionLocal
from models.enums import DocVerificationStatusEnum, GstinVerificationStatusEnum
from models.firm_license import FirmLicense
from models.node_registry import NodeRegistry
from services.document_verification_service import (
    DocumentVerificationService,
    get_document_verification_service,
)
from services.gstin_service import GstinService, get_gstin_service

logger = logging.getLogger(__name__)


async def run_verifications(node_id: str) -> None:
    """Entrypoint used as a FastAPI BackgroundTask.

    Loads the firm row, runs GSTIN + document checks, then persists results.
    Errors are logged and swallowed — verification is best-effort.
    """
    try:
        async with AsyncSessionLocal() as db:
            result = await db.execute(
                select(NodeRegistry).where(NodeRegistry.node_id == node_id)
            )
            node = result.scalar_one_or_none()
            if not node:
                logger.warning("Verification: firm %s not found", node_id)
                return

            gstin_svc = get_gstin_service()
            doc_svc = get_document_verification_service()

            await _verify_gstin(db, node, gstin_svc)
            await _verify_documents(db, node, doc_svc)
            await _verify_additional_licenses(db, node_id, doc_svc)

            await db.commit()
    except Exception:  # noqa: BLE001 — last-resort swallow, never re-raise
        logger.exception("Background verification crashed for node %s", node_id)


async def _verify_gstin(
    db, node: NodeRegistry, svc: GstinService
) -> None:
    # GST-exempt healthcare establishments register without a GSTIN — nothing
    # to verify, so mark it SKIPPED rather than leaving it PENDING forever.
    if not node.gstin:
        node.gstin_verification_status = GstinVerificationStatusEnum.UNAVAILABLE
        node.gstin_verification_notes = "No GSTIN supplied (GST-exempt establishment)"
        db.add(node)
        return
    result = await svc.verify(gstin=node.gstin, declared_legal_name=node.legal_name)
    node.gstin_verification_status = result.status
    node.gstin_verification_notes = result.notes
    db.add(node)


async def _verify_documents(
    db,
    node: NodeRegistry,
    svc: DocumentVerificationService,
) -> None:
    if node.drug_license_doc:
        # Textract is sync (boto3); push it off the event loop.
        res = await asyncio.to_thread(
            svc.verify, node.drug_license_doc, node.license_no
        )
        node.drug_license_verification_status = res.status
    if node.gst_cert_doc:
        res = await asyncio.to_thread(svc.verify, node.gst_cert_doc, node.gstin)
        node.gst_cert_verification_status = res.status
    db.add(node)


async def _verify_additional_licenses(
    db,
    node_id: str,
    svc: DocumentVerificationService,
) -> None:
    rows = (
        await db.execute(
            select(FirmLicense).where(FirmLicense.node_id == node_id)
        )
    ).scalars().all()

    for row in rows:
        res = await asyncio.to_thread(svc.verify, row.doc_s3_key, row.license_no)
        row.verification_status = res.status
        row.verification_notes = res.notes
        db.add(row)
