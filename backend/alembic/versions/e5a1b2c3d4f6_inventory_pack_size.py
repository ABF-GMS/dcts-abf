"""inventory: pack-based quantities — add pack_size to batch_registry

Revision ID: e5a1b2c3d4f6
Revises: d1e2f3a4b5c6
Create Date: 2026-05-14

Inventory is no longer tracked as loose atomic units. Every batch now has a
pack_size, and all movements (dispatch / return / destruction) happen in whole
packs. The atomic qty_* columns are kept as derived totals
(qty = num_packs * pack_size); pack_size is the new source of truth for the
unit of trade.

Existing inventory data is wiped — there is no sensible backfill for a
pack_size that was never captured.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e5a1b2c3d4f6"
down_revision: Union[str, Sequence[str], None] = "d1e2f3a4b5c6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # transaction_log and transaction_acknowledgement carry immutability
    # triggers that block DELETE — disable them for the duration of the wipe.
    op.execute(
        "ALTER TABLE transaction_acknowledgement "
        "DISABLE TRIGGER trg_transaction_ack_immutable"
    )
    op.execute(
        "ALTER TABLE transaction_log "
        "DISABLE TRIGGER trg_transaction_log_immutable"
    )

    # Wipe all inventory data — children first to respect FK constraints.
    op.execute("DELETE FROM transaction_acknowledgement")
    op.execute("DELETE FROM stock_destruction")
    op.execute("DELETE FROM stock_ledger")
    op.execute("DELETE FROM transaction_log")
    op.execute("DELETE FROM batch_registry")

    op.execute(
        "ALTER TABLE transaction_log "
        "ENABLE TRIGGER trg_transaction_log_immutable"
    )
    op.execute(
        "ALTER TABLE transaction_acknowledgement "
        "ENABLE TRIGGER trg_transaction_ack_immutable"
    )

    # pack_size: the number of atomic units in one pack of this batch.
    op.add_column(
        "batch_registry",
        sa.Column("pack_size", sa.Integer(), nullable=False),
    )
    op.create_check_constraint(
        "chk_batch_pack_size", "batch_registry", "pack_size > 0"
    )


def downgrade() -> None:
    op.drop_constraint("chk_batch_pack_size", "batch_registry", type_="check")
    op.drop_column("batch_registry", "pack_size")
