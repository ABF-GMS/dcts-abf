"""Out-of-state manufacturers recorded by a C&F agent.

Punjab's tracked stock starts at its C&F agents. A C&F may now record the
out-of-state manufacturer it receives goods from, so batches, molecule
approvals and reports can hang off a real manufacturer node. Such a node has
no Cognito account, sits outside Punjab, and is flagged here.

Revision ID: z4a5b6c7d8e9
Revises: y3z4a5b6c7d8
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "z4a5b6c7d8e9"
down_revision: Union[str, Sequence[str], None] = "y3z4a5b6c7d8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "node_registry",
        sa.Column(
            "is_external_manufacturer",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    # An external manufacturer is a manufacturer, has no login, and is not in
    # Punjab. Existing rows are all false, so this is satisfied from the start.
    op.create_check_constraint(
        "chk_node_external_manufacturer",
        "node_registry",
        "is_external_manufacturer = false OR ("
        "node_type = 'MANUFACTURER' AND cognito_sub IS NULL AND state <> 'Punjab'"
        ")",
    )
    op.create_index(
        "ix_node_registry_external_mfr",
        "node_registry",
        ["created_by_node_id"],
        postgresql_where=sa.text("is_external_manufacturer"),
    )


def downgrade() -> None:
    op.drop_index("ix_node_registry_external_mfr", table_name="node_registry")
    op.drop_constraint("chk_node_external_manufacturer", "node_registry", type_="check")
    op.drop_column("node_registry", "is_external_manufacturer")
