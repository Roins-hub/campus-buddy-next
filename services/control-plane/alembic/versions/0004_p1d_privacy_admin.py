"""P1-D 隐私导出/注销工单与账号注销时间

Revision ID: 0004_p1d_privacy_admin
Revises: 0003_p1c_community_moderation
Create Date: 2026-12-17 00:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0004_p1d_privacy_admin"
down_revision: str | None = "0003_p1c_community_moderation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 账号注销时间（P1-D，见 ADR-0010）
    with op.batch_alter_table("app_user") as batch_op:
        batch_op.add_column(sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "privacy_export_request",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("format_version", sa.String(length=16), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_privacy_export_request_user_id", "privacy_export_request", ["user_id"], unique=False
    )

    op.create_table(
        "privacy_delete_request",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=True),
        sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_privacy_delete_request_user_id", "privacy_delete_request", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_privacy_delete_request_user_id", table_name="privacy_delete_request")
    op.drop_table("privacy_delete_request")
    op.drop_index("ix_privacy_export_request_user_id", table_name="privacy_export_request")
    op.drop_table("privacy_export_request")
    with op.batch_alter_table("app_user") as batch_op:
        batch_op.drop_column("deleted_at")
