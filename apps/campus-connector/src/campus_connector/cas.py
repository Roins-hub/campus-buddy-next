"""协议族 kit：CAS / 统一身份认证（只读流程，验证码与 MFA 由用户在本机页面完成）。"""

from __future__ import annotations

from html.parser import HTMLParser
from urllib.parse import urljoin

from .errors import ConnectorError
from .http_client import HttpClient
from .profile import SchoolProfile

_CAPTCHA_HINTS = ("滑块验证", "图形验证码", "安全验证", "请输入验证码")


class _LoginPageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.forms: list[dict[str, object]] = []
        self.markers: set[str] = set()
        self._current: dict[str, object] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {key.lower(): (value or "") for key, value in attrs}
        for key in ("data-marker", "data-auth-error", "data-cas-mfa"):
            if values.get(key):
                self.markers.add(f"{key}={values[key]}")
        if tag == "form":
            self._current = {
                "action": values.get("action", ""),
                "method": values.get("method", "get").lower(),
                "inputs": {},
                "has_password": False,
                "has_captcha": False,
            }
            self.forms.append(self._current)
        elif tag == "input" and self._current is not None:
            name = values.get("name", "")
            input_type = values.get("type", "text").lower()
            if not name:
                return
            inputs = self._current["inputs"]
            assert isinstance(inputs, dict)
            inputs[name] = values.get("value", "")
            if input_type == "password":
                self._current["has_password"] = True
            lowered = name.lower()
            if (
                "captcha" in lowered
                or lowered in {"vcode", "verifycode", "code"}
                or "captcha" in values.get("id", "").lower()
            ):
                self._current["has_captcha"] = True
        elif tag == "img" and self._current is not None:
            marker = (values.get("src", "") + values.get("id", "") + values.get("class", "")).lower()
            if "captcha" in marker:
                self._current["has_captcha"] = True

    def handle_endtag(self, tag: str) -> None:
        if tag == "form":
            self._current = None


def parse_html(html: str) -> _LoginPageParser:
    parser = _LoginPageParser()
    parser.feed(html)
    parser.close()
    return parser


def inspect_login_page(html: str) -> dict[str, bool]:
    """只读诊断：判断登录页是否包含账号密码表单/验证码/二次验证/维护标记（不返回页面原文）。"""
    page = parse_html(html)
    return {
        "login_form": any(bool(form.get("has_password")) for form in page.forms),
        "captcha": any(bool(form.get("has_captcha")) for form in page.forms)
        or any(hint in html for hint in _CAPTCHA_HINTS),
        "mfa": "data-cas-mfa=required" in page.markers or "data-marker=mfa" in page.markers,
        "maintenance": "data-marker=maintenance" in page.markers,
    }


class CasClient:
    def __init__(self, profile: SchoolProfile, http: HttpClient) -> None:
        self.profile = profile
        self.http = http

    def login(self, username: str, password: str, *, captcha: str | None = None) -> None:
        """完成一次 CAS 登录；失败立即抛错，绝不自动重试密码（loginFailureLimit=1）。"""
        entry_url = self.profile.auth.entry_url
        page_response = self.http.request("GET", entry_url, capability="auth.cas")
        if page_response.status >= 400:
            raise ConnectorError("UPSTREAM_DOWN", "统一认证入口不可用")
        page = parse_html(page_response.text)
        if "data-marker=maintenance" in page.markers:
            raise ConnectorError("UPSTREAM_DOWN", "统一认证系统维护中，请稍后再试")

        form = self._pick_login_form(page)
        if form is None:
            raise ConnectorError("SCHEMA_CHANGED", "统一认证登录页结构变化（未找到登录表单）")
        inputs = form["inputs"]
        assert isinstance(inputs, dict)
        captcha_required = bool(form["has_captcha"]) or any(
            hint in page_response.text for hint in _CAPTCHA_HINTS
        )
        if captcha_required and not captcha:
            raise ConnectorError("CAPTCHA_REQUIRED", "需要在本机登录页完成验证码/滑块")

        action = urljoin(page_response.url or entry_url, str(form["action"]) or entry_url)
        payload: dict[str, str] = {key: value for key, value in inputs.items() if value}
        payload["username"] = username
        payload["password"] = password
        if captcha_required:
            payload["captcha"] = captcha or ""

        # 只发起这一次 POST；密码错误不重试（避免锁号）
        result_response = self.http.request("POST", action, data=payload, capability="auth.cas")
        result = parse_html(result_response.text)
        if "data-auth-error=credentials" in result.markers or "账号或密码错误" in result_response.text:
            raise ConnectorError("AUTH_FAILED", "学号或密码错误，请重新绑定")
        if "data-cas-mfa=required" in result.markers or "data-marker=mfa" in result.markers:
            raise ConnectorError("MFA_REQUIRED", "需要短信/二次验证，请在本机绑定页完成")
        if "data-marker=captcha" in result.markers:
            raise ConnectorError("CAPTCHA_REQUIRED", "需要在本机登录页完成验证码/滑块")
        if result_response.status >= 400:
            raise ConnectorError("AUTH_FAILED", "学校统一认证拒绝登录")
        if len(self.http.cookie_jar) == 0:
            raise ConnectorError("AUTH_FAILED", "登录未获得有效会话，请重试")

    @staticmethod
    def _pick_login_form(page: _LoginPageParser) -> dict[str, object] | None:
        for form in page.forms:
            if form.get("has_password"):
                return form
        return page.forms[0] if page.forms else None
