"""真实登录路径、静默重登与真实风格解析扩展（匿名 fixture / 合成 HTML，不访问真实学校）。"""

from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest
from support import (
    FIXED_TODAY,
    FIXTURE_DIR,
    TEST_PASSWORD,
    TEST_USERNAME,
    load_test_profile,
)

from campus_connector.audit import AuditLog
from campus_connector.errors import ConnectorError
from campus_connector.http_client import (
    FixtureRoute,
    FixtureTransport,
    HttpResponse,
    load_fixture_routes,
)
from campus_connector.jwglxt import (
    parse_exams,
    parse_grades,
    parse_json_exams,
    parse_json_schedule,
    parse_schedule,
)
from campus_connector.profile import SchoolProfile
from campus_connector.ratelimit import RateLimiter
from campus_connector.runtime import ConnectorRuntime
from campus_connector.vault import InMemorySecretStore

# 测试专用 1024-bit RSA 密钥（仅用于验证 PKCS#1 v1.5 加密流程，无任何真实用途）
RSA_N_B64 = (
    "plZOVUzQXFKqAEnMcjHFUo24Ywu1k++aiNJeBhxURDCYsZEJaZSkoANsjBQOwyoqupuszm8hdTUrEgRW3DGpA0s"
    "+LRqaBSE/EOOTISj1Pzuy2dLmoQfBsorV97MNr1OvklLyzYNG33LBtbapJBttyJgl1pr+Qpl0htB7z39lK5M="
)
RSA_D_B64 = (
    "Kfy5M0D7i4J2VTJLwDueApOxipbnE9u0l3r6rvIxtzDJKnFg/dy+nYGfwdBCVbNsK8SmH0ngGTT9lUOxJU4HylujTh85"
    "2TxiVuGZArrNXT5BYSh0pdQiRjPvmQzTe1T0BlLWovYgMxJSyiA5pTwlPwEBsnBgBcFRBP1HH2fjiTk="
)
RSA_N = int.from_bytes(base64.b64decode(RSA_N_B64), "big")
RSA_D = int.from_bytes(base64.b64decode(RSA_D_B64), "big")

JW_ENTRY = "https://jw.example.edu.cn/jwglxt/xtgl/login_slogin.html"
JW_BASE = "https://jw.example.edu.cn"
JW_PUBLIC_KEY_URL = "https://jw.example.edu.cn/jwglxt/xtgl/login_getPublicKey.html"
JW_INDEX = "https://jw.example.edu.cn/jwglxt/index.html"
JW_SCHEDULE_PATH = "/jwglxt/kbcx/xskbcx_cxXsKb.html"

JW_LOGIN_HTML = """<!doctype html>
<html><head><meta charset="utf-8"><title>教务登录</title></head>
<body>
  <form action="/jwglxt/xtgl/login_slogin.html" method="post">
    <input type="hidden" name="csrftoken" value="csrf-123">
    <label>学号 <input type="text" name="username"></label>
    <label>密码 <input type="password" name="password"></label>
    <button type="submit">登录</button>
  </form>
  <script src="/jwglxt/js/encrypt.js"></script>
  <script>var pubUrl = "login_getPublicKey.html";</script>
</body></html>"""

JW_LOGIN_CAPTCHA_HTML = """<!doctype html>
<html><head><meta charset="utf-8"><title>教务登录</title></head>
<body>
  <p>请输入图形验证码</p>
  <form action="/jwglxt/xtgl/login_slogin.html" method="post">
    <input type="hidden" name="csrftoken" value="csrf-123">
    <label>学号 <input type="text" name="username"></label>
    <label>密码 <input type="password" name="password"></label>
    <label>验证码 <input type="text" name="captcha"></label>
    <button type="submit">登录</button>
  </form>
  <script src="/jwglxt/js/encrypt.js"></script>
  <script>var pubUrl = "login_getPublicKey.html";</script>
</body></html>"""

JW_ERROR_HTML = """<!doctype html>
<html><head><meta charset="utf-8"><title>教务登录</title></head>
<body>
  <div class="error">用户名或密码错误</div>
  <form action="/jwglxt/xtgl/login_slogin.html" method="post">
    <input type="text" name="username">
    <input type="password" name="password">
  </form>
</body></html>"""

