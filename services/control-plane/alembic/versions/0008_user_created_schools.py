"""P1-G 用户自建学校与自助适配器配置

Revision ID: 0008_user_created_schools
Revises: 0007_admin_roles_approvals
Create Date: 2026-12-18 00:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0008_user_created_schools"
down_revision: str | None = "0007_admin_roles_approvals"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "school",
        sa.Column("source", sa.String(length=16), nullable=False, server_default="platform"),
    )
    op.add_column(
        "school_profile",
        sa.Column("adapter_config", sa.JSON(), nullable=True),
    )
    op.create_table(
        "school_maintainer",
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("school_id", "user_id"),
    )
    op.create_index(
        "ix_school_maintainer_user_id", "school_maintainer", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_school_maintainer_user_id", table_name="school_maintainer")
    op.drop_table("school_maintainer")
    op.drop_column("school_profile", "adapter_config")
    op.drop_column("school", "source")
