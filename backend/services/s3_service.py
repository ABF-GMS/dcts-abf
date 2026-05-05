import base64
import json
import logging
import mimetypes
import uuid
from datetime import datetime, timedelta, timezone
from functools import lru_cache

import boto3
from botocore.exceptions import ClientError
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

from core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

ALLOWED_CONTENT_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/jpg",
    "image/png",
}


class S3Service:
    def __init__(self) -> None:
        self._client = boto3.client("s3", region_name=settings.aws_region)
        self._bucket = settings.s3_documents_bucket

    # ── Presigned upload (browser → S3) ──────────────────────────────────────

    def generate_presigned_upload_url(
        self,
        doc_type: str,
        filename: str,
        content_type: str,
    ) -> tuple[str, str]:
        if content_type not in ALLOWED_CONTENT_TYPES:
            raise ValueError(
                f"Unsupported file type. Allowed: {', '.join(ALLOWED_CONTENT_TYPES)}"
            )

        ext = mimetypes.guess_extension(content_type) or ".bin"
        if ext == ".jpeg":
            ext = ".jpg"

        s3_key = f"documents/{doc_type}/{uuid.uuid4().hex}{ext}"

        try:
            upload_url = self._client.generate_presigned_url(
                "put_object",
                Params={
                    "Bucket": self._bucket,
                    "Key": s3_key,
                    "ContentType": content_type,
                    # ContentLength intentionally omitted — browsers control that
                    # header and cannot set it explicitly; including it causes 403.
                },
                ExpiresIn=900,
                HttpMethod="PUT",
            )
        except ClientError as exc:
            logger.exception("Failed to generate presigned upload URL")
            raise RuntimeError("Could not generate upload URL") from exc

        return upload_url, s3_key

    # ── CloudFront signed URL (document viewing) ──────────────────────────────

    def generate_cloudfront_view_url(self, s3_key: str, expires_in: int = 300) -> str:
        """
        Generate a CloudFront signed URL so the browser can view a private document.
        expires_in: seconds until the URL expires (default 5 min).
        """
        if not settings.cloudfront_domain or not settings.cloudfront_key_pair_id or not settings.cloudfront_private_key:
            raise RuntimeError("CloudFront is not configured")

        url = f"https://{settings.cloudfront_domain}/{s3_key}"
        expire_time = int((datetime.now(timezone.utc) + timedelta(seconds=expires_in)).timestamp())

        policy = json.dumps({
            "Statement": [{
                "Resource": url,
                "Condition": {"DateLessThan": {"AWS:EpochTime": expire_time}},
            }]
        }, separators=(",", ":"))

        # Load the RSA private key (PEM, with literal \n escaped in .env)
        pem = settings.cloudfront_private_key.replace("\\n", "\n")
        private_key = serialization.load_pem_private_key(pem.encode(), password=None)

        # Sign the policy with RSA-SHA1 (CloudFront requirement)
        signature = private_key.sign(policy.encode(), padding.PKCS1v15(), hashes.SHA1())  # noqa: S303

        def _cf_b64(data: bytes) -> str:
            return base64.b64encode(data).decode().replace("+", "-").replace("=", "_").replace("/", "~")

        return (
            f"{url}"
            f"?Policy={_cf_b64(policy.encode())}"
            f"&Signature={_cf_b64(signature)}"
            f"&Key-Pair-Id={settings.cloudfront_key_pair_id}"
        )

    # ── Helpers ───────────────────────────────────────────────────────────────

    def key_exists(self, s3_key: str) -> bool:
        try:
            self._client.head_object(Bucket=self._bucket, Key=s3_key)
            return True
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "404":
                return False
            raise


@lru_cache(maxsize=1)
def get_s3_service() -> S3Service:
    return S3Service()
