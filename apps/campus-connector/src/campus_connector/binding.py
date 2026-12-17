"""本机回环一次性绑定页（只监听 127.0.0.1，随机端口）。

安全约束：
- 一次性令牌 5 分钟有效、成功绑定即失效并关闭监听；
- 页面只加载内置静态资源（CSP default-src 'self'），不引用外部 CDN；
- 用户在本机页面输入学号/密码/验证码，凭据只提交给本机连接器；
- 页面与响应只回显掩码账号与能力，绝不回显密码、Cookie、完整学号。
"""

from __future__ import annotations

import hmac
import html
import logging
import secrets
import threading
import time
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import TYPE_CHECKING
from urllib.parse import parse_qs, urlparse

from .errors import ConnectorError

if TYPE_CHECKING:
    from .runtime import ConnectorRuntime

logger = logging.getLogger("campus.connector.binding")

DEFAULT_TOKEN_TTL_SECONDS = 300
MAX_FORM_BYTES = 8192


def _page(title: str, body: str) -> str:
    return (
        "<!doctype html>\n"
        '<html lang="zh-CN"><head><meta charset="utf-8">'
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        f"<title>{html.escape(title)}</title></head>"
        f"<body>{body}</body></html>"
    )


def _render_form(token: str) -> str:
    body = (
        '<main data-marker="bind-page">'
        "<h1>校园搭子 · 校园账号绑定</h1>"
        "<p>凭据只在本机连接器中用于登录学校系统，不会上传云端，也不会写入日志。</p>"
        '<form method="post" action="/bind/login">'
        f'<input type="hidden" name="t" value="{html.escape(token)}">'
        '<p><label>学号/账号 <input name="username" autocomplete="username" required></label></p>'
        '<p><label>密码 <input name="password" type="password" autocomplete="current-password" '
        "required></label></p>"
        '<p><label>验证码/滑块（如学校要求） <input name="captcha" autocomplete="off"></label></p>'
        '<p><button type="submit">登录并绑定</button></p>'
        "</form></main>"
    )
    return _page("校园搭子 · 校园绑定", body)


def _render_success(masked_account: str, capabilities: list[str]) -> str:
    caps = "、".join(html.escape(str(item)) for item in capabilities) or "无"
    body = (
        '<main data-marker="bind-success">'
        "<h1>绑定成功</h1>"
        f"<p>账号：{html.escape(masked_account)}</p>"
        f"<p>可用能力：{caps}</p>"
        "<p>可以关闭此页面并回到应用。</p>"
        "</main>"
    )
    return _page("绑定成功", body)


def _render_error(message: str) -> str:
    body = (
        '<main data-marker="bind-error">'
        "<h1>绑定未完成</h1>"
        f"<p>{html.escape(message)}</p>"
        "<p>请根据提示处理；如链接已失效，请回到应用重新发起绑定。</p>"
        "</main>"
    )
    return _page("绑定未完成", body)


_ERROR_MESSAGES = {
    "AUTH_FAILED": "学号或密码错误。为保护账号，请回到应用重新发起绑定。",
    "CAPTCHA_REQUIRED": "需要完成验证码/滑块，请在上方填写后重试。",
    "MFA_REQUIRED": "学校要求二次验证，请按学校页面要求完成后再试。",
    "RATE_LIMITED": "学校系统限流，请稍后再试。",
    "UPSTREAM_DOWN": "学校系统暂时不可用，请稍后再试。",
    "SCHEMA_CHANGED": "学校系统页面结构变化，暂时无法完成绑定。",
    "NOT_CONFIGURED": "当前学校配置不可用。",
    "INTERNAL": "本机连接器内部错误，请稍后再试。",
}


