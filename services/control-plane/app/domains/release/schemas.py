"""桌面发布通道请求/响应模型（字段与 OpenAPI 0.6.0 对齐，见 ADR-0012）。"""

from __future__ import annotations

import base64
import binascii
import re
import uuid
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator

from app.core.schemas import CamelModel, UtcDatetime
from app.domains.school.schemas import PageMeta

Platform = Literal["win32", "darwin", "linux"]
Arch = Literal["x64", "arm64"]
ReleaseChannel = Literal["stable", "beta"]
ReleaseStatus = Literal["active", "revoked"]
UpdateDirection = Literal["upgrade", "rollback"]

SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
SHA256_RE = re.compile(r"^[a-f0-9]{64}$")


def validate_semver(value: str) -> str:
    stripped = value.strip()
    if not SEMVER_RE.fullmatch(stripped):
        raise ValueError("version 必须为 semver（如 0.2.0 或 0.2.0-beta.1）")
    return stripped


class DesktopReleaseOut(CamelModel):
    id: uuid.UUID
    platform: Platform
    arch: Arch
    channel: ReleaseChannel
    version: str
    download_url: str
    sha256: str
    signature: str
    size_bytes: int | None = None
    rollout_percent: int
    status: ReleaseStatus
    release_notes: str | None = None
    published_by: str | None = None
    published_at: UtcDatetime
    created_at: UtcDatetime
    updated_at: UtcDatetime


class DesktopReleaseListOut(CamelModel):
    items: list[DesktopReleaseOut]
    page: PageMeta


class DesktopReleaseCreateIn(CamelModel):
    platform: Platform
    arch: Arch
    channel: ReleaseChannel
    version: str = Field(min_length=5, max_length=32)
    download_url: str = Field(min_length=1, max_length=500)
    sha256: str = Field(min_length=64, max_length=64)
    signature: str = Field(min_length=16, max_length=512)
    size_bytes: int | None = Field(default=None, ge=1)
    rollout_percent: int = Field(default=100, ge=0, le=100)
    release_notes: str | None = Field(default=None, max_length=500)

    @field_validator("version")
    @classmethod
    def _clean_version(cls, value: str) -> str:
        return validate_semver(value)

    @field_validator("download_url")
    @classmethod
    def _clean_url(cls, value: str) -> str:
        stripped = value.strip()
        parsed = urlsplit(stripped)
        if (
            parsed.scheme != "https"
            or not parsed.netloc
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path in {"", "/"}
        ):
            raise ValueError("downloadUrl 必须是不含凭据的 https 下载地址")
        return stripped

    @field_validator("sha256")
    @classmethod
    def _clean_sha256(cls, value: str) -> str:
        stripped = value.strip()
        if not SHA256_RE.fullmatch(stripped):
            raise ValueError("sha256 必须是 64 位小写十六进制字符串")
        return stripped

    @field_validator("signature")
    @classmethod
    def _clean_signature(cls, value: str) -> str:
        stripped = value.strip()
        try:
            raw = base64.b64decode(stripped, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("signature 必须是有效的 base64") from exc
        if len(raw) != 64:
            raise ValueError("signature 必须是 Ed25519 签名（base64 的 64 字节）")
        return stripped

    @field_validator("release_notes")
    @classmethod
    def _clean_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class DesktopReleaseUpdateIn(CamelModel):
    rollout_percent: int | None = Field(default=None, ge=0, le=100)
    status: ReleaseStatus | None = None
    release_notes: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _require_any_field(self) -> DesktopReleaseUpdateIn:
        if not self.model_fields_set:
            raise ValueError("至少提供一个需要更新的字段")
        return self

    @field_validator("release_notes")
    @classmethod
    def _clean_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class DesktopUpdateReleaseOut(CamelModel):
    release_id: uuid.UUID
    version: str
    channel: ReleaseChannel
    platform: Platform
    arch: Arch
    download_url: str
    sha256: str
    signature: str
    size_bytes: int | None = None
    release_notes: str | None = None
    published_at: UtcDatetime
    direction: UpdateDirection
    rollout_percent: int


class DesktopUpdateCheckOut(CamelModel):
    available: bool
    current_version: str
    channel: ReleaseChannel
    release: DesktopUpdateReleaseOut | None = None
