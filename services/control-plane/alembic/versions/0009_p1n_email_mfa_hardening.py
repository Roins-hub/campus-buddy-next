"""P1-N 邮件通道、通知邮件 outbox、管理员密码找回/MFA 与登录限流

Revision ID: 0009_p1n_email_mfa_hardening
Revises: 0008_user_created_schools
Create Date: 2026-12-20 00:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0009_p1n_email_mfa_hardening"
down_revision: str | None = "0008_user_created_schools"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 绑定邮箱密文（AES-GCM）：用于发送验证码/通知邮件
    op.add_column(
        "app_user",
        sa.Column("email_encrypted", sa.String(length=1024), nullable=True),
    )

    # 管理员：邮箱（密码找回）与 TOTP 两步验证
    op.add_column("admin_user", sa.Column("email", sa.String(length=254), nullable=True))
    op.add_column(
        "admin_user",
        sa.Column("totp_secret_encrypted", sa.String(length=512), nullable=True),
    )
    op.add_column(
        "admin_user",
        sa.Column(
            "totp_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "admin_user",
        sa.Column("totp_confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_admin_user_email", "admin_user", ["email"], unique=True)

    op.create_table(
        "admin_password_reset",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("admin_id", sa.Uuid(), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["admin_id"], ["admin_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_admin_password_reset_admin_id",
        "admin_password_reset",
        ["admin_id"],
        unique=False,
    )

    op.create_table(
        "email_outbox",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("subject", sa.String(length=200), nullable=False),
        sa.Column("body", sa.String(length=1000), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["app_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_email_outbox_user_id", "email_outbox", ["user_id"], unique=False)
    op.create_index("ix_email_outbox_status", "email_outbox", ["status"], unique=False)

    op.create_table(
        "rate_limit_event",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("bucket", sa.String(length=160), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_rate_limit_event_bucket", "rate_limit_event", ["bucket"], unique=False)
    op.create_index(
        "ix_rate_limit_event_created_at", "rate_limit_event", ["created_at"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_rate_limit_event_created_at", table_name="rate_limit_event")
    op.drop_index("ix_rate_limit_event_bucket", table_name="rate_limit_event")
    op.drop_table("rate_limit_event")

    op.drop_index("ix_email_outbox_status", table_name="email_outbox")
    op.drop_index("ix_email_outbox_user_id", table_name="email_outbox")
    op.drop_table("email_outbox")

    op.drop_index("ix_admin_password_reset_admin_id", table_name="admin_password_reset")
    op.drop_table("admin_password_reset")

    op.drop_index("ix_admin_user_email", table_name="admin_user")
    op.drop_column("admin_user", "totp_confirmed_at")
    op.drop_column("admin_user", "totp_enabled")
    op.drop_column("admin_user", "totp_secret_encrypted")
    op.drop_column("admin_user", "email")
    op.drop_column("app_user", "email_encrypted")
