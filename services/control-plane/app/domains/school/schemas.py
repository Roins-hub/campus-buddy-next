from __future__ import annotations

import ipaddress
import re
import uuid
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import Field, field_validator

from app.core.schemas import CamelModel, UtcDatetime

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")
DOMAIN_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
CAMPUS_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
SAFE_PATH_RE = re.compile(r"^/[A-Za-z0-9._~%\-/]*$")
# P1-I：自助适配器协议族 kit 与字段映射/学期编码（见 ADR-0016）
SUPPORTED_KITS = ("jwglxt_v9", "jwglxt_v9_json")
DEFAULT_KIT = "jwglxt_v9"
DEFAULT_FIELD_MAP = {
    "courseName": "kcmc",
    "teacher": "xm",
    "weekday": "xqj",
    "periods": "jcs",
    "weeks": "zcd",
    "location": "cdmc",
}
DEFAULT_TERM_ENCODING = {"1": "3", "2": "12", "3": "16"}
FIELD_MAP_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,31}$")
TERM_CODE_RE = re.compile(r"^[0-9]{1,3}$")
_PRIVATE_HOST_SUFFIXES = (
    ".localhost",
    ".local",
    ".internal",
    ".lan",
    ".home",
    ".home.arpa",
    ".corp",
    ".intranet",
    ".private",
)


class CampusOut(CamelModel):
    id: str
    name: str
    code: str | None = None


class SchoolOut(CamelModel):
    id: uuid.UUID
    slug: str
    name: str
    short_name: str
    city: str | None = None
    domains: list[str] | None = None
    status: str
    source: str = "platform"
    campuses: list[CampusOut]
    policy: dict[str, Any]


class PageMeta(CamelModel):
    next_cursor: str | None = None
    has_more: bool


class SchoolListResponse(CamelModel):
    items: list[SchoolOut]
    page: PageMeta


class SchoolProfileSummaryOut(CamelModel):
    school_id: str
    profile_version: str
    min_client: str
    capabilities: list[str]
    signature_required: bool
    download_url: str | None = None


class ConnectorReleaseOut(CamelModel):
    id: uuid.UUID
    version: str
    platform: str
    arch: str
    url: str
    sha256: str
    size_bytes: int
    channel: str
    min_client: str
    published_at: UtcDatetime


class ConnectorReleaseListResponse(CamelModel):
    items: list[ConnectorReleaseOut]


# ---------------------------------------------------------------------------
# P1-G 用户自建学校与自助适配器配置（见 ADR-0014）
# ---------------------------------------------------------------------------
def validate_public_https_url(raw: str, field: str) -> str:
    """自助适配器 URL 校验：必须 https，主机为公网域名（拒绝 IP/localhost/私有域/非 443 端口）。"""
    value = raw.strip()
    if len(value) > 300:
        raise ValueError(f"{field} 最长 300 个字符")
    parsed = urlparse(value)
    if parsed.scheme.lower() != "https":
        raise ValueError(f"{field} 必须为 https 地址")
    if parsed.username or parsed.password:
        raise ValueError(f"{field} 不允许包含用户名或密码")
    if parsed.query or parsed.fragment:
        raise ValueError(f"{field} 不允许包含查询参数或片段")
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError(f"{field} 端口不合法") from exc
    if port is not None and port != 443:
        raise ValueError(f"{field} 仅允许默认 https 端口（443）")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError(f"{field} 缺少主机名")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise ValueError(f"{field} 不允许使用 IP 地址，请填写公网域名")
    if host == "localhost" or host.endswith(_PRIVATE_HOST_SUFFIXES):
        raise ValueError(f"{field} 不允许使用本机或内网域名")
    if not DOMAIN_RE.fullmatch(host):
        raise ValueError(f"{field} 主机名格式不正确（需为公网域名）")
    # 顶级域不能是纯数字，避免十六进制/十进制 IP 变体绕过
    tld = host.rsplit(".", 1)[-1]
    if tld.isdigit() or len(tld) < 2 or not tld.isalpha():
        raise ValueError(f"{field} 顶级域不合法")
    return value


def validate_safe_path(raw: str, field: str) -> str:
    value = raw.strip()
    if not value.startswith("/"):
        raise ValueError(f"{field} 必须以 / 开头")
    if len(value) > 200:
        raise ValueError(f"{field} 最长 200 个字符")
    if "//" in value or ".." in value or "\\" in value:
        raise ValueError(f"{field} 不允许包含 //、.. 或反斜杠")
    if not SAFE_PATH_RE.fullmatch(value):
        raise ValueError(f"{field} 只能包含安全路径字符")
    return value


def normalize_self_domains(values: list[str] | None) -> list[str] | None:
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
    if len(result) > 20:
        raise ValueError("域名最多 20 个")
    return result


