"""expand audit trail for complete activity tracking

Revision ID: q5r6s7t8u9v0
Revises: p4q5r6s7t8u9
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "q5r6s7t8u9v0"
down_revision: Union[str, None] = "p4q5r6s7t8u9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint("audit_log_node_id_fkey", "audit_log", type_="foreignkey")
    op.alter_column("audit_log", "node_id", existing_type=sa.String(50), nullable=True)
    op.create_foreign_key(
        "audit_log_node_id_fkey",
        "audit_log",
        "node_registry",
        ["node_id"],
        ["node_id"],
        ondelete="RESTRICT",
    )

    op.alter_column(
        "audit_log",
        "action",
        existing_type=postgresql.ENUM(name="audit_action_enum"),
        type_=sa.String(50),
        postgresql_using="action::text",
    )
    op.execute("DROP TYPE audit_action_enum")
    op.drop_column("audit_log", "ip_address")

    op.add_column("audit_log", sa.Column("category", sa.String(50), nullable=False, server_default="BUSINESS"))
    op.add_column("audit_log", sa.Column("result", sa.String(20), nullable=False, server_default="SUCCESS"))
    op.add_column("audit_log", sa.Column("summary", sa.Text(), nullable=True))
    op.add_column("audit_log", sa.Column("actor_email", sa.String(255), nullable=True))
    op.add_column("audit_log", sa.Column("actor_role", sa.String(50), nullable=True))
    op.add_column("audit_log", sa.Column("actor_name", sa.String(255), nullable=True))
    op.add_column("audit_log", sa.Column("route", sa.Text(), nullable=True))
    op.add_column("audit_log", sa.Column("http_method", sa.String(10), nullable=True))
    op.add_column("audit_log", sa.Column("request_id", sa.String(36), nullable=True))
    op.add_column("audit_log", sa.Column("event_metadata", postgresql.JSONB(), nullable=True))

    op.execute("ALTER TABLE audit_log DISABLE TRIGGER trg_audit_log_immutable")
    op.execute("""
        UPDATE audit_log AS a
        SET actor_email = n.contact_email,
            actor_role = n.node_type::text,
            actor_name = n.trade_name
        FROM node_registry AS n
        WHERE a.node_id = n.node_id
    """)
    op.execute("ALTER TABLE audit_log ENABLE TRIGGER trg_audit_log_immutable")
    op.create_index("ix_audit_log_action", "audit_log", ["action"])
    op.create_index("ix_audit_log_category_result", "audit_log", ["category", "result"])
    op.create_index("ix_audit_log_request_id", "audit_log", ["request_id"])


def downgrade() -> None:
    op.drop_index("ix_audit_log_request_id", table_name="audit_log")
    op.drop_index("ix_audit_log_category_result", table_name="audit_log")
    op.drop_index("ix_audit_log_action", table_name="audit_log")
    for column in (
        "event_metadata", "request_id", "http_method", "route", "actor_name",
        "actor_role", "actor_email", "summary", "result", "category",
    ):
        op.drop_column("audit_log", column)

    op.add_column("audit_log", sa.Column("ip_address", postgresql.INET(), nullable=False, server_default="0.0.0.0"))
    op.execute("CREATE TYPE audit_action_enum AS ENUM ('CREATE','UPDATE','APPROVE','REJECT','SUSPEND','LOGIN','LOGOUT')")
    op.execute("""
        ALTER TABLE audit_log ALTER COLUMN action TYPE audit_action_enum
        USING CASE WHEN action IN ('CREATE','UPDATE','APPROVE','REJECT','SUSPEND','LOGIN','LOGOUT')
            THEN action::audit_action_enum ELSE 'UPDATE'::audit_action_enum END
    """)
    op.drop_constraint("audit_log_node_id_fkey", "audit_log", type_="foreignkey")
    op.execute("ALTER TABLE audit_log DISABLE TRIGGER trg_audit_log_immutable")
    op.execute("DELETE FROM audit_log WHERE node_id IS NULL")
    op.execute("ALTER TABLE audit_log ENABLE TRIGGER trg_audit_log_immutable")
    op.alter_column("audit_log", "node_id", existing_type=sa.String(50), nullable=False)
    op.create_foreign_key(
        "audit_log_node_id_fkey", "audit_log", "node_registry",
        ["node_id"], ["node_id"], ondelete="RESTRICT",
    )
    op.alter_column("audit_log", "ip_address", server_default=None)