JW_MFA_HTML = """<!doctype html>
<html><head><meta charset="utf-8"><title>二次验证</title></head>
<body data-marker="mfa"><p>需要短信二次验证</p></body></html>"""

JW_SUCCESS_HTML = """<!doctype html>
<html><head><meta charset="utf-8"><title>教务系统</title></head>
<body><h1>教务系统首页</h1></body></html>"""


class CapturingTransport(FixtureTransport):
    """记录每次请求的 method/url/data，便于验证加密后密码与 POST 参数。"""

    def __init__(self, routes: list[FixtureRoute]) -> None:
        super().__init__(routes)
        self.payloads: list[tuple[str, str, dict[str, str]]] = []

    def request(
        self,
        method: str,
        url: str,
        *,
        data: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 10.0,
    ) -> HttpResponse:
        self.payloads.append((method.upper(), url, dict(data or {})))
        return super().request(method, url, data=data, headers=headers, timeout=timeout)


class ExpireOnceTransport(CapturingTransport):
    """模拟教务会话在首次课表请求时被服务端判定失效（401），之后恢复正常。"""

    def __init__(self, routes: list[FixtureRoute], expire_suffix: str) -> None:
        super().__init__(routes)
        self.expire_suffix = expire_suffix
        self.expired_once = False

    def request(
        self,
        method: str,
        url: str,
        *,
        data: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 10.0,
    ) -> HttpResponse:
        if (
            not self.expired_once
            and method.upper() == "GET"
            and url.endswith(self.expire_suffix)
        ):
            self.expired_once = True
            self.payloads.append((method.upper(), url, dict(data or {})))
            self.calls.append((method.upper(), url))
            return HttpResponse(status=401, url=url, headers={}, text="unauthorized")
        return super().request(method, url, data=data, headers=headers, timeout=timeout)


class JsonPostTransport(FixtureTransport):
    """按正方 JSON 接口契约响应 POST 表单，并记录请求。"""

    def __init__(self, responses: dict[str, str]) -> None:
        super().__init__([])
        self.responses = responses
        self.payloads: list[tuple[str, str, dict[str, str]]] = []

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
        self.payloads.append((method.upper(), url, dict(data or {})))
        if method.upper() == "POST":
            for suffix, body in self.responses.items():
                if suffix in url:
                    return HttpResponse(
                        status=200,
                        url=url,
                        headers={"Content-Type": "application/json; charset=utf-8"},
                        text=body,
                    )
        return super().request(method, url, data=data, headers=headers, timeout=timeout)


def _jw_profile(*, captcha: bool = False, kit: str = "jwglxt_v9") -> SchoolProfile:
    profile = load_test_profile().model_copy(deep=True)
    profile.auth.primary = "jw_password"
    profile.auth.methods = ["jw_password"]
    profile.auth.entry_url = JW_ENTRY
    profile.auth.captcha.type = "image" if captcha else "none"
    profile.adapter.kit = kit
    profile.systems.academic.protocol = kit
    return profile


def _jw_routes(
    *,
    captcha: bool = False,
    public_key_body: str | None = None,
    public_key_status: int = 200,
) -> list[FixtureRoute]:
    schedule_html = (FIXTURE_DIR / "jw_schedule.html").read_text(encoding="utf-8")
    routes = [
        FixtureRoute(
            method="GET",
            url=JW_ENTRY,
            status=200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            body=JW_LOGIN_CAPTCHA_HTML if captcha else JW_LOGIN_HTML,
        ),
        FixtureRoute(
            method="GET",
            url=JW_PUBLIC_KEY_URL,
            status=public_key_status,
            headers={"Content-Type": "application/json; charset=utf-8"},
            body=public_key_body
            if public_key_body is not None
            else json.dumps({"modulus": RSA_N_B64, "exponent": "AQAB"}),
        ),
        FixtureRoute(
            method="POST",
            url=JW_ENTRY,
            match_body_contains=["username=wrong-user"],
            status=200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            body=JW_ERROR_HTML,
        ),
        FixtureRoute(
            method="POST",
            url=JW_ENTRY,
            match_body_contains=["username=mfa-user"],
            status=200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            body=JW_MFA_HTML,
        ),
        FixtureRoute(
            method="POST",
            url=JW_ENTRY,
            status=302,
            headers={"Location": JW_INDEX},
        ),
        FixtureRoute(
            method="GET",
            url=JW_INDEX,
            status=200,
            headers={
                "Content-Type": "text/html; charset=utf-8",
                "Set-Cookie": "JW_SESSION=rsa-session; Path=/; HttpOnly",
            },
            body=JW_SUCCESS_HTML,
        ),
        FixtureRoute(
            method="GET",
            url=JW_BASE + JW_SCHEDULE_PATH,
            status=200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            body=schedule_html,
        ),
    ]
    return routes


