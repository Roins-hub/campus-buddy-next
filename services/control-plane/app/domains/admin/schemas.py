"""管理台学校管理、内容配置、管理员账号、双人复核与审计接口的请求/响应模型（字段与 OpenAPI 0.7.0 对齐）。"""

from __future__ import annotations

import re
import uuid
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.core.schemas import CamelModel, UtcDatetime
from app.core.security import is_valid_email
from app.domains.school.schemas import CampusOut, PageMeta

SchoolStatus = Literal["draft", "pilot", "active", "suspended"]

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")
DOMAIN_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
CAMPUS_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
CAPABILITY_RE = re.compile(r"^[a-z][a-z0-9_.-]{0,63}$")

MAX_DOMAINS = 20
MAX_CAPABILITIES = 64


def normalize_domains(values: list[str] | None) -> list[str] | None:
    if values is None:
        return None
    result: list[str] = []
    for raw in values:
        domain = raw.strip().lower()
        if not domain:
            raise ValueError("域名不能为空")
        if "://" in domain or "/" in domain or " " in domain:
            raise ValueError("域名不能包含协议、路径或空格")
        if not DOMAIN_RE.fullmatch(domain):
            raise ValueError(f"域名格式不正确：{raw}")
        if domain not in result:
            result.append(domain)
    if len(result) > MAX_DOMAINS:
        raise ValueError(f"域名最多 {MAX_DOMAINS} 个")
    return result


def normalize_capabilities(values: list[str] | None) -> list[str] | None:
    if values is None:
        return None
    result: list[str] = []
    for raw in values:
        item = raw.strip()
        if not item:
            raise ValueError("能力标识不能为空")
        if not CAPABILITY_RE.fullmatch(item):
            raise ValueError(f"能力标识格式不正确：{raw}")
        if item not in result:
            result.append(item)
    if len(result) > MAX_CAPABILITIES:
        raise ValueError(f"能力标识最多 {MAX_CAPABILITIES} 个")
    return result


class CampusIn(CamelModel):
    id: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=40)
    code: str | None = Field(default=None, max_length=16)

    @field_validator("id")
    @classmethod
    def _clean_id(cls, value: str) -> str:
        stripped = value.strip()
        if not CAMPUS_ID_RE.fullmatch(stripped):
            raise ValueError("校区 ID 只能包含小写字母、数字、下划线与连字符（1～32 位）")
        return stripped

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("校区名称不能为空")
        return stripped

    @field_validator("code")
    @classmethod
    def _clean_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


def normalize_campuses(values: list[CampusIn] | None) -> list[CampusIn] | None:
    if values is None:
        return None
    seen: set[str] = set()
    for campus in values:
        if campus.id in seen:
            raise ValueError(f"校区 ID 重复：{campus.id}")
        seen.add(campus.id)
    return values


