"""隐私中心接口的请求与响应模型（字段与 OpenAPI 0.4.0 对齐）。"""

from __future__ import annotations

import uuid

from pydantic import Field, field_validator

from app.core.schemas import CamelModel, UtcDatetime
from app.domains.binding.schemas import BindingOut
from app.domains.consent.schemas import ConsentOut


class PrivacyExportResponseOut(CamelModel):
    request_id: uuid.UUID
    status: str
    download_url: str
    expires_at: UtcDatetime


class PrivacyDeleteRequestIn(CamelModel):
    confirm: bool
    reason: str | None = Field(default=None, max_length=200)

    @field_validator("reason")
    @classmethod
    def _strip_reason(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class PrivacyDeleteResponseOut(CamelModel):
    request_id: uuid.UUID
    status: str
    scheduled_at: UtcDatetime


class PrivacyExportAccountOut(CamelModel):
    user_id: uuid.UUID
    status: str
    email_masked: str | None = None
    created_at: UtcDatetime


class PrivacyExportDeviceOut(CamelModel):
    id: uuid.UUID
    name: str | None = None
    platform: str
    arch: str
    app_version: str = ""
    status: str
    created_at: UtcDatetime
    last_seen_at: UtcDatetime | None = None


class PrivacyExportProfileOut(CamelModel):
    nickname: str
    college: str | None = None


class PrivacyExportPostOut(CamelModel):
    id: uuid.UUID
    school_id: str
    type: str
    title: str
    body: str
    tags: list[str] = Field(default_factory=list)
    starts_at: UtcDatetime
    location: str
    campus_id: str | None = None
    capacity: int
    contact_policy: str
    contact: str = ""
    status: str
    created_at: UtcDatetime
    updated_at: UtcDatetime


class PrivacyExportApplicationOut(CamelModel):
    id: uuid.UUID
    post_id: uuid.UUID
    message: str = ""
    status: str
    note: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None


class PrivacyExportNotificationOut(CamelModel):
    id: uuid.UUID
    type: str
    title: str
    body: str = ""
    link: str | None = None
    read: bool
    created_at: UtcDatetime


class PrivacyExportReportOut(CamelModel):
    id: uuid.UUID
    target_type: str
    target_id: uuid.UUID
    reason: str
    detail: str | None = None
    status: str
    resolution: str | None = None
    created_at: UtcDatetime
    decided_at: UtcDatetime | None = None


class PrivacyExportBundleOut(CamelModel):
    request_id: uuid.UUID
    format_version: str = "1.0"
    generated_at: UtcDatetime
    expires_at: UtcDatetime
    account: PrivacyExportAccountOut
    devices: list[PrivacyExportDeviceOut]
    consents: list[ConsentOut]
    bindings: list[BindingOut]
    profile: PrivacyExportProfileOut | None = None
    posts: list[PrivacyExportPostOut]
    applications: list[PrivacyExportApplicationOut]
    notifications: list[PrivacyExportNotificationOut]
    reports: list[PrivacyExportReportOut]
