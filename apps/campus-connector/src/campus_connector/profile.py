"""学校 profile 的声明式加载与校验（字段对应 packages/contracts/school-profile）。

profile 不含任何密钥；代码不写死任何学校，新增学校只新增 profile（必要时补 kit）。
"""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel

SUPPORTED_KITS = {"jwglxt_v9", "jwglxt_v9_json"}
FIELD_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,31}$")
TERM_CODE_RE = re.compile(r"^[0-9]{1,3}$")


class ProfileError(Exception):
    """profile 无法加载或不符合约束。"""


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="allow")


class CampusInfo(_CamelModel):
    id: str
    name: str
    code: str | None = None


class SchoolInfo(_CamelModel):
    id: str
    name: str
    short_name: str
    campuses: list[CampusInfo] = Field(default_factory=list)
    timezone: str = "Asia/Shanghai"
    locale: str = "zh-CN"


class AdapterInfo(_CamelModel):
    kit: str
    api_version: str
    min_client: str
    capabilities: list[str] = Field(default_factory=list)
    notes: str = ""


class MfaInfo(_CamelModel):
    required: bool = False
    methods: list[str] = Field(default_factory=lambda: ["none"])


class CaptchaInfo(_CamelModel):
    type: str = "none"
    interactive: bool = True
    notes: str = ""


class SessionInfo(_CamelModel):
    max_idle_minutes: int = 30
    max_lifetime_minutes: int = 480


class AuthInfo(_CamelModel):
    methods: list[str] = Field(default_factory=list)
    primary: str = ""
    entry_url: str
    mfa: MfaInfo = Field(default_factory=MfaInfo)
    captcha: CaptchaInfo = Field(default_factory=CaptchaInfo)
    session: SessionInfo = Field(default_factory=SessionInfo)
    notes: str = ""


class AcademicPaths(_CamelModel):
    schedule: str
    grades: str
    exams: str


class AcademicSystem(_CamelModel):
    base_url: str
    protocol: str
    capabilities: list[str] = Field(default_factory=list)
    paths: AcademicPaths
    field_map: dict[str, str] = Field(default_factory=dict)
    term_encoding: dict[str, str] = Field(default_factory=dict)


class PortalSystem(_CamelModel):
    base_url: str = ""
    protocol: str = ""
    capabilities: list[str] = Field(default_factory=list)
    paths: dict[str, str] = Field(default_factory=dict)


class SystemsInfo(_CamelModel):
    academic: AcademicSystem
    portal: PortalSystem | None = None


class TermInfo(_CamelModel):
    name: str
    start_date: date
    end_date: date
    teaching_week_start: int = 1
    exam_week_start: int | None = None


class AnchorInfo(_CamelModel):
    date: date
    week: int = 1


class CalendarInfo(_CamelModel):
    terms: list[TermInfo] = Field(default_factory=list)
    teaching_week_anchor: AnchorInfo
    holidays: list[str] = Field(default_factory=list)
    notes: str = ""


class RateLimitInfo(_CamelModel):
    rps: float = 1.0
    burst: int = 3
    concurrency: int = 1
    max_retries: int = 1
    backoff_ms: int = 2000
    login_failure_limit: int = 1


class LegalInfo(_CamelModel):
    read_only: bool = True
    authorization_ref: str = ""
    terms_url: str | None = None
    data_processing: dict[str, Any] = Field(default_factory=dict)
    contact: str = ""


class FeatureFlags(_CamelModel):
    offline_cache: bool = False
    allow_cloud_orchestration: bool = False


class SchoolProfile(_CamelModel):
    schema_version: int
    profile_version: str
    school: SchoolInfo
    adapter: AdapterInfo
    auth: AuthInfo
    systems: SystemsInfo
    calendar: CalendarInfo
    egress_allowlist: list[str] = Field(default_factory=list)
    rate_limit: RateLimitInfo = Field(default_factory=RateLimitInfo)
    legal: LegalInfo = Field(default_factory=LegalInfo)
    feature_flags: FeatureFlags = Field(default_factory=FeatureFlags)

    @property
    def adapter_id(self) -> str:
        return f"{self.school.id}-{self.adapter.kit}"

    def host_allowed(self, host: str) -> bool:
        normalized = host.lower().rstrip(".")
        return normalized in {item.lower().rstrip(".") for item in self.egress_allowlist}


def load_profile(path: str | Path) -> SchoolProfile:
    profile_path = Path(path)
    try:
        raw = yaml.safe_load(profile_path.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as exc:
        raise ProfileError(f"读取 profile 失败: {profile_path}") from exc
    if not isinstance(raw, dict):
        raise ProfileError("profile 必须是 YAML 对象")
    try:
        profile = SchoolProfile.model_validate(raw)
    except ValidationError as exc:
        first = exc.errors()[0]
        location = ".".join(str(part) for part in first.get("loc", ()))
        raise ProfileError(f"profile 校验失败: {location}: {first.get('msg', 'invalid')}") from exc

    if profile.schema_version != 1:
        raise ProfileError(f"不支持的 profile schemaVersion: {profile.schema_version}")
    if profile.adapter.kit not in SUPPORTED_KITS:
        raise ProfileError(f"不支持的适配器 kit: {profile.adapter.kit}")
    if not profile.legal.read_only:
        raise ProfileError("仅支持只读 profile（legal.readOnly 必须为 true）")
    if not profile.egress_allowlist:
        raise ProfileError("egressAllowlist 不能为空")
    for url in (profile.auth.entry_url, profile.systems.academic.base_url):
        host = _host_of(url)
        if host is None or not profile.host_allowed(host):
            raise ProfileError(f"URL 主机不在 egressAllowlist 内: {url}")
    for key, value in profile.systems.academic.field_map.items():
        if not FIELD_NAME_RE.fullmatch(str(value)):
            raise ProfileError(f"fieldMap.{key} 不是合法字段标识符: {value}")
    for key, value in profile.systems.academic.term_encoding.items():
        if str(key) not in {"1", "2", "3"} or not TERM_CODE_RE.fullmatch(str(value)):
            raise ProfileError(f"termEncoding 配置非法: {key}={value}")
    return profile


def _host_of(url: str) -> str | None:
    from urllib.parse import urlparse

    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return None
    return parsed.hostname.lower().rstrip(".")
