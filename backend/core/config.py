from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── App ──────────────────────────────────────────────────
    app_env: str = "dev"
    debug: bool = False
    api_v1_prefix: str = "/v1"

    # ── Database ─────────────────────────────────────────────
    # Format: postgresql+asyncpg://user:pass@host:port/dbname
    database_url: str = "postgresql+asyncpg://dcts:dcts@localhost:5432/dcts"

    # ── AWS ──────────────────────────────────────────────────
    aws_region: str = "ap-south-1"

    # ── Cognito ──────────────────────────────────────────────
    # These are populated after `terraform apply` and stored in .env
    cognito_user_pool_id: str = ""
    cognito_client_id: str = ""

    # Derived at runtime — no need to set manually
    @property
    def cognito_jwks_uri(self) -> str:
        return (
            f"https://cognito-idp.{self.aws_region}.amazonaws.com"
            f"/{self.cognito_user_pool_id}/.well-known/jwks.json"
        )

    @property
    def cognito_issuer(self) -> str:
        return (
            f"https://cognito-idp.{self.aws_region}.amazonaws.com"
            f"/{self.cognito_user_pool_id}"
        )

    # ── S3 ───────────────────────────────────────────────────
    s3_documents_bucket: str = ""

    # ── CloudFront ───────────────────────────────────────────
    cloudfront_domain: str = ""
    cloudfront_key_pair_id: str = ""
    # PEM-encoded private key for signing CloudFront URLs
    # In prod this comes from SSM SecureString; in dev set directly in .env
    cloudfront_private_key: str = ""

    # Fernet key used for optional patient identifiers in terminal dispensing.
    # Production must provide a 32-byte url-safe base64 Fernet key through the
    # PATIENT_DATA_ENCRYPTION_KEY environment variable.
    patient_data_encryption_key: str = ""

    # ── GSTIN verification ───────────────────────────────────
    # Configurable upstream — empty disables live verification.
    # Endpoint should accept GET {url}/{gstin} and return JSON with at least
    # { lgnm | legal_name, sts | status }.
    gstin_verify_url: str = ""
    gstin_verify_api_key: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
