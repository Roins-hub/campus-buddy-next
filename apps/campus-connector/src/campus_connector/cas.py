"""协议族 kit：认证登录（CAS 统一身份认证 / 教务账号密码 jw_password，只读流程）。

- captcha / MFA 由用户在本机绑定页完成，不自动绕过；
- 密码错误或认证失败只 POST 一次（loginFailureLimit=1），不自动重试；
- jw_password 模式支持识别正方 v9 登录页 RSA 公钥（内联 PEM / modulus+exponent / login_getPublicKey.html）
  并以 PKCS#1 v1.5 加密密码后提交；
- 所有请求经既有 HttpClient（出站白名单、限速、超时、审计），不记录凭据。
"""

from __future__ import annotations

import json
import re
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin

from .errors import ConnectorError
from .http_client import HttpClient
from .profile import SchoolProfile
from .rsa_util import (
    RsaKeyError,
    build_public_key,
    encrypt_password_base64,
    parse_pem_public_key,
)

_CAPTCHA_HINTS = ("滑块验证", "图形验证码", "安全验证", "请输入验证码")
_RSA_MARKERS = ("login_getPublicKey", "encrypt.js", "publicKey", "pwdEncryptSalt")
_CREDENTIAL_ERROR_HINTS = (
    "账号或密码错误",
    "用户名或密码错误",
    "学号或密码错误",
    "密码错误",
    "用户名不存在",
    "账号不存在",
)
_CAPTCHA_ERROR_HINTS = ("验证码不正确", "验证码错误", "验证码已失效", "请输入验证码")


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
                "fields": {},
                "public_key": "",
                "has_password": False,
                "has_captcha": False,
                "captcha_field": "",
                "username_field": "",
                "password_field": "",
            }
            self.forms.append(self._current)
        elif tag == "input" and self._current is not None:
            name = values.get("name", "")
            input_type = values.get("type", "text").lower()
            ident = values.get("id", "").lower()
            if "publickey" in ident or "publickey" in name.lower():
                candidate = values.get("value", "")
                if candidate:
                    self._current["public_key"] = candidate
            if not name:
                return
            inputs = self._current["inputs"]
            assert isinstance(inputs, dict)
            inputs[name] = values.get("value", "")
            fields = self._current["fields"]
            assert isinstance(fields, dict)
            fields[name] = input_type
            if input_type == "password":
                self._current["has_password"] = True
                if not self._current["password_field"]:
                    self._current["password_field"] = name
            lowered = name.lower()
            if (
                "captcha" in lowered
                or lowered in {"vcode", "verifycode", "code"}
                or "captcha" in ident
            ):
                self._current["has_captcha"] = True
                if not self._current["captcha_field"]:
                    self._current["captcha_field"] = name
            if (
                not self._current["username_field"]
                and input_type in {"text", "email", "tel", "number"}
                and "captcha" not in lowered
                and lowered in {"username", "user", "account", "xh", "studentid", "loginname"}
            ):
                self._current["username_field"] = name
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


def _form_field(form: dict[str, object], key: str, fallback: str) -> str:
    value = form.get(key)
    return str(value) if isinstance(value, str) and value else fallback


def _pick_username_field(form: dict[str, object]) -> str:
    explicit = _form_field(form, "username_field", "")
    if explicit:
        return explicit
    fields = form.get("fields") if isinstance(form.get("fields"), dict) else {}
    assert isinstance(fields, dict)
    for name, input_type in fields.items():
        lowered = str(name).lower()
        if input_type in {"text", "email", "tel"} and "captcha" not in lowered and "code" not in lowered:
            return str(name)
    return "username"


def _pick_password_field(form: dict[str, object]) -> str:
    explicit = _form_field(form, "password_field", "")
    return explicit or "password"


def _pick_captcha_field(form: dict[str, object]) -> str:
    explicit = _form_field(form, "captcha_field", "")
    return explicit or "captcha"


