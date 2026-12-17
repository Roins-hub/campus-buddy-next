"""P1-C 社区/通知/审核接口的请求与响应模型（字段与 OpenAPI 0.3.0 对齐）。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import Field, field_validator

from app.core.schemas import CamelModel, UtcDatetime, ensure_utc

PostType = Literal["study", "sport", "team", "activity", "help"]
ContactPolicy = Literal["on_accept", "public"]
PostStatus = Literal["pending_review", "published", "rejected", "removed", "closed"]
ApplicationStatus = Literal["pending", "accepted", "rejected", "withdrawn", "removed"]
ApplicationDecision = Literal["accept", "reject"]
ReportTargetType = Literal["post", "user", "application"]
ReportReason = Literal["spam", "abuse", "fraud", "privacy", "inappropriate", "other"]
ModerationDecisionKind = Literal["approve", "reject", "takedown", "ban"]

MAX_TAGS = 5
MAX_TAG_LENGTH = 16


def normalize_tags(tags: list[str] | None) -> list[str]:
    """去空白、去重、保序；校验数量与单标签长度。"""
    result: list[str] = []
    for raw in tags or []:
        tag = raw.strip()
        if not tag:
            continue
        if len(tag) > MAX_TAG_LENGTH:
            raise ValueError(f"标签长度不能超过 {MAX_TAG_LENGTH} 个字符")
        if tag not in result:
            result.append(tag)
    if len(result) > MAX_TAGS:
        raise ValueError(f"标签最多 {MAX_TAGS} 个")
    return result


class _TagMixin(CamelModel):
    @field_validator("tags", check_fields=False)
    @classmethod
    def _normalize_tags(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return normalize_tags(value)


class CommunityPostCreate(_TagMixin):
    type: PostType
    title: str = Field(min_length=2, max_length=60)
    body: str = Field(min_length=4, max_length=1000)
    tags: list[str] | None = None
    starts_at: UtcDatetime
    location: str = Field(min_length=1, max_length=80)
    campus_id: str | None = Field(default=None, max_length=32)
    capacity: int = Field(ge=1, le=100)
    contact: str = Field(min_length=2, max_length=80)
    contact_policy: ContactPolicy = "on_accept"

    @field_validator("title", "body", "location", "contact")
    @classmethod
    def _strip_required(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("必填项不能为空")
        return stripped

    @field_validator("campus_id")
    @classmethod
    def _clean_campus(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class CommunityPostUpdate(_TagMixin):
    type: PostType | None = None
    title: str | None = Field(default=None, min_length=2, max_length=60)
    body: str | None = Field(default=None, min_length=4, max_length=1000)
    tags: list[str] | None = None
    starts_at: UtcDatetime | None = None
    location: str | None = Field(default=None, min_length=1, max_length=80)
    campus_id: str | None = Field(default=None, max_length=32)
    capacity: int | None = Field(default=None, ge=1, le=100)
    contact: str | None = Field(default=None, min_length=2, max_length=80)
    contact_policy: ContactPolicy | None = None

    @field_validator("title", "body", "location", "contact")
    @classmethod
    def _strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            raise ValueError("字段不能为空")
        return stripped

    @field_validator("campus_id")
    @classmethod
    def _clean_campus(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ContactPolicyUpdate(CamelModel):
    contact_policy: ContactPolicy


class CommunityAuthorOut(CamelModel):
    id: uuid.UUID
    nickname: str
    college: str | None = None
    avatar_url: str | None = None


class CommunityPostOut(CamelModel):
    id: uuid.UUID
    school_id: str
    author: CommunityAuthorOut
    type: str
    title: str
    body: str
    tags: list[str] = Field(default_factory=list)
    starts_at: UtcDatetime
    location: str
    campus_id: str | None = None
    capacity: int
    accepted_count: int = 0
    application_count: int = 0
    contact_policy: str
    contact: str | None = None
    status: str
    rejection_reason: str | None = None
    appeal_status: str | None = None
    my_application_status: str = "none"
    created_at: UtcDatetime
    updated_at: UtcDatetime


class PageMeta(CamelModel):
    next_cursor: str | None = None
    has_more: bool = False


class CommunityPostListOut(CamelModel):
    items: list[CommunityPostOut]
    page: PageMeta


class ApplicationCreate(CamelModel):
    message: str = Field(min_length=1, max_length=200)

    @field_validator("message")
    @classmethod
    def _strip_message(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("申请留言不能为空")
        return stripped


class ApplicationDecisionRequest(CamelModel):
    decision: ApplicationDecision
    note: str | None = Field(default=None, max_length=200)


class ApplicationOut(CamelModel):
    id: uuid.UUID
    post_id: uuid.UUID
    applicant_id: uuid.UUID
    message: str | None = None
    status: str
    note: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None


class ApplicationWithApplicantOut(CamelModel):
    id: uuid.UUID
    post_id: uuid.UUID
    applicant_id: uuid.UUID
    applicant_nickname: str
    applicant_college: str | None = None
    message: str | None = None
    status: str
    note: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None


class PostApplicationListOut(CamelModel):
    items: list[ApplicationWithApplicantOut]
    page: PageMeta


class MyApplicationOut(CamelModel):
    id: uuid.UUID
    post_id: uuid.UUID
    applicant_id: uuid.UUID
    message: str | None = None
    status: str
    note: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None
    post: CommunityPostOut


class MyApplicationListOut(CamelModel):
    items: list[MyApplicationOut]
    page: PageMeta


class AppealCreate(CamelModel):
    reason: str = Field(min_length=4, max_length=300)

    @field_validator("reason")
    @classmethod
    def _strip_reason(cls, value: str) -> str:
        stripped = value.strip()
        if len(stripped) < 4:
            raise ValueError("申诉理由至少 4 个字符")
        return stripped


class AppealOut(CamelModel):
    id: uuid.UUID
    post_id: uuid.UUID
    school_id: str
    user_id: uuid.UUID
    reason: str
    status: str
    post_title: str
    post_status: str
    note: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None


class AppealListOut(CamelModel):
    items: list[AppealOut]
    page: PageMeta


class AppealDecisionRequest(CamelModel):
    decision: ApplicationDecision
    note: str | None = Field(default=None, max_length=300)


class UserProfileOut(CamelModel):
    user_id: uuid.UUID
    nickname: str
    college: str | None = None


class UserProfileUpdate(CamelModel):
    nickname: str | None = Field(default=None, min_length=2, max_length=16)
    college: str | None = Field(default=None, max_length=40)

    @field_validator("nickname")
    @classmethod
    def _strip_nickname(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if len(stripped) < 2:
            raise ValueError("昵称长度为 2～16 个字符")
        return stripped

    @field_validator("college")
    @classmethod
    def _strip_college(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class PublicUserProfileOut(CamelModel):
    id: uuid.UUID
    nickname: str
    college: str | None = None


class ReportCreate(CamelModel):
    target_type: ReportTargetType
    target_id: uuid.UUID
    reason: ReportReason
    detail: str | None = Field(default=None, max_length=300)

    @field_validator("detail")
    @classmethod
    def _strip_detail(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ReportOut(CamelModel):
    id: uuid.UUID
    target_type: str
    target_id: uuid.UUID
    reason: str
    status: str
    resolution: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None


class ReportListOut(CamelModel):
    items: list[ReportOut]
    page: PageMeta


class NotificationOut(CamelModel):
    id: uuid.UUID
    type: str
    title: str
    body: str = ""
    read: bool
    link: str | None = None
    created_at: UtcDatetime


class NotificationListOut(CamelModel):
    items: list[NotificationOut]
    unread: int
    page: PageMeta | None = None


class ReadAllOut(CamelModel):
    updated: int


class ModerationItemOut(CamelModel):
    id: uuid.UUID
    target_type: str
    target_id: uuid.UUID
    school_id: str
    risk_score: float
    matched_rules: list[str] = Field(default_factory=list)
    status: str
    preview: str = ""
    content: dict[str, Any] | None = None
    decision: str | None = None
    decision_reason: str | None = None
    decision_note: str | None = None
    decided_by: str | None = None
    decided_at: UtcDatetime | None = None
    created_at: UtcDatetime


class ModerationListOut(CamelModel):
    items: list[ModerationItemOut]
    page: PageMeta


class ModerationDecisionRequest(CamelModel):
    decision: ModerationDecisionKind
    reason: str = Field(min_length=1, max_length=200)
    note: str | None = Field(default=None, max_length=300)

    @field_validator("reason")
    @classmethod
    def _strip_reason(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("处置理由不能为空")
        return stripped


class ModerationBatchDecisionRequest(CamelModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=50)
    decision: ModerationDecisionKind
    reason: str = Field(min_length=1, max_length=200)
    note: str | None = Field(default=None, max_length=300)

    @field_validator("reason")
    @classmethod
    def _strip_reason(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("处置理由不能为空")
        return stripped


class ModerationBatchErrorOut(CamelModel):
    id: uuid.UUID
    kind: str
    message: str


class ModerationBatchResultOut(CamelModel):
    items: list[ModerationItemOut]
    errors: list[ModerationBatchErrorOut]


class AuditLogOut(CamelModel):
    id: uuid.UUID
    school_id: str | None = None
    actor_type: str
    actor_id: str
    action: str
    target: str = ""
    detail: dict[str, Any] | None = None
    created_at: UtcDatetime


class AuditLogListOut(CamelModel):
    items: list[AuditLogOut]
    page: PageMeta


def as_utc_dt(value: datetime) -> datetime:
    return ensure_utc(value)
