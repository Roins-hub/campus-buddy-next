from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Column, UniqueConstraint
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class CommunityUserProfile(SQLModel, table=True):
    """社区展示资料：匿名昵称（自动生成）+ 自填学院（可空）。不存学号/邮箱。"""

    __tablename__ = "community_user_profile"

    user_id: uuid.UUID = Field(foreign_key="app_user.id", primary_key=True)
    nickname: str = Field(max_length=24)
    college: str | None = Field(default=None, max_length=40)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class CommunityPost(SQLModel, table=True):
    __tablename__ = "community_post"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    author_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    type: str = Field(max_length=16)
    title: str = Field(max_length=60)
    body: str = Field(max_length=1000)
    tags: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    starts_at: datetime
    location: str = Field(max_length=80)
    campus_id: str | None = Field(default=None, max_length=32)
    capacity: int
    # 联系方式独立字段，不进入正文；按 contact_policy 与申请状态控制可见性
    contact: str = Field(max_length=80)
    contact_policy: str = Field(default="on_accept", max_length=16)
    status: str = Field(default="pending_review", max_length=16, index=True)
    rejection_reason: str | None = Field(default=None, max_length=300)
    published_at: datetime | None = None
    closed_at: datetime | None = None
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class PostApplication(SQLModel, table=True):
    __tablename__ = "post_application"
    __table_args__ = (
        UniqueConstraint("post_id", "applicant_id", name="uq_application_post_applicant"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    post_id: uuid.UUID = Field(foreign_key="community_post.id", index=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    applicant_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    message: str = Field(max_length=200)
    status: str = Field(default="pending", max_length=16)
    note: str | None = Field(default=None, max_length=200)
    created_at: datetime = Field(default_factory=utcnow)
    decided_at: datetime | None = None


class CommunityReport(SQLModel, table=True):
    __tablename__ = "community_report"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    reporter_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    target_type: str = Field(max_length=16)
    target_id: uuid.UUID = Field(index=True)
    reason: str = Field(max_length=16)
    detail: str | None = Field(default=None, max_length=300)
    status: str = Field(default="open", max_length=16)
    resolution: str | None = Field(default=None, max_length=200)
    created_at: datetime = Field(default_factory=utcnow)
    decided_at: datetime | None = None


class CommunityAppeal(SQLModel, table=True):
    __tablename__ = "community_appeal"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    post_id: uuid.UUID = Field(foreign_key="community_post.id", index=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    reason: str = Field(max_length=300)
    status: str = Field(default="pending", max_length=16)
    note: str | None = Field(default=None, max_length=300)
    created_at: datetime = Field(default_factory=utcnow)
    decided_at: datetime | None = None


class Notification(SQLModel, table=True):
    __tablename__ = "notification"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    type: str = Field(max_length=32)
    title: str = Field(max_length=80)
    body: str = Field(default="", max_length=300)
    link: str | None = Field(default=None, max_length=200)
    read: bool = Field(default=False)
    created_at: datetime = Field(default_factory=utcnow)
    read_at: datetime | None = None


class EmailOutbox(SQLModel, table=True):
    """通知邮件发件箱：与站内通知同事务写入，后台任务异步投递（失败重试，超上限置 failed）。"""

    __tablename__ = "email_outbox"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    subject: str = Field(max_length=200)
    body: str = Field(max_length=1000)
    status: str = Field(default="pending", max_length=16, index=True)
    attempts: int = Field(default=0)
    last_error: str | None = Field(default=None, max_length=300)
    created_at: datetime = Field(default_factory=utcnow)
    sent_at: datetime | None = None


class ModerationItem(SQLModel, table=True):
    __tablename__ = "moderation_item"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    target_type: str = Field(max_length=16)
    target_id: uuid.UUID = Field(index=True)
    risk_score: float = Field(default=0.0)
    matched_rules: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    status: str = Field(default="pending", max_length=16, index=True)
    # 脱敏预览：不含联系方式
    preview: str = Field(default="", max_length=200)
    # 管理台复核快照（帖子字段或举报字段）；审计日志不落正文全文
    content: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    decision: str | None = Field(default=None, max_length=16)
    decision_reason: str | None = Field(default=None, max_length=200)
    decision_note: str | None = Field(default=None, max_length=300)
    decided_by: str | None = Field(default=None, max_length=64)
    decided_at: datetime | None = None
    created_at: datetime = Field(default_factory=utcnow)


class AuditLog(SQLModel, table=True):
    __tablename__ = "audit_log"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    school_id: uuid.UUID | None = Field(default=None, foreign_key="school.id", index=True)
    actor_type: str = Field(max_length=16)
    actor_id: str = Field(max_length=64)
    action: str = Field(max_length=80, index=True)
    target: str = Field(default="", max_length=120)
    detail: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=utcnow)
