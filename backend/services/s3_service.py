"""
S3 service — presigned upload URLs and document access.

The registration flow works like this:
  1. Frontend calls POST /v1/firms/documents/upload-url  →  gets a presigned PUT URL + S3 key
  2. Frontend PUTs the file directly to S3 (no server in the middle)
  3. Frontend passes the S3 key in FirmRegisterRequest.drug_license_doc / gst_cert_doc
  4. Inspector accesses documents via CloudFront signed URLs (Phase 1b)
"""
import logging
import mimetypes
import uuid
from functools import lru_cache

import boto3
from botocore.exceptions import ClientError

from core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

ALLOWED_CONTENT_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/jpg",
    "image/png",
}

MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024   # 10 MB


class S3Service:
    def __init__(self) -> None:
        self._client = boto3.client("s3", region_name=settings.aws_region)
        self._bucket = settings.s3_documents_bucket

    def generate_presigned_upload_url(
        self,
        doc_type: str,          # "drug_license" | "gst_cert"
        filename: str,
        content_type: str,
    ) -> tuple[str, str]:
        """
        Generate a presigned PUT URL for direct browser → S3 upload.

        Returns (upload_url, s3_key).
        The S3 key follows the path: documents/{doc_type}/{uuid}.{ext}
        """
        if content_type not in ALLOWED_CONTENT_TYPES:
            raise ValueError(
                f"Unsupported file type. Allowed: {', '.join(ALLOWED_CONTENT_TYPES)}"
            )

        ext = mimetypes.guess_extension(content_type) or ".bin"
        # Normalise .jpeg → .jpg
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
                    "ContentLength": MAX_FILE_SIZE_BYTES,
                },
                ExpiresIn=900,   # 15 minutes — plenty of time to upload
                HttpMethod="PUT",
            )
        except ClientError as exc:
            logger.exception("Failed to generate presigned URL")
            raise RuntimeError("Could not generate upload URL") from exc

        return upload_url, s3_key

    def key_exists(self, s3_key: str) -> bool:
        """Check whether an S3 object exists (used to validate doc keys on registration)."""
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
