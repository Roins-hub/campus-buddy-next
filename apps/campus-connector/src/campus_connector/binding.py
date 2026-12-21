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

# 绑定页静态样式：只通过同源 /bind/bind.css 加载，保持 CSP default-src 'self'，不引用任何外部资源。
_BIND_CSS = """
:root {
  color-scheme: light;
  --bg: #f7f6f4;
  --surface: #ffffff;
  --panel: #f3f2ef;
  --panel-strong: #eae9e5;
  --ink: #1f201d;
  --ink-2: #4f4d47;
  --muted: #77756f;
  --subtle: #9b9890;
  --accent: #1f201d;
  --accent-ink: #ffffff;
  --success: #1c7c4d;
  --success-bg: #eaf6ef;
  --danger: #b42318;
  --danger-bg: #fdf0ee;
  --warn: #775711;
  --warn-bg: #fbf3e2;
  --hairline: rgb(31 32 29 / 0.1);
  --hairline-strong: rgb(31 32 29 / 0.2);
  --ring: rgb(31 32 29 / 0.08);
  --shadow: 0 1px 2px rgb(29 28 24 / 0.03), 0 22px 54px -28px rgb(29 28 24 / 0.24);
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --bg: #1a1a18;
    --surface: #232321;
    --panel: #2b2b28;
    --panel-strong: #343430;
    --ink: #f2f2f0;
    --ink-2: #cfcec8;
    --muted: #a3a19a;
    --subtle: #7e7c75;
    --accent: #f2f2f0;
    --accent-ink: #141413;
    --success: #6ddc9f;
    --success-bg: #1f3328;
    --danger: #ff9b91;
    --danger-bg: #3a2220;
    --warn: #e7c37a;
    --warn-bg: #352c1a;
    --hairline: rgb(242 242 240 / 0.1);
    --hairline-strong: rgb(242 242 240 / 0.22);
    --ring: rgb(242 242 240 / 0.1);
    --shadow: 0 1px 2px rgb(0 0 0 / 0.3), 0 24px 60px -28px rgb(0 0 0 / 0.7);
  }
}
* { box-sizing: border-box; }
html, body { min-height: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: Inter, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
h1, p, dl, dd, dt { margin: 0; }
.bind-shell {
  width: 100%;
  max-width: 484px;
  margin: 0 auto;
  padding: 20px 24px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.brand { display: flex; align-items: center; gap: 12px; padding: 0 4px; }
.brand-mark {
  width: 36px;
  height: 36px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 15px;
  font-weight: 600;
  flex-shrink: 0;
}
.brand-name { font-size: 15px; line-height: 20px; font-weight: 600; letter-spacing: -0.01em; }
.brand-sub { font-size: 12px; line-height: 18px; color: var(--muted); }
.card {
  background: var(--surface);
  border-radius: 26px;
  padding: 24px 26px;
  box-shadow: var(--shadow);
}
.card h1 { font-size: 22px; line-height: 30px; font-weight: 600; letter-spacing: -0.03em; }
.lede { margin-top: 8px; font-size: 13px; line-height: 1.65; color: var(--muted); }
.hint {
  margin-top: 14px;
  border-radius: 16px;
  background: var(--warn-bg);
  color: var(--warn);
  padding: 11px 14px;
  font-size: 12.5px;
  line-height: 1.6;
}
.hint strong { font-weight: 600; }
.form { margin-top: 18px; display: flex; flex-direction: column; gap: 13px; }
.field { display: flex; flex-direction: column; gap: 7px; }
.label { font-size: 12px; font-weight: 600; color: var(--ink-2); }
.input {
  width: 100%;
  height: 44px;
  border-radius: 14px;
  border: 1px solid transparent;
  background: var(--panel);
  padding: 0 14px;
  font: inherit;
  font-size: 13.5px;
  color: var(--ink);
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}
.input::placeholder { color: var(--subtle); }
.input:hover { border-color: var(--hairline-strong); }
.input:focus { border-color: var(--hairline-strong); background: var(--surface); box-shadow: 0 0 0 3px var(--ring); }
.submit {
  height: 44px;
  margin-top: 4px;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.12s ease, opacity 0.15s ease;
}
.submit:hover { opacity: 0.9; }
.submit:active { transform: scale(0.985); }
.footnote { margin-top: 14px; display: flex; align-items: flex-start; gap: 8px; font-size: 11.5px; line-height: 1.55; color: var(--subtle); }
.footnote-dot { width: 6px; height: 6px; margin-top: 5px; border-radius: 999px; background: var(--success); flex-shrink: 0; }
.state { display: flex; flex-direction: column; }
.state-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 19px;
  font-weight: 600;
  margin-bottom: 16px;
}
.state-icon.ok { background: var(--success-bg); color: var(--success); }
.state-icon.err { background: var(--danger-bg); color: var(--danger); }
.facts { margin-top: 16px; display: flex; flex-direction: column; gap: 10px; }
.fact { border-radius: 16px; background: var(--panel); padding: 12px 14px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.fact dt { font-size: 12px; color: var(--muted); flex-shrink: 0; }
.fact dd { font-size: 13px; font-weight: 600; color: var(--ink); text-align: right; word-break: break-word; }
.note { margin-top: 14px; border-radius: 16px; background: var(--panel); padding: 12px 14px; font-size: 12.5px; line-height: 1.65; color: var(--muted); }
@media (max-width: 420px) {
  .bind-shell { padding: 18px 14px 24px; }
  .card { padding: 22px; border-radius: 24px; }
}
"""