class BindingSession:
    def __init__(
        self,
        runtime: ConnectorRuntime,
        *,
        method: str | None = None,
        switch_account: bool = False,
        token_ttl_seconds: int = DEFAULT_TOKEN_TTL_SECONDS,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.runtime = runtime
        self.method = method
        self.switch_account = switch_account
        self.token = secrets.token_urlsafe(32)
        self._clock = clock
        self.created_at = clock()
        self.expires_at = self.created_at + token_ttl_seconds
        self.used = False
        self.result: dict[str, object] | None = None
        self.completed = threading.Event()
        self.port: int = 0
        self.url: str = ""
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()

    @property
    def origin(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def token_valid(self) -> bool:
        return (not self.used) and self._clock() < self.expires_at

    def invalidate(self) -> None:
        self.used = True

    def start(self) -> str:
        session = self

        class BindHandler(BaseHTTPRequestHandler):
            server_version = "CampusBuddyBind/0.1"

            def log_message(self, format: str, *args: object) -> None:
                # 不打印访问日志，避免 URL 中的一次性令牌落盘
                return

            def _send(self, status: int, body: str, content_type: str = "text/html; charset=utf-8") -> None:
                encoded = body.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(encoded)))
                self.send_header("Content-Security-Policy", "default-src 'self'")
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Referrer-Policy", "no-referrer")
                self.end_headers()
                self.wfile.write(encoded)

            def _same_origin(self) -> bool:
                for value in (self.headers.get("Origin"), self.headers.get("Referer")):
                    if not value:
                        continue
                    if value != session.origin and not value.startswith(session.origin + "/"):
                        return False
                return True

            def do_GET(self) -> None:
                parsed = urlparse(self.path)
                if parsed.path != "/bind":
                    self._send(404, _render_error("页面不存在"))
                    return
                token = parse_qs(parsed.query).get("t", [""])[0]
                if not hmac.compare_digest(token, session.token) or not session.token_valid():
                    self._send(403, _render_error("绑定链接无效或已过期，请回到应用重新发起绑定。"))
                    return
                self._send(200, _render_form(session.token))

            def do_POST(self) -> None:
                parsed = urlparse(self.path)
                if parsed.path != "/bind/login":
                    self._send(404, _render_error("接口不存在"))
                    return
                if not self._same_origin():
                    self._send(403, _render_error("请求来源不被允许。"))
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    length = 0
                if length <= 0 or length > MAX_FORM_BYTES:
                    self._send(400, _render_error("请求内容不合法。"))
                    return
                raw = self.rfile.read(length).decode("utf-8", errors="replace")
                form = {key: values[0] for key, values in parse_qs(raw, keep_blank_values=True).items()}
                token = form.get("t", "")
                if not hmac.compare_digest(token, session.token) or not session.token_valid():
                    self._send(403, _render_error("绑定链接无效或已过期，请回到应用重新发起绑定。"))
                    return
                username = form.get("username", "").strip()
                password = form.get("password", "")
                captcha = form.get("captcha", "").strip() or None
                if not username or not password:
                    self._send(400, _render_error("请填写学号和密码。"))
                    return
                try:
                    data = session.runtime.complete_binding(
                        session, username=username, password=password, captcha=captcha
                    )
                except ConnectorError as exc:
                    if exc.kind == "AUTH_FAILED":
                        session.invalidate()
                    message = _ERROR_MESSAGES.get(exc.kind, "绑定失败，请稍后再试。")
                    self._send(200, _render_error(message))
                    return
                session.result = {"ok": True, "data": data}
                session.completed.set()
                self._send(
                    200,
                    _render_success(str(data["maskedAccount"]), list(data.get("capabilities", []))),
                )
                threading.Thread(target=session.stop, daemon=True).start()

        server = ThreadingHTTPServer(("127.0.0.1", 0), BindHandler)
        server.daemon_threads = True
        self._server = server
        self.port = int(server.server_address[1])
        self.url = f"{self.origin}/bind?t={self.token}"
        self._thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
        )
        self._thread.start()
        return self.url

    def wait(self, timeout: float) -> dict[str, object] | None:
        self.completed.wait(timeout)
        return self.result

    def stop(self) -> None:
        with self._lock:
            server = self._server
            thread = self._thread
            self._server = None
            self._thread = None
        if server is not None:
            try:
                server.shutdown()
                server.server_close()
            except Exception:
                logger.debug("binding server stop failed", exc_info=True)
        if thread is not None and thread.is_alive():
            thread.join(timeout=1.0)
