"""P1-E1 管理台内容配置：学校校历、审核策略与知识库上传字段

Revision ID: 0005_admin_content_config
Revises: 0004_p1d_privacy_admin
Create Date: 2026-12-17 00:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0005_admin_content_config"
down_revision: str | None = "0004_p1d_privacy_admin"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "school_calendar",
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("calendar_note", sa.String(length=300), nullable=False),
        sa.Column("terms", sa.JSON(), nullable=False),
        sa.Column("holidays", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by", sa.String(length=64), nullable=True),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("school_id"),
    )

    op.create_table(
        "school_moderation_policy",
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("review_mode", sa.String(length=16), nullable=False),
        sa.Column("sensitive_words", sa.JSON(), nullable=False),
        sa.Column("post_daily_limit", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by", sa.String(length=64), nullable=True),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("school_id"),
    )

    with op.batch_alter_table("knowledge_doc") as batch_op:
        batch_op.add_column(
            sa.Column(
                "source_type",
                sa.String(length=16),
                nullable=False,
                server_default="seed",
            )
        )
        batch_op.add_column(sa.Column("filename", sa.String(length=120), nullable=True))
        batch_op.add_column(sa.Column("content_type", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("uploaded_by", sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("knowledge_doc") as batch_op:
        batch_op.drop_column("uploaded_by")
        batch_op.drop_column("content_type")
        batch_op.drop_column("filename")
        batch_op.drop_column("source_type")
    op.drop_table("school_moderation_policy")
    op.drop_table("school_calendar")