def _inline_rsa_key(html: str, form: dict[str, object]) -> tuple[int, int] | None:
    """从登录页内联内容识别 RSA 公钥：隐藏字段/PEM/modulus+exponent。"""
    candidates: list[str] = []
    public_key_value = form.get("public_key")
    if isinstance(public_key_value, str) and public_key_value.strip():
        candidates.append(public_key_value)
    if "-----BEGIN PUBLIC KEY-----" in html:
        candidates.append(html)
    for candidate in candidates:
        if "BEGIN PUBLIC KEY" in candidate:
            try:
                return parse_pem_public_key(candidate)
            except RsaKeyError:
                pass
        elif "modulus" in candidate.lower():
            try:
                parsed = _parse_modulus_exponent_obj(candidate)
                if parsed:
                    return parsed
            except (ValueError, json.JSONDecodeError):
                pass
    # 页面内联 JSON / 脚本变量
    match = re.search(
        r"[\"']?modulus[\"']?\s*[:=]\s*[\"']([^\"']+)[\"'][\s\S]{0,200}?"
        r"[\"']?exponent[\"']?\s*[:=]\s*[\"']([^\"']+)[\"']",
        html,
        flags=re.IGNORECASE,
    )
    if match:
        try:
            return build_public_key(match.group(1), match.group(2))
        except RsaKeyError:
            return None
    data_mod = re.search(r"data-rsa-modulus=[\"']([^\"']+)[\"']", html, flags=re.IGNORECASE)
    data_exp = re.search(r"data-rsa-exponent=[\"']([^\"']+)[\"']", html, flags=re.IGNORECASE)
    if data_mod and data_exp:
        try:
            return build_public_key(data_mod.group(1), data_exp.group(1))
        except RsaKeyError:
            return None
    return None


def _parse_modulus_exponent_obj(text: str) -> tuple[int, int] | None:
    payload: Any
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{[^{}]*modulus[^{}]*\}", text, flags=re.IGNORECASE | re.DOTALL)
        if not match:
            return None
        try:
            payload = json.loads(match.group(0))
        except json.JSONDecodeError:
            return None
    if not isinstance(payload, dict):
        return None
    modulus = payload.get("modulus") or payload.get("mod")
    exponent = payload.get("exponent") or payload.get("exp") or "AQAB"
    if not isinstance(modulus, str) or not modulus:
        return None
    try:
        return build_public_key(modulus, str(exponent))
    except RsaKeyError:
        return None