def _make_runtime(
    profile: SchoolProfile, transport: FixtureTransport
) -> tuple[ConnectorRuntime, InMemorySecretStore, AuditLog]:
    store = InMemorySecretStore()
    audit = AuditLog()
    runtime = ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=store,
        audit=audit,
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    return runtime, store, audit


def _bind(
    runtime: ConnectorRuntime,
    username: str = TEST_USERNAME,
    password: str = TEST_PASSWORD,
    captcha: str | None = None,
) -> dict[str, object]:
    session = runtime.begin_binding()
    try:
        return runtime.complete_binding(
            session, username=username, password=password, captcha=captcha
        )
    finally:
        session.stop()


def _decrypt_pkcs1(cipher_b64: str) -> bytes:
    cipher = int.from_bytes(base64.b64decode(cipher_b64), "big")
    size = (RSA_N.bit_length() + 7) // 8
    encoded = pow(cipher, RSA_D, RSA_N).to_bytes(size, "big")
    assert encoded.startswith(b"\x00\x02")
    separator = encoded.index(b"\x00", 2)
    return encoded[separator + 1 :]


# ---- jw_password 登录与 RSA 加密 ----


def test_jw_password_binding_encrypts_password_with_rsa_public_key() -> None:
    transport = CapturingTransport(_jw_routes())
    runtime, store, audit = _make_runtime(_jw_profile(), transport)

    result = _bind(runtime)

    assert result["maskedAccount"] == "20****34"
    assert runtime.bound is True
    assert runtime.cookie_jar.header_value() is not None
    posts = [
        (url, data)
        for method, url, data in transport.payloads
        if method == "POST" and url == JW_ENTRY
    ]
    assert len(posts) == 1
    _, payload = posts[0]
    assert payload["username"] == TEST_USERNAME
    assert payload["csrftoken"] == "csrf-123"
    # 不得明文提交密码；密文可用测试私钥解出原密码
    assert payload["password"] != TEST_PASSWORD
    assert _decrypt_pkcs1(payload["password"]).decode("utf-8") == TEST_PASSWORD
    stored = json.loads(store.get_secret("example-univ:example-univ-jwglxt_v9:credentials") or "{}")
    assert stored == {"username": TEST_USERNAME, "password": TEST_PASSWORD}
    actions = [entry.action for entry in audit.entries]
    assert "auth.bind" in actions
    # 请求日志与审计不含明文密码
    assert TEST_PASSWORD not in json.dumps([entry.__dict__ for entry in audit.entries], ensure_ascii=False)


def test_jw_password_supports_inline_public_key_without_endpoint() -> None:
    inline_page = JW_LOGIN_HTML.replace(
        '<script>var pubUrl = "login_getPublicKey.html";</script>',
        f'<input type="hidden" id="publicKey" value=\'{{"modulus":"{RSA_N_B64}","exponent":"AQAB"}}\'>',
    )
    routes = _jw_routes(public_key_status=404)
    routes[0].body = inline_page
    transport = CapturingTransport(routes)
    runtime, _, _ = _make_runtime(_jw_profile(), transport)

    _bind(runtime)

    posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(posts) == 1
    assert _decrypt_pkcs1(posts[0]["password"]).decode("utf-8") == TEST_PASSWORD
    assert not any(url == JW_PUBLIC_KEY_URL for _, url, _ in transport.payloads)


