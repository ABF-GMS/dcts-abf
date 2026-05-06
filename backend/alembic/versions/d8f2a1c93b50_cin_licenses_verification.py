"""rename xln_id → cin, add firm_licenses, verification status fields

Revision ID: d8f2a1c93b50
Revises: c4d1e7f82b3a
Create Date: 2026-05-06

Changes:
  node_registry:
    - column rename: xln_id → cin (VARCHAR(21))
    - new: gstin_verification_status, gstin_verification_notes
    - new: drug_license_verification_status, gst_cert_verification_status
  firm_licenses (new):
    - per-firm additional licenses (FSSAI, narcotics, etc.) with title + proof
  enums (new):
    - doc_verification_status_enum
    - gstin_verification_status_enum
"""
from alembic import op

revision = "d8f2a1c93b50"
down_revision = "c4d1e7f82b3a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ── Enums ────────────────────────────────────────────────────────────────
    op.execute(
        "CREATE TYPE doc_verification_status_enum AS ENUM "
        "('PENDING','VERIFIED','MISMATCH','UNREADABLE','SKIPPED')"
    )
    op.execute(
        "CREATE TYPE gstin_verification_status_enum AS ENUM "
        "('PENDING','VERIFIED','MISMATCH','INACTIVE','NOT_FOUND','UNAVAILABLE')"
    )

    # ── Rename xln_id → cin and resize ───────────────────────────────────────
    op.execute("ALTER TABLE node_registry RENAME COLUMN xln_id TO cin")
    op.execute("ALTER TABLE node_registry ALTER COLUMN cin TYPE VARCHAR(21)")

    # ── Verification status columns on node_registry ─────────────────────────
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN gstin_verification_status "
        "gstin_verification_status_enum NOT NULL DEFAULT 'PENDING'"
    )
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN gstin_verification_notes TEXT"
    )
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN drug_license_verification_status "
        "doc_verification_status_enum NOT NULL DEFAULT 'PENDING'"
    )
    op.execute(
        "ALTER TABLE node_registry ADD COLUMN gst_cert_verification_status "
        "doc_verification_status_enum NOT NULL DEFAULT 'PENDING'"
    )

    # ── firm_licenses ────────────────────────────────────────────────────────
    op.execute("""
        CREATE TABLE firm_licenses (
            license_id          VARCHAR(36)   PRIMARY KEY,
            node_id             VARCHAR(50)   NOT NULL
                REFERENCES node_registry(node_id) ON DELETE CASCADE,
            title               VARCHAR(150)  NOT NULL,
            license_no          VARCHAR(100)  NOT NULL,
            license_authority   VARCHAR(150),
            license_validity    DATE,
            doc_s3_key          TEXT          NOT NULL,
            verification_status doc_verification_status_enum
                                  NOT NULL DEFAULT 'PENDING',
            verification_notes  TEXT,
            created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
            updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX ix_firm_licenses_node_id ON firm_licenses(node_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS firm_licenses")
    op.execute(
        "ALTER TABLE node_registry "
        "DROP COLUMN IF EXISTS gst_cert_verification_status, "
        "DROP COLUMN IF EXISTS drug_license_verification_status, "
        "DROP COLUMN IF EXISTS gstin_verification_notes, "
        "DROP COLUMN IF EXISTS gstin_verification_status"
    )
    op.execute("ALTER TABLE node_registry ALTER COLUMN cin TYPE VARCHAR(100)")
    op.execute("ALTER TABLE node_registry RENAME COLUMN cin TO xln_id")
    op.execute("DROP TYPE IF EXISTS gstin_verification_status_enum")
    op.execute("DROP TYPE IF EXISTS doc_verification_status_enum")
