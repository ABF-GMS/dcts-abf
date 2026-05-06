"""
GSTIN verification against the GST government portal (or a third-party GSP).

Strategy:
- The official MCA/GST Common Portal API (api.gst.gov.in) is gated behind GSP
  (GST Suvidha Provider) authentication, which requires empanelment.
- For dev/testing we support a configurable upstream — set
  GSTIN_VERIFY_URL to a working endpoint (e.g. a third-party such as
  Masters India / RapidAPI / KnowYourGST).
- If GSTIN_VERIFY_URL is empty, the service short-circuits and reports
  status=UNAVAILABLE so registration is never blocked by missing config.

The result is always advisory — we record it on the firm row and surface
it to inspectors during approval. We never reject a registration purely
on a verification miss; the inspector decides.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from functools import lru_cache

import httpx

from core.config import get_settings
from models.enums import GstinVerificationStatusEnum

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class GstinVerificationResult:
    status: GstinVerificationStatusEnum
    legal_name: str | None = None
    trade_name: str | None = None
    notes: str | None = None


def _normalize(name: str | None) -> str:
    if not name:
        return ""
    # Strip common entity suffixes and punctuation, fold whitespace
    cleaned = re.sub(
        r"\b(private|pvt|public|limited|ltd|llp|company|co|inc|corp|corporation|m/s)\b",
        "",
        name.lower(),
    )
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned)
    return " ".join(cleaned.split())


def _names_match(declared: str, registered: str | None) -> bool:
    a = _normalize(declared)
    b = _normalize(registered)
    if not a or not b:
        return False
    # Tolerant match: each side a substring of the other after normalization
    return a in b or b in a


class GstinService:
    def __init__(self, base_url: str, api_key: str | None, timeout: float = 6.0) -> None:
        self._base_url = base_url.rstrip("/") if base_url else ""
        self._api_key = api_key
        self._timeout = timeout

    async def verify(
        self,
        gstin: str,
        declared_legal_name: str,
    ) -> GstinVerificationResult:
        if not self._base_url:
            logger.info("GSTIN verification skipped: GSTIN_VERIFY_URL not configured")
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.UNAVAILABLE,
                notes="Upstream GSTIN verification service not configured",
            )

        headers = {"Accept": "application/json"}
        if self._api_key:
            headers["x-api-key"] = self._api_key

        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                resp = await client.get(
                    f"{self._base_url}/{gstin}",
                    headers=headers,
                )
        except (httpx.HTTPError, httpx.TimeoutException) as exc:
            logger.warning("GSTIN verify upstream error: %s", exc)
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.UNAVAILABLE,
                notes=f"Upstream error: {exc.__class__.__name__}",
            )

        if resp.status_code == 404:
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.NOT_FOUND,
                notes="GSTIN not found on government portal",
            )
        if resp.status_code >= 500:
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.UNAVAILABLE,
                notes=f"Upstream returned HTTP {resp.status_code}",
            )
        if resp.status_code != 200:
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.UNAVAILABLE,
                notes=f"Unexpected upstream status: {resp.status_code}",
            )

        try:
            payload = resp.json()
        except ValueError:
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.UNAVAILABLE,
                notes="Upstream returned non-JSON response",
            )

        # Common-shape response — adjust mapping if your provider differs.
        legal_name = payload.get("lgnm") or payload.get("legal_name")
        trade_name = payload.get("tradeNam") or payload.get("trade_name")
        registration_status = (
            payload.get("sts") or payload.get("status") or ""
        ).lower()

        if registration_status and registration_status not in {"active", "provisional"}:
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.INACTIVE,
                legal_name=legal_name,
                trade_name=trade_name,
                notes=f"GSTIN status on portal: {registration_status}",
            )

        if _names_match(declared_legal_name, legal_name) or _names_match(
            declared_legal_name, trade_name
        ):
            return GstinVerificationResult(
                status=GstinVerificationStatusEnum.VERIFIED,
                legal_name=legal_name,
                trade_name=trade_name,
                notes="GSTIN active and name matches",
            )

        return GstinVerificationResult(
            status=GstinVerificationStatusEnum.MISMATCH,
            legal_name=legal_name,
            trade_name=trade_name,
            notes=(
                f"GSTIN active but registered as '{legal_name or trade_name}', "
                f"firm declared '{declared_legal_name}'"
            ),
        )


@lru_cache(maxsize=1)
def get_gstin_service() -> GstinService:
    settings = get_settings()
    return GstinService(
        base_url=getattr(settings, "gstin_verify_url", "") or "",
        api_key=getattr(settings, "gstin_verify_api_key", "") or None,
    )