def test_jw_password_requires_captcha_before_any_post() -> None:
    transport = CapturingTransport(_jw_routes(captcha=True))
    runtime, store, _ = _make_runtime(_jw_profile(captcha=True), transport)

    with pytest.raises(ConnectorError) as exc_info:
        _bind(runtime)
    assert exc_info.value.kind == "CAPTCHA_REQUIRED"
    assert not any(method == "POST" for method, _, _ in transport.payloads)
    assert store.get_secret("example-univ:example-univ-jwglxt_v9:credentials") is None

    result = _bind(runtime, captcha="9+1")
    assert result["maskedAccount"] == "20****34"
    posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(posts) == 1
    assert posts[0]["captcha"] == "9+1"


def test_jw_password_maps_credential_error_and_mfa_without_retry() -> None:
    transport = CapturingTransport(_jw_routes())
    runtime, store, _ = _make_runtime(_jw_profile(), transport)

    with pytest.raises(ConnectorError) as exc_info:
        _bind(runtime, username="wrong-user")
    assert exc_info.value.kind == "AUTH_FAILED"
    assert runtime.bound is False
    assert store.get_secret("example-univ:example-univ-jwglxt_v9:credentials") is None
    posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(posts) == 1

    with pytest.raises(ConnectorError) as mfa_info:
        _bind(runtime, username="mfa-user")
    assert mfa_info.value.kind == "MFA_REQUIRED"
    assert runtime.bound is False


def test_jw_password_rsa_key_failure_is_schema_changed_without_post() -> None:
    transport = CapturingTransport(_jw_routes(public_key_status=500))
    runtime, _, _ = _make_runtime(_jw_profile(), transport)

    with pytest.raises(ConnectorError) as exc_info:
        _bind(runtime)
    assert exc_info.value.kind == "SCHEMA_CHANGED"
    assert not any(method == "POST" for method, _, _ in transport.payloads)


# ---- 会话失效自动重登 ----


def test_session_expiry_triggers_single_silent_relogin_and_retry() -> None:
    transport = ExpireOnceTransport(_jw_routes(), JW_SCHEDULE_PATH)
    runtime, _, audit = _make_runtime(_jw_profile(), transport)
    _bind(runtime)
    assert runtime.bound is True

    result = runtime.academic_get_schedule()

    assert result["ok"] is True, result
    data = result["data"]
    assert isinstance(data, dict)
    assert len(data["courses"]) >= 1
    login_posts = [
        data
        for method, url, data in transport.payloads
        if method == "POST" and url == JW_ENTRY
    ]
    assert len(login_posts) == 2  # 绑定 1 次 + 自动重登 1 次
    assert "auth.relogin" in [entry.action for entry in audit.entries]


def test_silent_relogin_when_cookie_jar_cleared() -> None:
    transport = CapturingTransport(_jw_routes())
    runtime, _, _ = _make_runtime(_jw_profile(), transport)
    _bind(runtime)
    runtime.cookie_jar.clear()

    result = runtime.academic_get_schedule()

    assert result["ok"] is True, result
    assert runtime.cookie_jar.header_value() is not None
    login_posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(login_posts) == 2


def test_silent_relogin_wrong_stored_password_stops_and_clears_secret() -> None:
    transport = CapturingTransport(_jw_routes())
    runtime, store, _ = _make_runtime(_jw_profile(), transport)
    _bind(runtime)
    secret_key = "example-univ:example-univ-jwglxt_v9:credentials"
    store.set_secret(secret_key, json.dumps({"username": "wrong-user", "password": TEST_PASSWORD}))
    runtime.cookie_jar.clear()

    first = runtime.academic_get_schedule()
    assert first["ok"] is False
    assert first["error"]["kind"] == "AUTH_REQUIRED"
    assert store.get_secret(secret_key) is None
    login_posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(login_posts) == 2  # 绑定 1 次 + 重登尝试 1 次，错误密码不重试

    second = runtime.academic_get_schedule()
    assert second["ok"] is False
    assert second["error"]["kind"] == "AUTH_REQUIRED"
    login_posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(login_posts) == 2  # 已清除凭据，不再尝试登录


