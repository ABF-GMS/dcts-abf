"""inventory: cancel status, ack table, invoice unique

Revision ID: f3c4a8d72516
Revises: b7a9c3e1d2f4
Create Date: 2026-05-08

Schema deltas to support the two-phase escrow inventory flow:

  1. txn_status_enum gains CANCELLED; COMPLETED is dropped (never used).
  2. transaction_log:
       - drop confirmed_by / confirmed_at  (replaced by ack side table)
       - rename adjustment_reason -> reason_note
       - replace chk_adjustment_ref with chk_original_txn_ref
         (allow original_txn_id on RETURN as well, free-form returns)
       - add UNIQUE (from_node_id, invoice_no, invoice_date) for idempotency
  3. New ack_reason_code_enum.
  4. New table transaction_acknowledgement (append-only via fn_block_mutation).
  5. Partial unique index — at most one terminal acknowledgement per txn.
"""
from typing import Sequence, Union

from alembic import op


revision: str = "f3c4a8d72516"
down_revision: Union[str, Sequence[str], None] = "b7a9c3e1d2f4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ── 1. txn_status_enum: drop COMPLETED, add CANCELLED ───────────────────
    # Postgres doesn't support removing values from an enum, so we recreate it.
    op.execute("ALTER TYPE txn_status_enum RENAME TO txn_status_enum_old")
    op.execute(
        "CREATE TYPE txn_status_enum AS ENUM "
        "('INITIATED','CONFIRMED','REJECTED','CANCELLED')"
    )
    op.execute(
        "ALTER TABLE transaction_log "
        "ALTER COLUMN status DROP DEFAULT, "
        "ALTER COLUMN status TYPE txn_status_enum "
        "USING status::text::txn_status_enum, "
        "ALTER COLUMN status SET DEFAULT 'INITIATED'"
    )
    op.execute("DROP TYPE txn_status_enum_old")

    # ── 2. transaction_log column changes ───────────────────────────────────
    op.execute("ALTER TABLE transaction_log DROP COLUMN IF EXISTS confirmed_by")
    op.execute("ALTER TABLE transaction_log DROP COLUMN IF EXISTS confirmed_at")
    op.execute(
        "ALTER TABLE transaction_log RENAME COLUMN adjustment_reason TO reason_note"
    )

    # Replace the old constraint that only permitted original_txn_id on
    # ADJUSTMENT. RETURN may also point at an original outward (optional).
    op.execute(
        "ALTER TABLE transaction_log DROP CONSTRAINT IF EXISTS chk_adjustment_ref"
    )
    op.execute("""
        ALTER TABLE transaction_log
        ADD CONSTRAINT chk_original_txn_ref CHECK (
            (txn_type = 'ADJUSTMENT' AND original_txn_id IS NOT NULL)
            OR txn_type = 'RETURN'
            OR (txn_type NOT IN ('ADJUSTMENT','RETURN') AND original_txn_id IS NULL)
        )
    """)

    # Idempotency / double-submit guard.
    op.execute("""
        ALTER TABLE transaction_log
        ADD CONSTRAINT uq_txn_sender_invoice
        UNIQUE (from_node_id, invoice_no, invoice_date)
    """)

    # ── 3. ack_reason_code_enum ─────────────────────────────────────────────
    op.execute(
        "CREATE TYPE ack_reason_code_enum AS ENUM ("
        "'NEVER_RECEIVED','DAMAGED','WRONG_BATCH','WRONG_QTY',"
        "'EXPIRED','DUPLICATE','DATA_ENTRY_ERROR','OTHER')"
    )

    # ── 4. transaction_acknowledgement table ────────────────────────────────
    op.execute("""
        CREATE TABLE transaction_acknowledgement (
            ack_id           VARCHAR(36)             PRIMARY KEY,
            txn_id           VARCHAR(36)             NOT NULL
                                REFERENCES transaction_log(txn_id)
                                ON DELETE RESTRICT,
            new_status       txn_status_enum         NOT NULL,
            acted_by_node_id VARCHAR(50)             NOT NULL
                                REFERENCES node_registry(node_id)
                                ON DELETE RESTRICT,
            acted_at         TIMESTAMPTZ             NOT NULL,
            reason_code      ack_reason_code_enum,
            reason_note      TEXT,
            ip_address       INET                    NOT NULL,
            CONSTRAINT chk_ack_reason_required CHECK (
                (new_status = 'CONFIRMED' AND reason_code IS NULL)
                OR (new_status IN ('REJECTED','CANCELLED') AND reason_code IS NOT NULL)
            ),
            CONSTRAINT chk_ack_status_terminal CHECK (
                new_status IN ('CONFIRMED','REJECTED','CANCELLED')
            )
        )
    """)
    op.execute(
        "CREATE INDEX ix_txn_ack_txn_id   ON transaction_acknowledgement(txn_id)"
    )
    op.execute(
        "CREATE INDEX ix_txn_ack_acted_by ON transaction_acknowledgement(acted_by_node_id)"
    )
    op.execute(
        "CREATE INDEX ix_txn_ack_acted_at ON transaction_acknowledgement(acted_at)"
    )

    # ── 5. At most one terminal ack per txn ─────────────────────────────────
    # Partial unique index: enforces the "single terminal state" invariant.
    # All ack rows are terminal (chk_ack_status_terminal), so this is
    # effectively unique on txn_id, but expressed as a partial index for
    # forward-compat in case non-terminal events are ever added.
    op.execute("""
        CREATE UNIQUE INDEX uq_txn_ack_one_terminal
        ON transaction_acknowledgement(txn_id)
        WHERE new_status IN ('CONFIRMED','REJECTED','CANCELLED')
    """)

    # ── 6. Append-only enforcement (reuse existing fn_block_mutation) ───────
    op.execute("""
        CREATE TRIGGER trg_transaction_ack_immutable
            BEFORE UPDATE OR DELETE ON transaction_acknowledgement
            FOR EACH ROW EXECUTE FUNCTION fn_block_mutation()
    """)


