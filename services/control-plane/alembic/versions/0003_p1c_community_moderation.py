"""P1-C 搭子广场、审核、通知与审计表

Revision ID: 0003_p1c_community_moderation
Revises: 0002_p1b_knowledge_ai
Create Date: 2026-12-17 00:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003_p1c_community_moderation"
down_revision: str | None = "0002_p1b_knowledge_ai"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 账号封禁时间（社区违规处置，见 ADR-0009）
    op.add_column("app_user", sa.Column("banned_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "community_user_profile",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("nickname", sa.String(length=24), nullable=False),
        sa.Column("college", sa.String(length=40), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("user_id"),
    )

    op.create_table(
        "community_post",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("author_id", sa.Uuid(), nullable=False),
        sa.Column("type", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("body", sa.String(length=1000), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("location", sa.String(length=80), nullable=False),
        sa.Column("campus_id", sa.String(length=32), nullable=True),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("contact", sa.String(length=80), nullable=False),
        sa.Column("contact_policy", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("rejection_reason", sa.String(length=300), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["author_id"], ["app_user.id"]),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_community_post_school_id", "community_post", ["school_id"], unique=False)
    op.create_index("ix_community_post_author_id", "community_post", ["author_id"], unique=False)
    op.create_index("ix_community_post_status", "community_post", ["status"], unique=False)

    op.create_table(
        "post_application",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("post_id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("applicant_id", sa.Uuid(), nullable=False),
        sa.Column("message", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["applicant_id"], ["app_user.id"]),
        sa.ForeignKeyConstraint(["post_id"], ["community_post.id"]),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("post_id", "applicant_id", name="uq_application_post_applicant"),
    )
    op.create_index("ix_post_application_post_id", "post_application", ["post_id"], unique=False)
    op.create_index(
        "ix_post_application_school_id", "post_application", ["school_id"], unique=False
    )
    op.create_index(
        "ix_post_application_applicant_id", "post_application", ["applicant_id"], unique=False
    )

    op.create_table(
        "community_report",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("reporter_id", sa.Uuid(), nullable=False),
        sa.Column("target_type", sa.String(length=16), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.String(length=16), nullable=False),
        sa.Column("detail", sa.String(length=300), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("resolution", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["reporter_id"], ["app_user.id"]),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_community_report_school_id", "community_report", ["school_id"], unique=False
    )
    op.create_index(
        "ix_community_report_reporter_id", "community_report", ["reporter_id"], unique=False
    )
    op.create_index(
        "ix_community_report_target_id", "community_report", ["target_id"], unique=False
    )

    op.create_table(
        "community_appeal",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("post_id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.String(length=300), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["post_id"], ["community_post.id"]),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_community_appeal_post_id", "community_appeal", ["post_id"], unique=False)
    op.create_index(
        "ix_community_appeal_school_id", "community_appeal", ["school_id"], unique=False
    )
    op.create_index("ix_community_appeal_user_id", "community_appeal", ["user_id"], unique=False)

    op.create_table(
        "notification",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("type", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("body", sa.String(length=300), nullable=False),
        sa.Column("link", sa.String(length=200), nullable=True),
        sa.Column("read", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_notification_user_id", "notification", ["user_id"], unique=False)

    op.create_table(
        "moderation_item",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=False),
        sa.Column("target_type", sa.String(length=16), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("risk_score", sa.Float(), nullable=False),
        sa.Column("matched_rules", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("preview", sa.String(length=200), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("decision", sa.String(length=16), nullable=True),
        sa.Column("decision_reason", sa.String(length=200), nullable=True),
        sa.Column("decision_note", sa.String(length=300), nullable=True),
        sa.Column("decided_by", sa.String(length=64), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_moderation_item_school_id", "moderation_item", ["school_id"], unique=False
    )
    op.create_index(
        "ix_moderation_item_target_id", "moderation_item", ["target_id"], unique=False
    )
    op.create_index("ix_moderation_item_status", "moderation_item", ["status"], unique=False)

    op.create_table(
        "audit_log",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=True),
        sa.Column("actor_type", sa.String(length=16), nullable=False),
        sa.Column("actor_id", sa.String(length=64), nullable=False),
        sa.Column("action", sa.String(length=80), nullable=False),
        sa.Column("target", sa.String(length=120), nullable=False),
        sa.Column("detail", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_audit_log_school_id", "audit_log", ["school_id"], unique=False)
    op.create_index("ix_audit_log_action", "audit_log", ["action"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_audit_log_action", table_name="audit_log")
    op.drop_index("ix_audit_log_school_id", table_name="audit_log")
    op.drop_table("audit_log")
    op.drop_index("ix_moderation_item_status", table_name="moderation_item")
    op.drop_index("ix_moderation_item_target_id", table_name="moderation_item")
    op.drop_index("ix_moderation_item_school_id", table_name="moderation_item")
    op.drop_table("moderation_item")
    op.drop_index("ix_notification_user_id", table_name="notification")
    op.drop_table("notification")
    op.drop_index("ix_community_appeal_user_id", table_name="community_appeal")
    op.drop_index("ix_community_appeal_school_id", table_name="community_appeal")
    op.drop_index("ix_community_appeal_post_id", table_name="community_appeal")
    op.drop_table("community_appeal")
    op.drop_index("ix_community_report_target_id", table_name="community_report")
    op.drop_index("ix_community_report_reporter_id", table_name="community_report")
    op.drop_index("ix_community_report_school_id", table_name="community_report")
    op.drop_table("community_report")
    op.drop_index("ix_post_application_applicant_id", table_name="post_application")
    op.drop_index("ix_post_application_school_id", table_name="post_application")
    op.drop_index("ix_post_application_post_id", table_name="post_application")
    op.drop_table("post_application")
    op.drop_index("ix_community_post_status", table_name="community_post")
    op.drop_index("ix_community_post_author_id", table_name="community_post")
    op.drop_index("ix_community_post_school_id", table_name="community_post")
    op.drop_table("community_post")
    op.drop_table("community_user_profile")
    with op.batch_alter_table("app_user") as batch_op:
        batch_op.drop_column("banned_at")
