"""Record accepted shipments that cross recipient excess-stock limits."""

from alembic import op
import sqlalchemy as sa


revision = "t8u9v0w1x2y3"
down_revision = "s7t8u9v0w1x2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "suspicious_movement_alert",
        sa.Column("alert_id", sa.String(length=36), nullable=False),
        sa.Column("txn_id", sa.String(length=36), nullable=False),
        sa.Column("recipient_node_id", sa.String(length=50), nullable=False),
        sa.Column("drug_code", sa.String(length=20), nullable=False),
        sa.Column("stock_limit", sa.Integer(), nullable=False),
        sa.Column("qty_before", sa.Integer(), nullable=False),
        sa.Column("qty_after", sa.Integer(), nullable=False),
        sa.Column("detected_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["recipient_node_id"], ["node_registry.node_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["txn_id"], ["transaction_log.txn_id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("alert_id"),
        sa.UniqueConstraint("txn_id", name="uq_suspicious_movement_alert_txn"),
    )
    op.create_index("ix_suspicious_movement_alert_txn_id", "suspicious_movement_alert", ["txn_id"])
    op.create_index("ix_suspicious_movement_alert_recipient_node_id", "suspicious_movement_alert", ["recipient_node_id"])
    op.create_index("ix_suspicious_movement_alert_drug_code", "suspicious_movement_alert", ["drug_code"])
    op.create_index("ix_suspicious_movement_alert_detected_at", "suspicious_movement_alert", ["detected_at"])


def downgrade() -> None:
    op.drop_table("suspicious_movement_alert")