def downgrade() -> None:
    op.execute(
        "DROP TRIGGER IF EXISTS trg_transaction_ack_immutable "
        "ON transaction_acknowledgement"
    )
    op.execute("DROP INDEX IF EXISTS uq_txn_ack_one_terminal")
    op.execute("DROP TABLE IF EXISTS transaction_acknowledgement")
    op.execute("DROP TYPE IF EXISTS ack_reason_code_enum")

    op.execute(
        "ALTER TABLE transaction_log "
        "DROP CONSTRAINT IF EXISTS uq_txn_sender_invoice"
    )
    op.execute(
        "ALTER TABLE transaction_log "
        "DROP CONSTRAINT IF EXISTS chk_original_txn_ref"
    )
    op.execute("""
        ALTER TABLE transaction_log
        ADD CONSTRAINT chk_adjustment_ref CHECK (
            txn_type <> 'ADJUSTMENT' OR original_txn_id IS NOT NULL
        )
    """)
    op.execute(
        "ALTER TABLE transaction_log RENAME COLUMN reason_note TO adjustment_reason"
    )
    op.execute(
        "ALTER TABLE transaction_log "
        "ADD COLUMN confirmed_by VARCHAR(50) "
        "REFERENCES node_registry(node_id) ON DELETE RESTRICT"
    )
    op.execute(
        "ALTER TABLE transaction_log ADD COLUMN confirmed_at TIMESTAMPTZ"
    )

    # Revert enum: drop CANCELLED, add COMPLETED back.
    op.execute("ALTER TYPE txn_status_enum RENAME TO txn_status_enum_old")
    op.execute(
        "CREATE TYPE txn_status_enum AS ENUM "
        "('INITIATED','CONFIRMED','REJECTED','COMPLETED')"
    )
    op.execute(
        "ALTER TABLE transaction_log "
        "ALTER COLUMN status DROP DEFAULT, "
        "ALTER COLUMN status TYPE txn_status_enum "
        "USING status::text::txn_status_enum, "
        "ALTER COLUMN status SET DEFAULT 'INITIATED'"
    )
    op.execute("DROP TYPE txn_status_enum_old")