class CasClient:
    def __init__(self, profile: SchoolProfile, http: HttpClient) -> None:
        self.profile = profile
        self.http = http

    def _auth_mode(self) -> str:
        primary = (self.profile.auth.primary or "").strip().lower()
        if primary in {"cas", "jw_password"}:
            return primary
        for method in self.profile.auth.methods:
            normalized = method.strip().lower()
            if normalized in {"cas", "jw_password"}:
                return normalized
        return "cas"

    def login(self, username: str, password: str, *, captcha: str | None = None) -> None:
        """按 profile 认证方式完成一次登录；失败立即抛错，绝不自动重试密码。"""
        mode = self._auth_mode()
        if mode == "jw_password":
            self._login_jw_password(username, password, captcha=captcha)
            return
        if mode == "cas":
            self._login_cas(username, password, captcha=captcha)
            return
        raise ConnectorError("NOT_CONFIGURED", f"不支持的认证方式：{mode}")

    def _open_login_page(self, capability: str) -> tuple[Any, dict[str, object]]:
        entry_url = self.profile.auth.entry_url
        page_response = self.http.request("GET", entry_url, capability=capability)
        if page_response.status >= 400:
            raise ConnectorError("UPSTREAM_DOWN", "统一认证入口不可用")
        page = parse_html(page_response.text)
        if "data-marker=maintenance" in page.markers:
            raise ConnectorError("UPSTREAM_DOWN", "统一认证系统维护中，请稍后再试")
        form = self._pick_login_form(page)
        if form is None:
            raise ConnectorError("SCHEMA_CHANGED", "统一认证登录页结构变化（未找到登录表单）")
        return page_response, form

    def _base_payload(
        self,
        form: dict[str, object],
        username: str,
        password: str,
        *,
        captcha: str | None,
        captcha_required: bool,
    ) -> dict[str, str]:
        inputs = form["inputs"]
        assert isinstance(inputs, dict)
        payload: dict[str, str] = {key: value for key, value in inputs.items() if value}
        payload[_pick_username_field(form)] = username
        payload[_pick_password_field(form)] = password
        if captcha_required:
            payload[_pick_captcha_field(form)] = captcha or ""
        return payload

    def _login_cas(self, username: str, password: str, *, captcha: str | None) -> None:
        """完成一次 CAS 登录；失败立即抛错，绝不自动重试密码（loginFailureLimit=1）。"""
        page_response, form = self._open_login_page("auth.cas")
        captcha_required = bool(form.get("has_captcha")) or any(
            hint in page_response.text for hint in _CAPTCHA_HINTS
        )
        if captcha_required and not captcha:
            raise ConnectorError("CAPTCHA_REQUIRED", "需要在本机登录页完成验证码/滑块")

        action = urljoin(
            page_response.url or self.profile.auth.entry_url,
            str(form["action"]) or self.profile.auth.entry_url,
        )
        payload = self._base_payload(
            form, username, password, captcha=captcha, captcha_required=captcha_required
        )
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

    def _resolve_rsa_key(
        self, html: str, form: dict[str, object], page_url: str, capability: str
    ) -> tuple[int, int] | None:
        key = _inline_rsa_key(html, form)
        if key is not None:
            return key
        indicated = any(marker.lower() in html.lower() for marker in _RSA_MARKERS) or (
            "login_getpublickey" in page_url.lower()
        )
        if not indicated:
            return None
        if "login_getpublickey" not in html.lower() and "login_getpublickey" not in page_url.lower():
            # 仅出现 encrypt/publicKey 字样但无公钥来源，不做无根据猜测
            raise ConnectorError("SCHEMA_CHANGED", "登录页启用了密码加密，但未找到可用的 RSA 公钥")
        rsa_url = urljoin(page_url, "login_getPublicKey.html")
        try:
            response = self.http.request("GET", rsa_url, capability=capability)
        except ConnectorError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "无法获取教务登录 RSA 公钥") from exc
        if response.status >= 400:
            raise ConnectorError("SCHEMA_CHANGED", "无法获取教务登录 RSA 公钥")
        parsed = _parse_modulus_exponent_obj(response.text)
        if parsed is None:
            raise ConnectorError("SCHEMA_CHANGED", "教务登录 RSA 公钥格式无法解析")
        return parsed

    def _login_jw_password(self, username: str, password: str, *, captcha: str | None) -> None:
        """教务账号密码直接登录：识别正方 v9 RSA 公钥并加密密码，失败一次即停。"""
        entry_url = self.profile.auth.entry_url
        page_response = self.http.request("GET", entry_url, capability="auth.jw_password")
        if page_response.status >= 400:
            raise ConnectorError("UPSTREAM_DOWN", "教务登录页不可用")
        page = parse_html(page_response.text)
        if "data-marker=maintenance" in page.markers:
            raise ConnectorError("UPSTREAM_DOWN", "教务系统维护中，请稍后再试")
        form = self._pick_login_form(page, require_password=True)
        if form is None:
            raise ConnectorError("SCHEMA_CHANGED", "教务登录页结构变化（未找到账号密码登录表单）")
        captcha_required = bool(form.get("has_captcha")) or any(
            hint in page_response.text for hint in _CAPTCHA_HINTS
        )
        if captcha_required and not captcha:
            raise ConnectorError("CAPTCHA_REQUIRED", "需要在本机登录页完成验证码/滑块")

        page_url = page_response.url or entry_url
        action = urljoin(page_url, str(form["action"]) or page_url)
        password_field = _pick_password_field(form)
        rsa_key = self._resolve_rsa_key(page_response.text, form, page_url, "auth.jw_password")
        submitted_password = password
        if rsa_key is not None:
            try:
                submitted_password = encrypt_password_base64(password, rsa_key[0], rsa_key[1])
            except RsaKeyError as exc:
                raise ConnectorError("SCHEMA_CHANGED", "教务登录密码加密失败") from exc
        inputs = form["inputs"]
        assert isinstance(inputs, dict)
        payload: dict[str, str] = {key: value for key, value in inputs.items() if value}
        payload[_pick_username_field(form)] = username
        payload[password_field] = submitted_password
        if captcha_required:
            payload[_pick_captcha_field(form)] = captcha or ""

        result_response = self.http.request(
            "POST", action, data=payload, capability="auth.jw_password"
        )
        result = parse_html(result_response.text)
        body = result_response.text
        if any(hint in body for hint in _CAPTCHA_ERROR_HINTS) or "data-marker=captcha" in result.markers:
            raise ConnectorError("CAPTCHA_REQUIRED", "验证码不正确或已失效，请在本机绑定页重试")
        if "data-cas-mfa=required" in result.markers or "data-marker=mfa" in result.markers:
            raise ConnectorError("MFA_REQUIRED", "需要短信/二次验证，请在本机绑定页完成")
        if (
            "data-auth-error=credentials" in result.markers
            or any(hint in body for hint in _CREDENTIAL_ERROR_HINTS)
        ):
            raise ConnectorError("AUTH_FAILED", "学号或密码错误，请重新绑定")
        if result_response.status >= 400:
            raise ConnectorError("AUTH_FAILED", "教务系统拒绝登录，请检查账号密码")
        if len(self.http.cookie_jar) == 0:
            raise ConnectorError("AUTH_FAILED", "登录未获得有效会话，请重试")
        if any(bool(item.get("has_password")) for item in result.forms):
            raise ConnectorError("AUTH_FAILED", "教务系统登录未成功，请检查账号密码")

    @staticmethod
    def _pick_login_form(
        page: _LoginPageParser, *, require_password: bool = False
    ) -> dict[str, object] | None:
        for form in page.forms:
            if form.get("has_password"):
                return form
        if require_password:
            return None
        return page.forms[0] if page.forms else None
