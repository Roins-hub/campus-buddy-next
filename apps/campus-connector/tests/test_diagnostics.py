"""P1-H 自助适配器只读连接诊断（adapter_diagnose）。"""

from __future__ import annotations

import json

from support import FIXED_TODAY, RuntimeBundle, load_test_profile, load_test_routes

from campus_connector.audit import AuditLog
from campus_connector.diagnostics import run_adapter_diagnostics
from campus_connector.http_client import FixtureRoute, FixtureTransport
from campus_connector.profile import load_profile
from campus_connector.ratelimit import RateLimiter
from campus_connector.runtime import ConnectorRuntime
from campus_connector.vault import InMemorySecretStore


def _statuses(report: dict) -> dict[str, dict]:
    return {item["id"]: item for item in report["checks"]}


def test_diagnose_passes_on_example_fixture(bound_runtime: RuntimeBundle) -> None:
    bundle = bound_runtime
    result = bundle.runtime.adapter_diagnose()
    assert result["ok"] is True
    report = result["data"]
    assert isinstance(report, dict)
    assert report["overall"] == "pass"
    checks = _statuses(report)
    assert [item["id"] for item in report["checks"]] == [
        "profile",
        "profile_fields",
        "auth_page",
        "academic_schedule",
        "academic_grades",
        "academic_exams",
        "calendar",
        "security",
    ]
    assert all(item["status"] == "pass" for item in report["checks"])
    assert "登录表单" in checks["auth_page"]["message"]
    assert "未登录仅检查" in checks["academic_schedule"]["message"]
    assert "第" in checks["calendar"]["message"] and "教学周" in checks["calendar"]["message"]
    # 不泄露页面原文或一次性票据
    text = json.dumps(result, ensure_ascii=False)
    assert "<form" not in text
    assert "ST-EXAMPLE" not in text
    assert "password" not in text.lower()


def test_diagnose_reports_auth_and_path_failures() -> None:
    profile = load_test_profile()
    routes = [
        FixtureRoute(
            method="GET",
            url=profile.auth.entry_url,
            status=404,
            body="not found",
        ),
        FixtureRoute(
            method="GET",
            url=profile.systems.academic.base_url.rstrip("/") + profile.systems.academic.paths.schedule,
            status=404,
            body="not found",
        ),
        FixtureRoute(
            method="GET",
            url=profile.systems.academic.base_url.rstrip("/") + profile.systems.academic.paths.grades,
            error="timeout",
        ),
        FixtureRoute(
            method="GET",
            url=profile.systems.academic.base_url.rstrip("/") + profile.systems.academic.paths.exams,
            status=500,
            body="oops",
        ),
    ]
    transport = FixtureTransport(routes)
    audit = AuditLog()
    runtime = ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=InMemorySecretStore(),
        audit=audit,
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    result = runtime.adapter_diagnose()
    assert result["ok"] is True
    report = result["data"]
    assert report["overall"] == "fail"
    checks = _statuses(report)
    assert checks["auth_page"]["status"] == "fail"
    assert "HTTP 404" in checks["auth_page"]["message"]
    assert checks["academic_schedule"]["status"] == "fail"
    assert "HTTP 404" in checks["academic_schedule"]["message"]
    assert checks["academic_grades"]["status"] == "fail"
    assert "超时" in checks["academic_grades"]["message"]
    assert checks["academic_exams"]["status"] == "fail"
    assert "暂时不可用" in checks["academic_exams"]["message"]
    assert checks["profile"]["status"] == "pass"
    assert checks["profile_fields"]["status"] == "pass"
    assert checks["security"]["status"] == "pass"
    # 所有请求均经审计（不记录页面原文）
    assert any(entry.action.startswith("http GET") for entry in audit.entries)


def test_diagnose_warns_on_missing_calendar_and_not_crashing() -> None:
    profile = load_test_profile().model_copy(deep=True)
    profile.calendar.terms = []
    transport = FixtureTransport(load_test_routes())
    runtime = ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=InMemorySecretStore(),
        audit=AuditLog(),
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    result = runtime.adapter_diagnose()
    assert result["ok"] is True
    report = result["data"]
    assert report["overall"] == "warn"
    checks = _statuses(report)
    assert checks["calendar"]["status"] == "warn"
    assert "尚未配置学期校历" in checks["calendar"]["message"]
    assert checks["auth_page"]["status"] == "pass"


