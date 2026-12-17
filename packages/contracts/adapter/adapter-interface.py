"""校园适配器契约（Python 视图）。

本文件只包含 typing 声明，不含实现。运行时由 campus-connector 的适配器宿主加载。
对应 TypeScript 版本：adapter-interface.ts。
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Protocol, TypedDict

CampusCapability = Literal[
    "auth.cas",
    "auth.saml2",
    "auth.oauth2",
    "auth.jw_password",
    "auth.xg_password",
    "academic.calendar",
    "academic.schedule",
    "academic.grades",
    "academic.exams",
    "affairs.evaluation",
    "affairs.warnings",
    "affairs.awards",
    "portal.services",
    "portal.messages",
    "portal.tasks",
]

AdapterErrorKind = Literal[
    "NOT_CONFIGURED",
    "AUTH_REQUIRED",
    "AUTH_FAILED",
    "CAPTCHA_REQUIRED",
    "MFA_REQUIRED",
    "RATE_LIMITED",
    "UPSTREAM_DOWN",
    "SCHEMA_CHANGED",
    "WRITE_NOT_SUPPORTED",
    "UNSUPPORTED_CAPABILITY",
    "CONSENT_REQUIRED",
    "INTERNAL",
]


class AdapterError(TypedDict, total=False):
    kind: AdapterErrorKind
    message: str
    retryable: bool
    details: dict[str, Any]


class CapabilityReport(TypedDict, total=False):
    capability: CampusCapability
    available: bool
    reason: AdapterErrorKind
    checkedAt: str


class AuthMethod(TypedDict, total=False):
    method: Literal["cas", "saml2", "oauth2", "jw_password", "xg_password", "form"]
    accountHint: str


class AuthStart(TypedDict):
    sessionId: str
    url: str
    expiresAt: str


class AuthResult(TypedDict, total=False):
    ok: bool
    maskedSubject: str
    subjectRef: str
    error: AdapterError


class HttpRequest(TypedDict, total=False):
    method: Literal["GET", "POST"]
    url: str
    headers: dict[str, str]
    body: str
    timeoutMs: int


class HttpResponse(TypedDict):
    status: int
    headers: dict[str, str]
    body: str


class SecretStore(Protocol):
    async def get(self, key: str) -> str | None: ...
    async def set(self, key: str, value: str) -> None: ...
    async def delete(self, key: str) -> None: ...
    async def has(self, key: str) -> bool: ...


class HttpTransport(Protocol):
    async def request(self, input: HttpRequest) -> HttpResponse:
        """必须校验主机在 egressAllowlist 内，并拒绝重定向到白名单外。"""
        ...


class RedactedLogger(Protocol):
    def debug(self, fields: dict[str, Any], message: str) -> None: ...
    def info(self, fields: dict[str, Any], message: str) -> None: ...
    def warn(self, fields: dict[str, Any], message: str) -> None: ...
    def error(self, fields: dict[str, Any], message: str) -> None: ...


class Clock(Protocol):
    def now(self) -> datetime: ...


class AdapterEnvironment(Protocol):
    schoolId: str
    dataDir: str
    secrets: SecretStore
    http: HttpTransport
    clock: Clock
    logger: RedactedLogger


class CampusAdapter(Protocol):
    """一个学校绑定会话对应的适配器实例。只读，不提供写操作。"""

    manifest: dict[str, Any]

    async def probe(self, env: AdapterEnvironment) -> list[CapabilityReport]: ...

    async def start_auth(self, env: AdapterEnvironment, method: AuthMethod) -> AuthStart: ...

    async def complete_auth(self, env: AdapterEnvironment, session_id: str) -> AuthResult: ...

    async def invoke(
        self,
        env: AdapterEnvironment,
        capability: CampusCapability,
        input: dict[str, Any],
        *,
        timeout_ms: int | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]: ...

    async def logout(self, env: AdapterEnvironment) -> None: ...

    async def dispose(self) -> None: ...
