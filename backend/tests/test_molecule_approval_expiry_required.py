from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from schemas.manufacturer_formulations import (
    MoleculeApprovalCreateRequest,
    MoleculeApprovalReuploadRequest,
)


def test_molecule_approval_expiry_is_required():
    with pytest.raises(ValidationError):
        MoleculeApprovalCreateRequest(
            drug_code="MOL-001",
            doc_s3_key="s3://demo/approval.pdf",
        )

    with pytest.raises(ValidationError):
        MoleculeApprovalReuploadRequest(doc_s3_key="s3://demo/approval.pdf")


def test_molecule_approval_expiry_accepts_a_future_date():
    expiry = date.today() + timedelta(days=30)
    request = MoleculeApprovalCreateRequest(
        drug_code="MOL-001",
        doc_s3_key="s3://demo/approval.pdf",
        doc_expires_at=expiry,
    )

    assert request.doc_expires_at == expiry