class SchoolSelfCampusIn(CamelModel):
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


class SchoolSelfAdapterConfig(CamelModel):
    auth_mode: Literal["cas", "jw_password"]
    auth_entry_url: str
    academic_base_url: str
    captcha_type: Literal["none", "image", "slider", "sms"] = "none"
    kit: Literal["jwglxt_v9", "jwglxt_v9_json"] = DEFAULT_KIT
    schedule_path: str | None = None
    grades_path: str | None = None
    exams_path: str | None = None
    field_map: dict[str, str] | None = None
    term_encoding: dict[str, str] | None = None

    @field_validator("auth_entry_url")
    @classmethod
    def _check_auth_url(cls, value: str) -> str:
        return validate_public_https_url(value, "authEntryUrl")

    @field_validator("academic_base_url")
    @classmethod
    def _check_academic_url(cls, value: str) -> str:
        return validate_public_https_url(value, "academicBaseUrl")

    @field_validator("schedule_path", "grades_path", "exams_path")
    @classmethod
    def _check_path(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            return None
        return validate_safe_path(stripped, "路径")

    @field_validator("field_map")
    @classmethod
    def _check_field_map(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        if value is None:
            return None
        if not value:
            return None
        cleaned: dict[str, str] = {}
        for key, raw in value.items():
            if key not in DEFAULT_FIELD_MAP:
                raise ValueError(
                    f"fieldMap 仅支持字段：{', '.join(DEFAULT_FIELD_MAP.keys())}"
                )
            item = raw.strip()
            if not FIELD_MAP_KEY_RE.fullmatch(item):
                raise ValueError(
                    f"fieldMap.{key} 需为字母或下划线开头、仅含字母数字下划线的 1～32 位标识符"
                )
            cleaned[key] = item
        return cleaned

    @field_validator("term_encoding")
    @classmethod
    def _check_term_encoding(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        if value is None:
            return None
        if not value:
            return None
        cleaned: dict[str, str] = {}
        for key, raw in value.items():
            if key not in DEFAULT_TERM_ENCODING:
                raise ValueError("termEncoding 仅支持学期键 1、2、3")
            item = raw.strip()
            if not TERM_CODE_RE.fullmatch(item):
                raise ValueError(f"termEncoding.{key} 需为 1～3 位数字代码")
            cleaned[key] = item
        return cleaned

    def to_config_dict(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True, exclude_none=True)


class SchoolSelfCreate(CamelModel):
    slug: str | None = None
    name: str = Field(min_length=2, max_length=80)
    short_name: str = Field(min_length=2, max_length=24)
    city: str | None = Field(default=None, max_length=40)
    domains: list[str] | None = None
    campuses: list[SchoolSelfCampusIn] | None = None
    adapter: SchoolSelfAdapterConfig | None = None

    @field_validator("slug")
    @classmethod
    def _clean_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip().lower()
        if not stripped:
            return None
        if not SLUG_RE.fullmatch(stripped):
            raise ValueError("slug 只能包含小写字母、数字与连字符（2～63 位）")
        return stripped

    @field_validator("name", "short_name")
    @classmethod
    def _clean_required(cls, value: str) -> str:
        stripped = value.strip()
        if len(stripped) < 2:
            raise ValueError("必填项至少 2 个字符")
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
        return normalize_self_domains(value)

    @field_validator("campuses")
    @classmethod
    def _check_campuses(cls, value: list[SchoolSelfCampusIn] | None) -> list[SchoolSelfCampusIn] | None:
        if value is None:
            return None
        if len(value) > 10:
            raise ValueError("校区最多 10 个")
        seen: set[str] = set()
        for campus in value:
            if campus.id in seen:
                raise ValueError(f"校区 ID 重复：{campus.id}")
            seen.add(campus.id)
        return value


class SchoolAdapterPreviewIn(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    short_name: str | None = Field(default=None, min_length=2, max_length=24)
    config: SchoolSelfAdapterConfig

    @field_validator("name", "short_name")
    @classmethod
    def _clean_optional_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if len(stripped) < 2:
            raise ValueError("至少 2 个字符")
        return stripped


class SchoolMaintainerCredentialOut(CamelModel):
    role: str
    user_id: uuid.UUID
    console_username: str
    console_password: str
    display_name: str | None = None


class SchoolSelfCreateOut(CamelModel):
    school: SchoolOut
    maintainer: SchoolMaintainerCredentialOut


class SchoolMineList(CamelModel):
    items: list[SchoolOut]


class SchoolAdapterOut(CamelModel):
    available: bool
    profile_version: str | None = None
    capabilities: list[str]
    config: SchoolSelfAdapterConfig | None = None
    profile: dict[str, Any] | None = None