class SchoolPolicyIn(CamelModel):
    allow_cloud_orchestration: bool | None = None
    allow_telemetry: bool | None = None
    allow_offline_cache: bool | None = None
    model_allowlist: list[str] | None = None
    content_retention_days: int | None = Field(default=None, ge=0, le=365)

    @field_validator("model_allowlist")
    @classmethod
    def _clean_models(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        result: list[str] = []
        for raw in value:
            item = raw.strip()
            if not item:
                raise ValueError("模型标识不能为空")
            if len(item) > 64:
                raise ValueError("模型标识最长 64 个字符")
            if item not in result:
                result.append(item)
        return result

    def to_policy_dict(self) -> dict[str, Any]:
        """转为契约 SchoolPolicy 的 camelCase 字段（只包含显式提供的字段）。"""
        mapping = {
            "allow_cloud_orchestration": "allowCloudOrchestration",
            "allow_telemetry": "allowTelemetry",
            "allow_offline_cache": "allowOfflineCache",
            "model_allowlist": "modelAllowlist",
            "content_retention_days": "contentRetentionDays",
        }
        data = self.model_dump(exclude_none=True)
        return {mapping[key]: value for key, value in data.items() if key in mapping}


USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")


class AdminLoginIn(CamelModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)
    # 已启用 TOTP 两步验证的管理员登录时必填
    totp_code: str | None = Field(default=None, max_length=16)


class AdminPrincipalOut(CamelModel):
    actor_id: str
    actor_type: str = "admin"
    role: str
    auth_kind: str
    school_id: uuid.UUID | None = None
    display_name: str | None = None
    username: str | None = None
    mfa_enabled: bool | None = None


class AdminUserOut(CamelModel):
    id: uuid.UUID
    username: str
    role: str
    school_id: uuid.UUID | None = None
    display_name: str | None = None
    email_masked: str | None = None
    mfa_enabled: bool = False
    status: str
    created_at: UtcDatetime
    updated_at: UtcDatetime
    last_login_at: UtcDatetime | None = None


class AdminUserListOut(CamelModel):
    items: list[AdminUserOut]
    page: PageMeta


class AdminSessionOut(CamelModel):
    token: str
    expires_at: UtcDatetime
    admin: AdminUserOut


class AdminUserCreateIn(CamelModel):
    username: str
    password: str = Field(min_length=8, max_length=128)
    role: Literal["platform_admin", "school_admin"]
    school_id: uuid.UUID | None = None
    display_name: str | None = Field(default=None, max_length=64)
    email: str | None = Field(default=None, max_length=254)

    @field_validator("username")
    @classmethod
    def _clean_username(cls, value: str) -> str:
        stripped = value.strip().lower()
        if not USERNAME_RE.fullmatch(stripped):
            raise ValueError(
                "用户名需为 3～32 位小写字母、数字、点、下划线或连字符，且以字母或数字开头"
            )
        return stripped

    @field_validator("password")
    @classmethod
    def _check_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("密码不能全为空白")
        return value

    @field_validator("display_name")
    @classmethod
    def _clean_display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip().lower()
        if not stripped:
            return None
        if not is_valid_email(stripped):
            raise ValueError("邮箱格式不正确")
        return stripped

    @model_validator(mode="after")
    def _check_role_school(self) -> AdminUserCreateIn:
        if self.role == "school_admin" and self.school_id is None:
            raise ValueError("school_admin 必须绑定学校（schoolId）")
        if self.role == "platform_admin" and self.school_id is not None:
            raise ValueError("platform_admin 不可绑定学校")
        return self


class AdminUserUpdateIn(CamelModel):
    status: Literal["active", "disabled"] | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)
    display_name: str | None = Field(default=None, max_length=64)
    email: str | None = Field(default=None, max_length=254)

    @model_validator(mode="after")
    def _require_any_field(self) -> AdminUserUpdateIn:
        if not self.model_fields_set:
            raise ValueError("至少提供一个需要更新的字段")
        return self

    @field_validator("password")
    @classmethod
    def _check_password(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("密码不能全为空白")
        return value

    @field_validator("display_name")
    @classmethod
    def _clean_display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip().lower()
        if not stripped:
            return None
        if not is_valid_email(stripped):
            raise ValueError("邮箱格式不正确")
        return stripped


class AdminMessageOut(CamelModel):
    message: str


class AdminPasswordForgotIn(CamelModel):
    username: str = Field(min_length=1, max_length=64)


class AdminPasswordResetIn(CamelModel):
    username: str = Field(min_length=1, max_length=64)
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def _check_new_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("密码不能全为空白")
        return value


class AdminMfaSetupIn(CamelModel):
    password: str = Field(min_length=1, max_length=128)


class AdminMfaSetupOut(CamelModel):
    secret: str
    otpauth_uri: str
    issuer: str
    account_name: str


class AdminMfaEnableIn(CamelModel):
    code: str = Field(min_length=6, max_length=12)


class AdminMfaDisableIn(CamelModel):
    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=12)


class AdminMfaStatusOut(CamelModel):
    enabled: bool


ApprovalAction = Literal["school.status.change", "release.desktop.rollback"]


class ApprovalCreateIn(CamelModel):
    action: ApprovalAction
    target_id: uuid.UUID
    reason: str = Field(min_length=1, max_length=300)
    target_status: SchoolStatus | None = None

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("申请原因不能为空")
        return stripped

    @model_validator(mode="after")
    def _check_action_fields(self) -> ApprovalCreateIn:
        if self.action == "school.status.change":
            if self.target_status is None:
                raise ValueError("school.status.change 必须提供 targetStatus")
        elif self.target_status is not None:
            raise ValueError("release.desktop.rollback 不支持 targetStatus")
        return self


class ApprovalDecisionIn(CamelModel):
    note: str | None = Field(default=None, max_length=300)

    @field_validator("note")
    @classmethod
    def _clean_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ApprovalOut(CamelModel):
    id: uuid.UUID
    action: str
    target_id: uuid.UUID
    school_id: uuid.UUID | None = None
    target_status: str | None = None
    reason: str
    status: str
    requested_by: str
    requested_by_role: str
    requested_at: UtcDatetime
    decided_by: str | None = None
    decided_note: str | None = None
    decided_at: UtcDatetime | None = None
    executed_at: UtcDatetime | None = None
    created_at: UtcDatetime


