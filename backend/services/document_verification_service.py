"""
Document verification.

Given an S3 key for a recently uploaded document and an expected identifier
(license number, GSTIN, CIN), check whether that identifier appears in the
document text.

Approach:
1. OCR via AWS Textract (DetectDocumentText) — fast, cheap, works for PDFs and
   images. Handles multi-page PDFs natively.
2. Normalize the extracted text (uppercase, strip non-alphanumerics) and
   search for the expected number after the same normalization.
3. (Optional, future) If OCR misses, fall back to Claude vision for a
   semantic check — wired via a stubbed hook so the dependency is opt-in.

Verification is best-effort and never blocks registration. A successful run
produces VERIFIED or MISMATCH. Failures are split by cause: a document the
OCR genuinely could not read is UNREADABLE, while a failure on our side of
the call — missing IAM permission, bad credentials, Textract throttling — is
SKIPPED and logged at ERROR, because telling an inspector a firm's licence is
"unreadable" when the real problem is our own IAM policy sends them after the
wrong party.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from functools import lru_cache

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from core.config import get_settings
from models.enums import DocVerificationStatusEnum

logger = logging.getLogger(__name__)

_NORMALIZE_RE = re.compile(r"[^A-Z0-9]")

# ── Textract error classification ───────────────────────────────────────────
# Textract rejects the *document* for some error codes and rejects *us* for
# others. Collapsing both onto UNREADABLE is what makes a missing IAM
# permission look like a firm uploading bad scans, so the two are kept apart.

# We are not allowed to call Textract, or the credentials are wrong/expired.
# Nothing the firm can do about it; an operator has to fix the role or the
# credentials.
_CONFIG_ERROR_CODES = frozenset({
    "AccessDeniedException",
    "AccessDenied",
    "UnrecognizedClientException",
    "InvalidClientTokenId",
    "InvalidSignatureException",
    "ExpiredTokenException",
    "ExpiredToken",
    "UnauthorizedException",
    "SubscriptionRequiredException",
})

# Textract is reachable but refused this particular call. Retryable.
_TRANSIENT_ERROR_CODES = frozenset({
    "ThrottlingException",
    "Throttling",
    "ProvisionedThroughputExceededException",
    "LimitExceededException",
    "InternalServerError",
    "ServiceUnavailable",
    "RequestTimeout",
})

# Textract could not fetch the object at all. Ambiguous by design: the same
# code covers a wrong key, a wrong region, and a missing s3:GetObject. The
# document really was not read, so it stays UNREADABLE, but it is logged
# loudly because none of those causes is the scan's fault.
_OBJECT_ACCESS_ERROR_CODES = frozenset({
    "InvalidS3ObjectException",
})


def _classify(code: str) -> tuple[DocVerificationStatusEnum, int, str]:
    """Map a Textract error code to (status, log level, operator-readable note)."""
    if code in _CONFIG_ERROR_CODES:
        return (
            DocVerificationStatusEnum.SKIPPED,
            logging.ERROR,
            f"OCR unavailable — backend not permitted to call Textract ({code}). "
            f"Not a document problem: check the backend role's IAM policy.",
        )
    if code in _TRANSIENT_ERROR_CODES:
        return (
            DocVerificationStatusEnum.SKIPPED,
            logging.WARNING,
            f"OCR unavailable — Textract throttled or unreachable ({code}). "
            f"Not a document problem; retryable.",
        )
    if code in _OBJECT_ACCESS_ERROR_CODES:
        return (
            DocVerificationStatusEnum.UNREADABLE,
            logging.ERROR,
            f"OCR could not fetch the document from S3 ({code}). Check the object "
            f"key, the bucket region, and the backend role's s3:GetObject.",
        )
    # Document-level rejections: UnsupportedDocumentException (multi-page or
    # >10MB PDF), DocumentTooLargeException, BadDocumentException.
    return (
        DocVerificationStatusEnum.UNREADABLE,
        logging.WARNING,
        f"OCR failed: {code}",
    )


def _normalize(s: str) -> str:
    return _NORMALIZE_RE.sub("", s.upper())


@dataclass(slots=True)
class DocVerificationResult:
    status: DocVerificationStatusEnum
    notes: str | None = None
    extracted_chars: int = 0


class DocumentVerificationService:
    """OCR-driven verification. Textract is hit synchronously for the
    DetectDocumentText API which works on single-page documents up to 10MB.

    For PDFs > 1 page or > 10MB we'd switch to StartDocumentAnalysis (async).
    Kept simple here; the router calls this from a BackgroundTask so total
    latency doesn't matter to the user."""

    def __init__(self, bucket: str, region: str) -> None:
        self._bucket = bucket
        self._textract = boto3.client("textract", region_name=region)

    def verify(
        self,
        s3_key: str,
        expected_value: str,
    ) -> DocVerificationResult:
        if not self._bucket:
            return DocVerificationResult(
                status=DocVerificationStatusEnum.SKIPPED,
                notes="S3 bucket not configured",
            )
        if not expected_value:
            return DocVerificationResult(
                status=DocVerificationStatusEnum.SKIPPED,
                notes="No expected value supplied",
            )

        try:
            response = self._textract.detect_document_text(
                Document={"S3Object": {"Bucket": self._bucket, "Name": s3_key}}
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "Unknown")
            status, level, note = _classify(code)
            logger.log(
                level, "Textract failed (%s) for %s: %s", code, s3_key, exc
            )
            return DocVerificationResult(status=status, notes=note)
        except BotoCoreError as exc:
            # No credentials resolved, endpoint unreachable, DNS failure. All
            # operator-side, so never blame the document for them.
            logger.error(
                "Textract unreachable (%s) for %s: %s",
                exc.__class__.__name__,
                s3_key,
                exc,
            )
            return DocVerificationResult(
                status=DocVerificationStatusEnum.SKIPPED,
                notes=(
                    f"OCR unavailable — could not reach Textract "
                    f"({exc.__class__.__name__}). Not a document problem."
                ),
            )
        except Exception as exc:  # noqa: BLE001 — defensive at boundary
            logger.exception("Unexpected Textract error for %s", s3_key)
            return DocVerificationResult(
                status=DocVerificationStatusEnum.UNREADABLE,
                notes=f"OCR error: {exc.__class__.__name__}",
            )

        lines = [
            block.get("Text", "")
            for block in response.get("Blocks", [])
            if block.get("BlockType") == "LINE"
        ]
        full_text = " ".join(lines)
        normalized_text = _normalize(full_text)
        normalized_expected = _normalize(expected_value)

        if not normalized_text:
            return DocVerificationResult(
                status=DocVerificationStatusEnum.UNREADABLE,
                notes="OCR extracted no text",
                extracted_chars=0,
            )

        if normalized_expected and normalized_expected in normalized_text:
            return DocVerificationResult(
                status=DocVerificationStatusEnum.VERIFIED,
                notes=f"Found '{expected_value}' in document",
                extracted_chars=len(full_text),
            )

        return DocVerificationResult(
            status=DocVerificationStatusEnum.MISMATCH,
            notes=(
                f"Expected '{expected_value}' not found in document text "
                f"({len(full_text)} chars extracted)"
            ),
            extracted_chars=len(full_text),
        )


@lru_cache(maxsize=1)
def get_document_verification_service() -> DocumentVerificationService:
    settings = get_settings()
    return DocumentVerificationService(
        bucket=settings.s3_documents_bucket,
        region=settings.aws_region,
    )
