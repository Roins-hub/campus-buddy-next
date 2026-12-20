from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import UniqueConstraint
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class AppUser(SQLModel, table=True):
    __tablename__ = "app_user"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    status: str = Field(default="active", max_length=16)
    # 邮箱只保存 HMAC 摘要与掩码，不保存明文；密文仅用于发送验证码/通知邮件（AES-GCM）
    email_hash: str | None = Field(default=None, max_length=64, unique=True, index=True)
    email_masked: str | None = Field(default=None, max_length=64)
    email_encrypted: str | None = Field(default=None, max_length=1024)
    # 社区违规封禁时间（P1-C）；非空表示账号被封禁
    banned_at: datetime | None = None
    # 账号注销时间（P1-D）；非空表示账号已匿名化且不可登录，等待到期硬删
    deleted_at: datetime | None = None
    created_at: datetime = Field(default_factory=utcnow)


class UserIdentity(SQLModel, table=True):
    __tablename__ = "user_identity"
    __table_args__ = (UniqueConstraint("provider", "subject_hash", name="uq_identity_provider_subject"),)

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    provider: str = Field(max_length=32)
    subject_hash: str = Field(max_length=64)
    created_at: datetime = Field(default_factory=utcnow)


class Device(SQLModel, table=True):
    __tablename__ = "device"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    name: str | None = Field(default=None, max_length=60)
    platform: str = Field(max_length=16)
    arch: str = Field(max_length=16)
    # base64 编码的 32 字节 Ed25519 原始公钥
    public_key: str = Field(max_length=256, unique=True, index=True)
    app_version: str = Field(default="", max_length=32)
    status: str = Field(default="active", max_length=16)
    registration_token_hash: str | None = Field(default=None, max_length=64)
    registration_expires_at: datetime | None = None
    created_at: datetime = Field(default_factory=utcnow)
    last_seen_at: datetime | None = None
    revoked_at: datetime | None = None


class DeviceChallenge(SQLModel, table=True):
    __tablename__ = "device_challenge"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    device_id: uuid.UUID = Field(foreign_key="device.id", index=True)
    challenge_hash: str = Field(max_length=64, index=True)
    expires_at: datetime
    used_at: datetime | None = None
    created_at: datetime = Field(default_factory=utcnow)


class AuthSession(SQLModel, table=True):
    __tablename__ = "auth_session"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    device_id: uuid.UUID = Field(foreign_key="device.id", index=True)
    refresh_token_hash: str = Field(max_length=64, unique=True, index=True)
    refresh_expires_at: datetime
    created_at: datetime = Field(default_factory=utcnow)
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None


class EmailCode(SQLModel, table=True):
    __tablename__ = "email_code"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    email_hash: str = Field(max_length=64, index=True)
    purpose: str = Field(max_length=16)
    code_hash: str = Field(max_length=64)
    expires_at: datetime
    consumed_at: datetime | None = None
    attempts: int = Field(default=0)
    created_at: datetime = Field(default_factory=utcnow)
