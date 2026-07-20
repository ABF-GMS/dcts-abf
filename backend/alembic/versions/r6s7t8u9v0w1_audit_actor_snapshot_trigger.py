"""snapshot audit actors on insert

Revision ID: r6s7t8u9v0w1
Revises: q5r6s7t8u9v0
"""
from typing import Sequence, Union

from alembic import op


revision: str = "r6s7t8u9v0w1"
down_revision: Union[str, None] = "q5r6s7t8u9v0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # q5 originally used SET NULL during local development. Enforce the final
    # retention rule explicitly so both fresh and already-migrated DBs match.
    op.drop_constraint("audit_log_node_id_fkey", "audit_log", type_="foreignkey")
    op.create_foreign_key(
        "audit_log_node_id_fkey", "audit_log", "node_registry",
        ["node_id"], ["node_id"], ondelete="RESTRICT",
    )
    op.execute("""
        CREATE OR REPLACE FUNCTION fn_snapshot_audit_actor()
        RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.node_id IS NOT NULL THEN
                SELECT
                    COALESCE(NEW.actor_email, n.contact_email),
                    COALESCE(NEW.actor_role, n.node_type::text),
                    COALESCE(NEW.actor_name, n.trade_name)
                INTO NEW.actor_email, NEW.actor_role, NEW.actor_name
                FROM node_registry AS n
                WHERE n.node_id = NEW.node_id;
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER trg_audit_log_actor_snapshot
        BEFORE INSERT ON audit_log
        FOR EACH ROW EXECUTE FUNCTION fn_snapshot_audit_actor()
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_audit_log_actor_snapshot ON audit_log")
    op.execute("DROP FUNCTION IF EXISTS fn_snapshot_audit_actor()")
