"""管理台模型：内容配置（P1-E1）与管理员账号/会话/双人复核（P1-F，见 ADR-0013）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class SchoolCalendar(SQLModel, table=True):
    __tablename__ = "school_calendar"

    school_id: uuid.UUID = Field(foreign_key="school.id", primary_key=True)
    calendar_note: str = Field(default="", max_length=300)
    # 学期列表：[{name, startDate, endDate, firstWeekMonday}]（日期为 YYYY-MM-DD 字符串）
    terms: list[dict[str, str]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    # 假期日期：去重排序后的 YYYY-MM-DD 字符串列表
    holidays: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    updated_at: datetime = Field(default_factory=utcnow)
    updated_by: str | None = Field(default=None, max_length=64)


class SchoolModerationPolicy(SQLModel, table=True):
    __tablename__ = "school_moderation_policy"

    school_id: uuid.UUID = Field(foreign_key="school.id", primary_key=True)
    review_mode: str = Field(default="pre", max_length=16)
    sensitive_words: list[str] = Field(
        default_factory=list, sa_column=Column(JSON, nullable=False)
    )
    # 空表示跟随全局 CAMPUS_CP_POST_DAILY_LIMIT；0 表示不限
    post_daily_limit: int | None = Field(default=None)
    updated_at: datetime = Field(default_factory=utcnow)
    updated_by: str | None = Field(default=None, max_length=64)


class AdminUser(SQLModel, table=True):
    """管理员账号：platform_admin（全权限）或 school_admin（绑定一所学校）。"""

    __tablename__ = "admin_user"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    username: str = Field(max_length=32, unique=True, index=True)
    password_hash: str = Field(max_length=256)
    role: str = Field(default="platform_admin", max_length=16)
    school_id: uuid.UUID | None = Field(default=None, foreign_key="school.id", index=True)
    display_name: str | None = Field(default=None, max_length=64)
    # 管理员邮箱（用于密码找回；可空）
    email: str | None = Field(default=None, max_length=254, unique=True, index=True)
    # TOTP 两步验证（密钥 AES-GCM 加密存储；totp_enabled 表示已确认启用）
    totp_secret_encrypted: str | None = Field(default=None, max_length=512)
    totp_enabled: bool = Field(default=False)
    totp_confirmed_at: datetime | None = Field(default=None)
    status: str = Field(default="active", max_length=16, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
    last_login_at: datetime | None = Field(default=None)


class AdminPasswordReset(SQLModel, table=True):
    """管理员密码找回验证码：只存 HMAC 摘要，一次性使用、带有效期与尝试次数上限。"""

    __tablename__ = "admin_password_reset"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    admin_id: uuid.UUID = Field(foreign_key="admin_user.id", index=True)
    code_hash: str = Field(max_length=64)
    expires_at: datetime
    consumed_at: datetime | None = Field(default=None)
    attempts: int = Field(default=0)
    created_at: datetime = Field(default_factory=utcnow)


class AdminSession(SQLModel, table=True):
    """管理员会话：仅存 opaque 令牌的 sha256，不存明文。"""

    __tablename__ = "admin_session"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    token_hash: str = Field(max_length=64, unique=True, index=True)
    admin_id: uuid.UUID = Field(foreign_key="admin_user.id", index=True)
    expires_at: datetime
    revoked_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=utcnow)


class AdminApproval(SQLModel, table=True):
    """高风险操作双人复核申请（maker-checker）。"""

    __tablename__ = "admin_approval"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    action: str = Field(max_length=32, index=True)
    target_id: uuid.UUID = Field(index=True)
    school_id: uuid.UUID | None = Field(default=None, foreign_key="school.id", index=True)
    target_status: str | None = Field(default=None, max_length=16)
    reason: str = Field(max_length=300)
    status: str = Field(default="pending", max_length=16, index=True)
    requested_by: str = Field(max_length=64)
    requested_role: str = Field(max_length=16)
    requested_at: datetime = Field(default_factory=utcnow)
    decided_by: str | None = Field(default=None, max_length=64)
    decided_note: str | None = Field(default=None, max_length=300)
    decided_at: datetime | None = Field(default=None)
    executed_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=utcnow)