def _brand() -> str:
    return (
        '<header class="brand">'
        '<span class="brand-mark" aria-hidden="true">校</span>'
        '<div><p class="brand-name">校园搭子</p><p class="brand-sub">校园账号绑定</p></div>'
        "</header>"
    )


def _page(title: str, body: str) -> str:
    return (
        "<!doctype html>\n"
        '<html lang="zh-CN"><head><meta charset="utf-8">'
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        '<link rel="stylesheet" href="/bind/bind.css">'
        f"<title>{html.escape(title)}</title></head>"
        f"<body>{body}</body></html>"
    )


def _render_form(token: str) -> str:
    body = (
        f'<main class="bind-shell" data-marker="bind-page">{_brand()}'
        '<section class="card">'
        "<h1>登录并绑定校园账号</h1>"
        '<p class="lede">凭据只在本机连接器中用于登录学校系统，不会上传云端，也不会写入日志。</p>'
        '<form class="form" method="post" action="/bind/login">'
        f'<input type="hidden" name="t" value="{html.escape(token)}">'
        '<label class="field"><span class="label">学号 / 账号</span>'
        '<input class="input" name="username" autocomplete="username" placeholder="请输入学号或账号" required></label>'
        '<label class="field"><span class="label">密码</span>'
        '<input class="input" name="password" type="password" autocomplete="current-password" placeholder="请输入校园账号密码" required></label>'
        '<label class="field"><span class="label">验证码 / 滑块（如学校要求）</span>'
        '<input class="input" name="captcha" autocomplete="off" placeholder="按学校登录页提示填写"></label>'
        '<button class="submit" type="submit">登录并绑定</button>'
        "</form>"
        '<p class="footnote"><span class="footnote-dot" aria-hidden="true"></span>'
        "仅在本机 127.0.0.1 提交；凭据不写入日志、不上传云端。</p>"
        "</section></main>"
    )
    return _page("校园搭子 · 校园绑定", body)


def _render_success(masked_account: str, capabilities: list[str]) -> str:
    caps = "、".join(html.escape(str(item)) for item in capabilities) or "无"
    body = (
        f'<main class="bind-shell" data-marker="bind-success">{_brand()}'
        '<section class="card state">'
        '<span class="state-icon ok" aria-hidden="true">✓</span>'
        "<h1>绑定成功</h1>"
        '<p class="lede">账号已绑定到本机连接器，可以关闭此页面并回到应用。</p>'
        '<dl class="facts">'
        f'<div class="fact"><dt>账号</dt><dd>{html.escape(masked_account)}</dd></div>'
        f'<div class="fact"><dt>可用能力</dt><dd>{caps}</dd></div>'
        "</dl></section></main>"
    )
    return _page("绑定成功", body)


def _render_error(message: str) -> str:
    body = (
        f'<main class="bind-shell" data-marker="bind-error">{_brand()}'
        '<section class="card state">'
        '<span class="state-icon err" aria-hidden="true">!</span>'
        "<h1>绑定未完成</h1>"
        f'<p class="lede">{html.escape(message)}</p>'
        '<p class="note">请根据提示处理；如链接已失效，请回到应用重新发起绑定。</p>'
        "</section></main>"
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
                # 不能设为 no-referrer：Chromium/Electron 在该策略下提交表单会发送 `Origin: null` 且不带 Referer，
                # 导致下方同源校验误判；same-origin 仅在同源（127.0.0.1 本机绑定页）内保留来源，不向外部泄露令牌。
                self.send_header("Referrer-Policy", "same-origin")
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
                if parsed.path == "/bind/bind.css":
                    self._send(200, _BIND_CSS, "text/css; charset=utf-8")
                    return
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
