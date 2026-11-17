"""
Renewing a molecule approval whose document has lapsed.

The bug these pin down was a deadlock. Dispatch is gated on the document's
date, but re-upload used to be gated on the *status* — and the status only
becomes EXPIRED when a sweep runs. Between the document lapsing and the sweep
reaching it, a manufacturer could neither produce the molecule nor renew the
paperwork that would let them.

Both halves are covered here: the renewal path no longer waits for the sweep,
and the sweep still does its own job of transitioning the row and telling the
manufacturer.
"""
from datetime import date, timedelta

import pytest
import ulid

from models.enums import MfrFormulationStatusEnum
from models.manufacturer_molecule_approval import ManufacturerMoleculeApproval
from schemas.manufacturer_formulations import MoleculeApprovalReuploadRequest
from services import manufacturer_formulation_service as svc

pytestmark = pytest.mark.asyncio

FUTURE = date.today() + timedelta(days=365)


async def _approval(db, mfr, *, expires: date, status=MfrFormulationStatusEnum.ACTIVE):
    row = ManufacturerMoleculeApproval(
        approval_id=str(ulid.new()),
        mfr_node_id=mfr.node_id,
        drug_code="MOL-001",
        doc_s3_key="s3://demo-dcts/approval.pdf",
        doc_expires_at=expires,
        status=status,
    )
    db.add(row)
    await db.commit()
    return row


def _reupload(**overrides):
    body = dict(doc_s3_key="s3://demo-dcts/renewed.pdf", doc_expires_at=FUTURE)
    body.update(overrides)
    return MoleculeApprovalReuploadRequest(**body)


# ── The deadlock ─────────────────────────────────────────────────────────────

async def test_an_active_approval_with_a_lapsed_document_can_be_renewed(
    db, manufacturer, seed_drug,
):
    """The case that used to be stuck: the sweep has not run, so the status
    still reads ACTIVE, but the document expired two months ago."""
    row = await _approval(db, manufacturer, expires=date.today() - timedelta(days=66))

    result = await svc.approval_reupload(db, manufacturer, row.approval_id, _reupload())

    assert result.status is MfrFormulationStatusEnum.PENDING
    assert result.doc_expires_at == FUTURE


async def test_renewal_sends_the_approval_back_for_review(db, manufacturer, seed_drug):
    """A fresh document is not self-approving — an inspector sees it again."""
    row = await _approval(db, manufacturer, expires=date.today() - timedelta(days=1))

    result = await svc.approval_reupload(db, manufacturer, row.approval_id, _reupload())

    assert result.status is MfrFormulationStatusEnum.PENDING
    assert result.reviewed_at is None
    assert result.reviewed_by is None
    assert result.review_notes is None


async def test_a_live_approval_still_cannot_be_re_uploaded(db, manufacturer, seed_drug):
    """Renewal is for lapsed or rejected paperwork, not a way to swap the
    document on an approval an inspector has already passed."""
    row = await _approval(db, manufacturer, expires=date.today() + timedelta(days=30))

    with pytest.raises(ValueError) as exc:
        await svc.approval_reupload(db, manufacturer, row.approval_id, _reupload())

    assert "document has expired" in str(exc.value)


async def test_a_rejected_approval_is_renewable_whatever_its_date(
    db, manufacturer, seed_drug,
):
    row = await _approval(
        db, manufacturer,
        expires=date.today() + timedelta(days=200),
        status=MfrFormulationStatusEnum.REJECTED,
    )

    result = await svc.approval_reupload(db, manufacturer, row.approval_id, _reupload())

    assert result.status is MfrFormulationStatusEnum.PENDING


async def test_renewing_someone_elses_approval_is_refused(
    db, manufacturer, retailer, seed_drug,
):
    row = await _approval(db, manufacturer, expires=date.today() - timedelta(days=5))

    with pytest.raises(PermissionError):
        await svc.approval_reupload(db, retailer, row.approval_id, _reupload())


async def test_the_replacement_document_must_not_already_be_expired(
    db, manufacturer, seed_drug,
):
    row = await _approval(db, manufacturer, expires=date.today() - timedelta(days=5))

    with pytest.raises(ValueError) as exc:
        await svc.approval_reupload(
            db, manufacturer, row.approval_id,
            _reupload(doc_expires_at=date.today() - timedelta(days=1)),
        )

    assert "future" in str(exc.value)


# ── What the UI is told ──────────────────────────────────────────────────────

async def test_a_lapsed_approval_is_reported_as_expired_even_while_active(
    db, manufacturer, seed_drug,
):
    """The badge reads off this flag, so it stops saying Active the day the
    document runs out rather than whenever the sweep next runs."""
    await _approval(db, manufacturer, expires=date.today() - timedelta(days=1))

    listing = await svc.approval_list(db, manufacturer)

    assert listing.items[0].status is MfrFormulationStatusEnum.ACTIVE
    assert listing.items[0].doc_expired is True


async def test_a_live_approval_is_not_flagged_as_expired(db, manufacturer, seed_drug):
    await _approval(db, manufacturer, expires=date.today() + timedelta(days=1))

    listing = await svc.approval_list(db, manufacturer)

    assert listing.items[0].doc_expired is False


async def test_the_day_it_expires_is_still_valid(db, manufacturer, seed_drug):
    """Expiry is end-of-day: a document valid *until* today is valid today."""
    await _approval(db, manufacturer, expires=date.today())

    listing = await svc.approval_list(db, manufacturer)

    assert listing.items[0].doc_expired is False


# ── The sweep ────────────────────────────────────────────────────────────────

async def test_the_sweep_transitions_a_lapsed_approval(db, manufacturer, seed_drug):
    row = await _approval(db, manufacturer, expires=date.today() - timedelta(days=3))

    assert await svc.sweep_expired_approvals(db) == 1

    await db.refresh(row)
    assert row.status is MfrFormulationStatusEnum.EXPIRED


async def test_the_sweep_leaves_live_approvals_alone(db, manufacturer, seed_drug):
    row = await _approval(db, manufacturer, expires=date.today() + timedelta(days=3))

    assert await svc.sweep_expired_approvals(db) == 0

    await db.refresh(row)
    assert row.status is MfrFormulationStatusEnum.ACTIVE


async def test_the_sweep_is_safe_to_run_twice(db, manufacturer, seed_drug):
    """It is meant to be a nightly job and a button an admin can double-click."""
    await _approval(db, manufacturer, expires=date.today() - timedelta(days=3))

    assert await svc.sweep_expired_approvals(db) == 1
    assert await svc.sweep_expired_approvals(db) == 0
