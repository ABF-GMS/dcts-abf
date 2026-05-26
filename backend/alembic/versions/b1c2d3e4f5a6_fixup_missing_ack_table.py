"""fixup: apply missing parts of f3c4a8d72516 that were never run

Revision ID: b1c2d3e4f5a6
Revises: a1b2c3d4e5f6
Create Date: 2026-05-12

The DB was migrated via a since-deleted revision (a59b763caffd) that applied
some but not all of f3c4a8d72516. This migration applies the four missing pieces:

  1. Drop confirmed_by / confirmed_at from transaction_log (replaced by ack table)
  2. Rename adjustment_reason → reason_note on transaction_log
  3. Add UNIQUE (from_node_id, invoice_no, invoice_date) — double-submit guard
  4. Create transaction_acknowledgement table with triggers and indexes

Skipped (already in DB): txn_status_enum CANCELLED, ack_reason_code_enum,
chk_original_txn_ref constraint.
"""
from typing import Sequence, Union

from alembic import op

revision: str = "b1c2d3e4f5a6"
down_revision: Union[str, Sequence[str], None] = "a1b2c3d4e5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ── 1. Drop stale columns replaced by the ack side-table ────────────────
    op.execute("ALTER TABLE transaction_log DROP COLUMN IF EXISTS confirmed_by")
    op.execute("ALTER TABLE transaction_log DROP COLUMN IF EXISTS confirmed_at")

    # ── 2. Rename adjustment_reason → reason_note ────────────────────────────
    # Guard: only rename if the old column still exists (idempotent).
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_name = 'transaction_log'
                AND column_name = 'adjustment_reason'
            ) THEN
                ALTER TABLE transaction_log
                RENAME COLUMN adjustment_reason TO reason_note;
            END IF;
        END $$;
    """)

    # ── 3. Idempotency / double-submit guard on invoice ──────────────────────
    # Guarded: a fresh DB built from the full migration chain already creates
    # this constraint via f3c4a8d72516; this fixup must not re-add it.
    op.execute("""
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'uq_txn_sender_invoice'
            ) THEN
                ALTER TABLE transaction_log
                ADD CONSTRAINT uq_txn_sender_invoice
                UNIQUE (from_node_id, invoice_no, invoice_date);
            END IF;
        END $$;
    """)

    # ── 4. transaction_acknowledgement table ─────────────────────────────────
    # Same idempotency story — on a fresh chain f3c4a8d72516 already created
    # this table. Skip if present.
    op.execute("""
        CREATE TABLE IF NOT EXISTS transaction_acknowledgement (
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
        "CREATE INDEX IF NOT EXISTS ix_txn_ack_txn_id "
        "ON transaction_acknowledgement(txn_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_txn_ack_acted_by "
        "ON transaction_acknowledgement(acted_by_node_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_txn_ack_acted_at "
        "ON transaction_acknowledgement(acted_at)"
    )
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_txn_ack_one_terminal
        ON transaction_acknowledgement(txn_id)
        WHERE new_status IN ('CONFIRMED','REJECTED','CANCELLED')
    """)
    op.execute("""
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_trigger
                WHERE tgname = 'trg_transaction_ack_immutable'
            ) THEN
                CREATE TRIGGER trg_transaction_ack_immutable
                    BEFORE UPDATE OR DELETE ON transaction_acknowledgement
                    FOR EACH ROW EXECUTE FUNCTION fn_block_mutation();
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute(
        "DROP TRIGGER IF EXISTS trg_transaction_ack_immutable "
        "ON transaction_acknowledgement"
    )
    op.execute("DROP INDEX IF EXISTS uq_txn_ack_one_terminal")
    op.execute("DROP TABLE IF EXISTS transaction_acknowledgement")
    op.execute(
        "ALTER TABLE transaction_log DROP CONSTRAINT IF EXISTS uq_txn_sender_invoice"
    )
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_name = 'transaction_log'
                AND column_name = 'reason_note'
            ) THEN
                ALTER TABLE transaction_log
                RENAME COLUMN reason_note TO adjustment_reason;
            END IF;
        END $$;
    """)
    op.execute(
        "ALTER TABLE transaction_log "
        "ADD COLUMN IF NOT EXISTS confirmed_by VARCHAR(50) "
        "REFERENCES node_registry(node_id) ON DELETE RESTRICT"
    )
    op.execute(
        "ALTER TABLE transaction_log ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ"
    )