def test_diagnose_reports_profile_field_issues_without_requesting_bad_paths() -> None:
    profile = load_test_profile().model_copy(deep=True)
    profile.systems.academic.field_map = {}
    profile.systems.academic.paths.grades = "jwglxt/grades.html"
    transport = FixtureTransport(load_test_routes())
    runtime = ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=InMemorySecretStore(),
        audit=AuditLog(),
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    result = runtime.adapter_diagnose()
    assert result["ok"] is True
    report = result["data"]
    assert report["overall"] == "fail"
    checks = _statuses(report)
    assert checks["profile_fields"]["status"] == "fail"
    assert "字段映射缺少" in checks["profile_fields"]["message"]
    assert checks["academic_grades"]["status"] == "fail"
    assert "必须以 / 开头" in checks["academic_grades"]["message"]
    # 非法路径未发起网络请求
    grades_url = profile.systems.academic.base_url.rstrip("/") + "/jwglxt/grades.html"
    assert all(url != grades_url for _, url in transport.calls)


def test_diagnose_returns_not_configured_without_profile() -> None:
    runtime = ConnectorRuntime(profile=None)
    result = runtime.adapter_diagnose()
    assert result["ok"] is False
    assert result["error"]["kind"] == "NOT_CONFIGURED"


def test_run_adapter_diagnostics_reports_mfa_and_captcha_warnings() -> None:
    profile = load_test_profile()
    html = (
        '<form method="post"><input name="username" /><input name="password" type="password" />'
        '<input name="captcha" /><span data-cas-mfa="required"></span></form>'
    )
    routes = [
        FixtureRoute(method="GET", url=profile.auth.entry_url, status=200, body=html),
    ]
    transport = FixtureTransport(routes)
    audit = AuditLog()
    http = ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=InMemorySecretStore(),
        audit=audit,
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )._http
    assert http is not None
    report = run_adapter_diagnostics(
        profile,
        http,
        {"term": "2026-2027 学年第一学期", "teachingWeek": 15},
    )
    checks = _statuses(report)
    assert checks["auth_page"]["status"] == "warn"
    assert "验证码" in checks["auth_page"]["message"]
    assert "二次验证" in checks["auth_page"]["message"]


def test_diagnose_with_generated_profile_with_empty_terms_is_warn(tmp_path) -> None:
    # 控制面预览 profile（空校历）直接交给加载器与诊断：应能加载并给出校历 warn
    profile_data = {
        "schemaVersion": 1,
        "profileVersion": "2026.12.0",
        "school": {
            "id": "preview-school",
            "name": "配置预览学校",
            "shortName": "配置预览",
            "campuses": [{"id": "main", "name": "主校区"}],
            "timezone": "Asia/Shanghai",
            "locale": "zh-CN",
        },
        "adapter": {
            "kit": "jwglxt_v9",
            "apiVersion": "1.2",
            "minClient": "1.0.0",
            "capabilities": ["auth.cas", "academic.calendar"],
        },
        "auth": {
            "methods": ["cas"],
            "primary": "cas",
            "entryUrl": "https://ids.example.edu.cn/authserver",
            "captcha": {"type": "none", "interactive": True},
        },
        "systems": {
            "academic": {
                "baseUrl": "https://jw.example.edu.cn",
                "protocol": "jwglxt_v9",
                "capabilities": ["academic.schedule"],
                "paths": {
                    "schedule": "/jwglxt/kbcx/xskbcx_cxXsKb.html",
                    "grades": "/jwglxt/cjcx/cjcx_cxDgXscj.html",
                    "exams": "/jwglxt/kwgl/kscx_cxXsksxxIndex.html",
                },
                "fieldMap": {
                    "courseName": "kcmc",
                    "teacher": "xm",
                    "weekday": "xqj",
                    "periods": "jcs",
                    "weeks": "zcd",
                    "location": "cdmc",
                },
            }
        },
        "calendar": {
            "terms": [],
            "teachingWeekAnchor": {"date": "2026-12-18", "week": 1},
        },
        "egressAllowlist": ["ids.example.edu.cn", "jw.example.edu.cn"],
        "legal": {"readOnly": True, "authorizationRef": "USER-SELF-DECLARED"},
    }
    profile_path = tmp_path / "preview.profile.json"
    profile_path.write_text(json.dumps(profile_data, ensure_ascii=False), encoding="utf-8")
    profile = load_profile(profile_path)
    runtime = ConnectorRuntime(
        profile=profile,
        transport=FixtureTransport(load_test_routes()),
        secret_store=InMemorySecretStore(),
        audit=AuditLog(),
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    result = runtime.adapter_diagnose()
    assert result["ok"] is True
    report = result["data"]
    assert report["overall"] == "warn"
    checks = _statuses(report)
    assert checks["auth_page"]["status"] == "pass"
    assert checks["calendar"]["status"] == "warn"
    assert checks["security"]["status"] == "pass"