class ApprovalListOut(CamelModel):
    items: list[ApprovalOut]
    page: PageMeta


class AdminSchoolOut(CamelModel):
    id: uuid.UUID
    slug: str
    name: str
    short_name: str
    city: str | None = None
    domains: list[str] = Field(default_factory=list)
    status: str
    source: str = "platform"
    campuses: list[CampusOut]
    policy: dict[str, Any]
    profile_version: str | None = None
    min_client: str | None = None
    capabilities: list[str] = Field(default_factory=list)
    signature_required: bool | None = None
    profile_published_at: UtcDatetime | None = None
    created_at: UtcDatetime
    updated_at: UtcDatetime


class AdminSchoolListOut(CamelModel):
    items: list[AdminSchoolOut]
    page: PageMeta


class SchoolCreateIn(CamelModel):
    slug: str
    name: str = Field(min_length=1, max_length=80)
    short_name: str = Field(min_length=1, max_length=24)
    city: str | None = Field(default=None, max_length=40)
    domains: list[str] | None = None
    campuses: list[CampusIn] | None = None
    policy: SchoolPolicyIn | None = None
    status: SchoolStatus = "draft"
    profile_version: str | None = Field(default=None, min_length=1, max_length=32)
    min_client: str | None = Field(default=None, min_length=1, max_length=32)
    capabilities: list[str] | None = None
    signature_required: bool | None = None
    download_url: str | None = Field(default=None, max_length=500)

    @field_validator("slug")
    @classmethod
    def _clean_slug(cls, value: str) -> str:
        stripped = value.strip().lower()
        if not SLUG_RE.fullmatch(stripped):
            raise ValueError("slug 只能包含小写字母、数字与连字符（2～63 位）")
        return stripped

    @field_validator("name", "short_name")
    @classmethod
    def _clean_required(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("必填项不能为空")
        return stripped

    @field_validator("city")
    @classmethod
    def _clean_city(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("domains")
    @classmethod
    def _clean_domains(cls, value: list[str] | None) -> list[str] | None:
        return normalize_domains(value)

    @field_validator("campuses")
    @classmethod
    def _clean_campuses(cls, value: list[CampusIn] | None) -> list[CampusIn] | None:
        return normalize_campuses(value)

    @field_validator("capabilities")
    @classmethod
    def _clean_capabilities(cls, value: list[str] | None) -> list[str] | None:
        return normalize_capabilities(value)

    @field_validator("profile_version", "min_client")
    @classmethod
    def _clean_version(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            raise ValueError("profile 版本不能为空")
        return stripped

    @field_validator("download_url")
    @classmethod
    def _clean_download_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            return None
        if not stripped.startswith(("http://", "https://")):
            raise ValueError("downloadUrl 必须是 http(s) 地址")
        return stripped


class SchoolUpdateIn(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    short_name: str | None = Field(default=None, min_length=1, max_length=24)
    city: str | None = Field(default=None, max_length=40)
    domains: list[str] | None = None
    campuses: list[CampusIn] | None = None
    policy: SchoolPolicyIn | None = None
    status: SchoolStatus | None = None
    profile_version: str | None = Field(default=None, min_length=1, max_length=32)
    min_client: str | None = Field(default=None, min_length=1, max_length=32)
    capabilities: list[str] | None = None
    signature_required: bool | None = None
    download_url: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _require_any_field(self) -> SchoolUpdateIn:
        if not self.model_fields_set:
            raise ValueError("至少提供一个需要更新的字段")
        return self

    @field_validator("name", "short_name")
    @classmethod
    def _clean_optional_required(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            raise ValueError("字段不能为空")
        return stripped

    @field_validator("city")
    @classmethod
    def _clean_city(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("domains")
    @classmethod
    def _clean_domains(cls, value: list[str] | None) -> list[str] | None:
        return normalize_domains(value)

    @field_validator("campuses")
    @classmethod
    def _clean_campuses(cls, value: list[CampusIn] | None) -> list[CampusIn] | None:
        return normalize_campuses(value)

    @field_validator("capabilities")
    @classmethod
    def _clean_capabilities(cls, value: list[str] | None) -> list[str] | None:
        return normalize_capabilities(value)

    @field_validator("profile_version", "min_client")
    @classmethod
    def _clean_version(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            raise ValueError("profile 版本不能为空")
        return stripped

    @field_validator("download_url")
    @classmethod
    def _clean_download_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            return None
        if not stripped.startswith(("http://", "https://")):
            raise ValueError("downloadUrl 必须是 http(s) 地址")
        return stripped