def test_silent_relogin_with_captcha_requires_rebind() -> None:
    transport = CapturingTransport(_jw_routes(captcha=True))
    runtime, store, _ = _make_runtime(_jw_profile(captcha=True), transport)
    _bind(runtime, captcha="9+1")
    runtime.cookie_jar.clear()

    result = runtime.academic_get_schedule()

    assert result["ok"] is False
    assert result["error"]["kind"] == "AUTH_REQUIRED"
    assert "验证码" in result["error"]["message"]
    assert runtime.bound is False
    # 未输入验证码时不发起密码 POST；凭据保留供用户重新绑定/验证码页面使用
    login_posts = [data for method, url, data in transport.payloads if method == "POST" and url == JW_ENTRY]
    assert len(login_posts) == 1
    assert store.get_secret("example-univ:example-univ-jwglxt_v9:credentials") is not None


# ---- 真实风格 HTML 表格 / JSON POST 解析 ----


def test_parse_schedule_real_header_table_in_non_default_column_order() -> None:
    html = """<!doctype html><html><body>
    <table id="kbtable">
      <thead><tr>
        <th>课程名称</th><th>星期</th><th>任课教师</th><th>上课节次</th><th>上课周次</th><th>上课地点</th>
      </tr></thead>
      <tbody>
        <tr><td>操作系统</td><td>3</td><td>刘老师</td><td>1-2</td><td>1-16</td><td>D401</td></tr>
        <tr><td>计算机网络</td><td>5</td><td>陈老师</td><td>3-4</td><td>1-8,10-16</td><td>E203</td></tr>
      </tbody>
    </table></body></html>"""
    courses = parse_schedule(html)
    assert [item["name"] for item in courses] == ["操作系统", "计算机网络"]
    assert courses[0] == {
        "name": "操作系统",
        "teacher": "刘老师",
        "weekday": 3,
        "periods": "1-2",
        "weeks": "1-16",
        "location": "D401",
    }
    assert courses[1]["weekday"] == 5
    assert courses[1]["weeks"] == "1-8,10-16"


def test_parse_grades_and_exams_real_header_tables() -> None:
    grades_html = """<html><body><table id="cj_table">
      <thead><tr><th>课程名称</th><th>学分</th><th>成绩</th><th>绩点</th><th>课程性质</th></tr></thead>
      <tbody>
        <tr><td>操作系统</td><td>3</td><td>92</td><td>4.2</td><td>必修</td></tr>
        <tr><td>体育</td><td>1</td><td>88</td><td>3.7</td><td>必修</td></tr>
      </tbody></table></body></html>"""
    items, weighted = parse_grades(grades_html)
    assert items[0]["name"] == "操作系统" and items[0]["credit"] == 3.0
    assert items[0]["score"] == "92" and items[0]["gradePoint"] == 4.2
    assert items[0]["nature"] == "必修"
    assert weighted == pytest.approx((3 * 4.2 + 1 * 3.7) / 4, abs=1e-2)

    exams_html = """<html><body><table id="ks_table">
      <thead><tr><th>课程名称</th><th>考试时间</th><th>考场</th><th>座位号</th></tr></thead>
      <tbody><tr><td>操作系统</td><td>2026-12-30 09:00</td><td>D401</td><td>12</td></tr></tbody>
    </table></body></html>"""
    exams = parse_exams(exams_html)
    assert exams == [
        {"course": "操作系统", "time": "2026-12-30 09:00", "location": "D401", "seat": "12"}
    ]


def test_parse_missing_real_table_raises_schema_changed() -> None:
    with pytest.raises(ConnectorError) as exc_info:
        parse_schedule("<html><body><p>系统维护中</p></body></html>")
    assert exc_info.value.kind == "SCHEMA_CHANGED"


