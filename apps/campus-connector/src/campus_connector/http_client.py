"""HTTP 传输层：fixture 传输（测试/演示）与实时 HTTP 传输（仅白名单域名）。

所有请求都经过：出站白名单校验（每一跳重定向重新校验）→ 限速 → 传输 → Cookie 收集 → 审计。
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol
from urllib.parse import urlencode, urljoin, urlparse

from .audit import AuditLog
from .egress import check_egress, resolve_public_ips
from .errors import ConnectorError
from .ratelimit import RateLimiter
from .vault import CookieJar


@dataclass
class HttpResponse:
    status: int
    url: str
    headers: dict[str, str] = field(default_factory=dict)
    text: str = ""


class TransportTimeout(Exception):
    pass


class TransportConnectionError(Exception):
    pass


class Transport(Protocol):
    def request(
        self,
        method: str,
        url: str,
        *,
        data: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 10.0,
    ) -> HttpResponse: ...


@dataclass
class FixtureRoute:
    method: str
    url: str
    status: int = 200
    headers: dict[str, str] = field(default_factory=dict)
    body: str = ""
    match_body_contains: list[str] = field(default_factory=list)
    error: str | None = None  # "timeout" | "connection"


class FixtureTransport:
    """按路由表返回预置响应；不发起任何真实网络请求。只记录 method+url 调用轨迹。"""

    def __init__(self, routes: list[FixtureRoute]) -> None:
        self.routes = routes
        self.calls: list[tuple[str, str]] = []

    def request(
        self,
        method: str,
        url: str,
        *,
        data: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 10.0,
    ) -> HttpResponse:
        self.calls.append((method.upper(), url))
        encoded = urlencode(data or {})
        for route in self.routes:
            if route.method.upper() != method.upper() or route.url != url:
                continue
            if any(token not in encoded for token in route.match_body_contains):
                continue
            if route.error == "timeout":
                raise TransportTimeout("fixture timeout")
            if route.error == "connection":
                raise TransportConnectionError("fixture connection error")
            return HttpResponse(
                status=route.status,
                url=url,
                headers=dict(route.headers),
                text=route.body,
            )
        return HttpResponse(
            status=404,
            url=url,
            headers={"Content-Type": "text/plain; charset=utf-8"},
            text="fixture route not found",
        )


class LiveHttpTransport:
    """真实 HTTP 传输（httpx）：先做 DNS/IP 校验，不自动跟随重定向（由 HttpClient 校验每跳）。"""

    def request(
        self,
        method: str,
        url: str,
        *,
        data: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 10.0,
    ) -> HttpResponse:
        host = (urlparse(url).hostname or "").lower()
        resolve_public_ips(host)
        try:
            import httpx
        except Exception as exc:
            raise TransportConnectionError("httpx 不可用") from exc
        try:
            with httpx.Client(follow_redirects=False, timeout=timeout) as client:
                response = client.request(method, url, data=data, headers=headers)
        except httpx.TimeoutException as exc:
            raise TransportTimeout(str(exc)) from exc
        except httpx.HTTPError as exc:
            raise TransportConnectionError(str(exc)) from exc
        response_headers = dict(response.headers)
        set_cookies = response.headers.get_list("set-cookie")
        if set_cookies:
            response_headers["Set-Cookie"] = "\n".join(set_cookies)
        return HttpResponse(
            status=response.status_code,
            url=str(response.url),
            headers=response_headers,
            text=response.text,
        )


def load_fixture_routes(directory: Path) -> list[FixtureRoute]:
    manifest = json.loads((directory / "routes.json").read_text(encoding="utf-8"))
    routes: list[FixtureRoute] = []
    for item in manifest.get("routes", []):
        body = item.get("body", "")
        if "file" in item:
            body = (directory / item["file"]).read_text(encoding="utf-8")
        routes.append(
            FixtureRoute(
                method=item["method"],
                url=item["url"],
                status=int(item.get("status", 200)),
                headers=dict(item.get("headers", {})),
                body=body,
                match_body_contains=list(item.get("match_body_contains", [])),
                error=item.get("error"),
            )
        )
    return routes


def _header(headers: dict[str, str], name: str) -> str | None:
    target = name.lower()
    for key, value in headers.items():
        if key.lower() == target:
            return value
    return None


class HttpClient:
    def __init__(
        self,
        transport: Transport,
        allowlist: list[str],
        cookie_jar: CookieJar,
        rate_limiter: RateLimiter,
        audit: AuditLog,
        *,
        timeout: float = 10.0,
    ) -> None:
        self.transport = transport
        self.allowlist = list(allowlist)
        self.cookie_jar = cookie_jar
        self.rate_limiter = rate_limiter
        self.audit = audit
        self.timeout = timeout

    def request(
        self,
        method: str,
        url: str,
        *,
        data: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        follow_redirects: bool = True,
        capability: str = "",
    ) -> HttpResponse:
        current_url = url
        current_method = method.upper()
        current_data = data
        for _ in range(6):
            check_egress(current_url, self.allowlist)
            self.rate_limiter.wait()
            request_headers = dict(headers or {})
            cookie_header = self.cookie_jar.header_value()
            if cookie_header:
                request_headers["Cookie"] = cookie_header
            started = time.perf_counter()
            try:
                response = self.transport.request(
                    current_method,
                    current_url,
                    data=current_data,
                    headers=request_headers,
                    timeout=self.timeout,
                )
            except TransportTimeout as exc:
                self._record_failure(current_method, capability, "UPSTREAM_DOWN", started)
                raise ConnectorError("UPSTREAM_DOWN", "学校系统请求超时，请稍后重试") from exc
            except TransportConnectionError as exc:
                self._record_failure(current_method, capability, "UPSTREAM_DOWN", started)
                raise ConnectorError("UPSTREAM_DOWN", "无法连接学校系统，请稍后重试") from exc

            self.cookie_jar.update_from_headers(response.headers)
            duration_ms = int((time.perf_counter() - started) * 1000)
            if response.status == 429:
                self.audit.record(
                    f"http {current_method}",
                    capability=capability,
                    ok=False,
                    error_kind="RATE_LIMITED",
                    duration_ms=duration_ms,
                )
                raise ConnectorError("RATE_LIMITED", "学校系统限流，请稍后重试")
            if response.status >= 500:
                self.audit.record(
                    f"http {current_method}",
                    capability=capability,
                    ok=False,
                    error_kind="UPSTREAM_DOWN",
                    duration_ms=duration_ms,
                )
                raise ConnectorError("UPSTREAM_DOWN", "学校系统暂时不可用，请稍后重试")
            if response.status >= 400:
                self.audit.record(
                    f"http {current_method}",
                    capability=capability,
                    ok=False,
                    error_kind=f"HTTP_{response.status}",
                    duration_ms=duration_ms,
                )
            else:
                self.audit.record(
                    f"http {current_method}",
                    capability=capability,
                    ok=True,
                    duration_ms=duration_ms,
                )
            if follow_redirects and response.status in {301, 302, 303, 307, 308}:
                location = _header(response.headers, "location")
                if not location:
                    raise ConnectorError("UPSTREAM_DOWN", "学校系统返回异常重定向")
                current_url = urljoin(current_url, location)
                if response.status in {301, 302, 303} and current_method == "POST":
                    # 与浏览器一致：POST 后的 301/302/303 转为 GET 并丢弃请求体（避免把密码带到下一跳）
                    current_method = "GET"
                    current_data = None
                continue
            return response
        raise ConnectorError("UPSTREAM_DOWN", "学校系统重定向次数过多")

    def _record_failure(
        self, method: str, capability: str, kind: str, started: float
    ) -> None:
        self.audit.record(
            f"http {method}",
            capability=capability,
            ok=False,
            error_kind=kind,
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
