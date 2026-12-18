"""P1-F 管理端角色、会话与双人复核

Revision ID: 0007_admin_roles_approvals
Revises: 0006_release_hardening
Create Date: 2026-12-18 00:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0007_admin_roles_approvals"
down_revision: str | None = "0006_release_hardening"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "admin_user",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("username", sa.String(length=32), nullable=False),
        sa.Column("password_hash", sa.String(length=256), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=True),
        sa.Column("display_name", sa.String(length=64), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_admin_user_username", "admin_user", ["username"], unique=True)
    op.create_index("ix_admin_user_school_id", "admin_user", ["school_id"], unique=False)
    op.create_index("ix_admin_user_status", "admin_user", ["status"], unique=False)

    op.create_table(
        "admin_session",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("admin_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["admin_id"], ["admin_user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_admin_session_token_hash", "admin_session", ["token_hash"], unique=True)
    op.create_index("ix_admin_session_admin_id", "admin_session", ["admin_id"], unique=False)

    op.create_table(
        "admin_approval",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("school_id", sa.Uuid(), nullable=True),
        sa.Column("target_status", sa.String(length=16), nullable=True),
        sa.Column("reason", sa.String(length=300), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("requested_by", sa.String(length=64), nullable=False),
        sa.Column("requested_role", sa.String(length=16), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_by", sa.String(length=64), nullable=True),
        sa.Column("decided_note", sa.String(length=300), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("executed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["school_id"], ["school.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_admin_approval_action", "admin_approval", ["action"], unique=False)
    op.create_index("ix_admin_approval_target_id", "admin_approval", ["target_id"], unique=False)
    op.create_index("ix_admin_approval_school_id", "admin_approval", ["school_id"], unique=False)
    op.create_index("ix_admin_approval_status", "admin_approval", ["status"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_admin_approval_status", table_name="admin_approval")
    op.drop_index("ix_admin_approval_school_id", table_name="admin_approval")
    op.drop_index("ix_admin_approval_target_id", table_name="admin_approval")
    op.drop_index("ix_admin_approval_action", table_name="admin_approval")
    op.drop_table("admin_approval")
    op.drop_index("ix_admin_session_admin_id", table_name="admin_session")
    op.drop_index("ix_admin_session_token_hash", table_name="admin_session")
    op.drop_table("admin_session")
    op.drop_index("ix_admin_user_status", table_name="admin_user")
    op.drop_index("ix_admin_user_school_id", table_name="admin_user")
    op.drop_index("ix_admin_user_username", table_name="admin_user")
    op.drop_table("admin_user")
