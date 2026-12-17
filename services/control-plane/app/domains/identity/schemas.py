from __future__ import annotations

import uuid
from typing import Literal

from pydantic import Field, field_validator

from app.core.schemas import CamelModel, UtcDatetime
from app.core.security import is_valid_email, normalize_email


class DeviceRegisterRequest(CamelModel):
    public_key: str = Field(min_length=32, max_length=256)
    platform: Literal["win32", "darwin", "linux"]
    arch: Literal["x64", "arm64"]
    app_version: str = Field(max_length=32)
    device_name: str | None = Field(default=None, max_length=60)


class DeviceRegisterResponse(CamelModel):
    device_id: uuid.UUID
    registration_token: str
    expires_at: UtcDatetime


class DeviceChallengeRequest(CamelModel):
    device_id: uuid.UUID


class DeviceChallengeResponse(CamelModel):
    challenge: str
    expires_at: UtcDatetime


class DeviceTokenRequest(CamelModel):
    device_id: uuid.UUID
    challenge: str = Field(min_length=8)
    signature: str = Field(min_length=16)


class RefreshRequest(CamelModel):
    device_id: uuid.UUID
    refresh_token: str = Field(min_length=16)
    signature: str = Field(min_length=16)


class TokenPair(CamelModel):
    access_token: str
    refresh_token: str
    expires_in: int
    token_type: Literal["Bearer"] = "Bearer"


class EmailCodeRequest(CamelModel):
    email: str = Field(max_length=254)
    purpose: Literal["bind_email", "login"]

    @field_validator("email")
    @classmethod
    def _validate_email(cls, value: str) -> str:
        normalized = normalize_email(value)
        if not is_valid_email(normalized):
            raise ValueError("邮箱格式不正确")
        return normalized


class EmailCodeResponse(CamelModel):
    expires_in: int


class EmailVerifyRequest(CamelModel):
    email: str = Field(max_length=254)
    code: str = Field(pattern=r"^[0-9]{4,8}$")
    purpose: Literal["bind_email", "login"]

    @field_validator("email")
    @classmethod
    def _validate_email(cls, value: str) -> str:
        normalized = normalize_email(value)
        if not is_valid_email(normalized):
            raise ValueError("邮箱格式不正确")
        return normalized


class EmailVerifyResponse(CamelModel):
    user_id: uuid.UUID
    email_masked: str
    tokens: TokenPair | None = None


class CurrentUser(CamelModel):
    user_id: uuid.UUID
    email_masked: str | None = None
    created_at: UtcDatetime