def test_json_kit_posts_form_with_term_and_infers_current_term() -> None:
    schedule_body = json.dumps(
        {
            "kbList": [
                {
                    "kcmc": "操作系统",
                    "xm": "刘老师",
                    "xqj": "3",
                    "jcs": "1-2",
                    "zcd": "1-16",
                    "cdmc": "D401",
                }
            ]
        },
        ensure_ascii=False,
    )
    grades_body = json.dumps(
        {
            "items": [
                {
                    "kcmc": "操作系统",
                    "xf": "3",
                    "cj": "92",
                    "jd": "4.2",
                    "kcxzmc": "必修",
                }
            ]
        },
        ensure_ascii=False,
    )
    exams_body = json.dumps(
        {
            "items": [
                {
                    "kcmc": "操作系统",
                    "kssj": "2026-12-30 09:00",
                    "cdmc": "D401",
                    "zwh": "12",
                }
            ]
        },
        ensure_ascii=False,
    )
    transport = JsonPostTransport(
        {
            "/jwglxt/kbcx/xskbcx_cxXsKb.html": schedule_body,
            "/jwglxt/cjcx/cjcx_cxDgXscj.html": grades_body,
            "/jwglxt/kwgl/kscx_cxXsksxxIndex.html": exams_body,
        }
    )
    runtime, _, _ = _make_runtime(_jw_profile(kit="jwglxt_v9_json"), transport)
    runtime.bound = True
    runtime.cookie_jar.update_from_headers({"Set-Cookie": "JW_SESSION=json-session; Path=/"})

    result = runtime.academic_get_schedule({"year": 2026, "semester": 2})
    assert result["ok"] is True, result
    assert result["data"]["courses"][0]["name"] == "操作系统"
    schedule_post = [
        (method, url, data)
        for method, url, data in transport.payloads
        if JW_SCHEDULE_PATH in url
    ]
    assert len(schedule_post) == 1
    assert schedule_post[0][0] == "POST"
    assert "xnm=2026" in schedule_post[0][1] and "xqm=12" in schedule_post[0][1]
    assert schedule_post[0][2] == {"xnm": "2026", "xqm": "12"}

    # 不传 term 时按 profile 校历与当前日期推断当前学期（2026-12-17 属于 2026-2027 学年第一学期 -> xqm=3）
    inferred = runtime.academic_get_schedule()
    assert inferred["ok"] is True, inferred
    inferred_posts = [
        (url, data)
        for method, url, data in transport.payloads
        if JW_SCHEDULE_PATH in url
    ]
    assert len(inferred_posts) == 2
    assert "xnm=2026" in inferred_posts[1][0] and "xqm=3" in inferred_posts[1][0]
    assert inferred_posts[1][1] == {"xnm": "2026", "xqm": "3"}

    grades = runtime.academic_get_grades({"year": 2026, "semester": 2})
    assert grades["ok"] is True and grades["data"]["items"][0]["score"] == "92"
    exams = runtime.academic_get_exams({"year": 2026, "semester": 2})
    assert exams["ok"] is True and exams["data"]["items"][0]["seat"] == "12"


def test_json_parsers_reject_non_json_or_missing_list() -> None:
    with pytest.raises(ConnectorError) as exc_info:
        parse_json_schedule("<html>login</html>")
    assert exc_info.value.kind == "SCHEMA_CHANGED"
    with pytest.raises(ConnectorError) as exc_info:
        parse_json_exams('{"unexpected": []}')
    assert exc_info.value.kind == "SCHEMA_CHANGED"


def test_existing_fixture_routes_still_bind_via_default_cas(monkeypatch: pytest.MonkeyPatch) -> None:
    """默认 profile 仍按 CAS 模式登录：不因新增 jw_password 分支破坏既有流程。"""
    transport = CapturingTransport(load_fixture_routes(Path(FIXTURE_DIR)))
    runtime, store, _ = _make_runtime(load_test_profile(), transport)
    session = runtime.begin_binding()
    try:
        result = runtime.complete_binding(
            session, username=TEST_USERNAME, password=TEST_PASSWORD, captcha="7+3"
        )
    finally:
        session.stop()
    assert result["maskedAccount"] == "20****34"
    assert runtime.bound is True
    assert store.get_secret("example-univ:example-univ-jwglxt_v9:credentials") is not None
    posts = [data for method, url, data in transport.payloads if method == "POST"]
    assert len(posts) == 1
    assert posts[0]["password"] == TEST_PASSWORD  # CAS fixture 无 RSA 标记，保持原明文表单行为
