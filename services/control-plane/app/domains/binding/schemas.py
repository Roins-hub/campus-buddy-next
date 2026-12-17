from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import Field, field_validator

from app.core.schemas import CamelModel, UtcDatetime


class BindingAttestRequest(CamelModel):
    school_id: str = Field(min_length=1, max_length=64)
    adapter_id: str = Field(min_length=1, max_length=64)
    subject_ref: str = Field(min_length=16, max_length=64)
    masked_subject: str = Field(max_length=32)
    # 保留请求原文用于签名校验，避免 datetime 解析改写格式导致验签失败
    verified_at: str = Field(min_length=10, max_length=64)
    device_signature: str = Field(min_length=16)

    @field_validator("verified_at")
    @classmethod
    def _validate_verified_at(cls, value: str) -> str:
        try:
            datetime.fromisoformat(value)
        except ValueError as exc:
            raise ValueError("verifiedAt 必须是 ISO-8601 时间字符串") from exc
        return value


class BindingOut(CamelModel):
    id: uuid.UUID
    school_id: uuid.UUID
    adapter_id: str
    subject_ref: str
    masked_subject: str
    verified_at: UtcDatetime
    expires_at: UtcDatetime | None = None
    status: Literal["active", "expired", "revoked"]


class BindingListResponse(CamelModel):
    items: list[BindingOut]


def parse_verified_at(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def binding_canonical_payload(
    *, school_id: str, adapter_id: str, subject_ref: str, masked_subject: str, verified_at: str
) -> str:
    """与 OpenAPI BindingAttestRequest 描述一致的 canonical 签名原文。"""
    return (
        f"campus-buddy-binding-v1\n{school_id}\n{adapter_id}\n"
        f"{subject_ref}\n{masked_subject}\n{verified_at}"
    )
