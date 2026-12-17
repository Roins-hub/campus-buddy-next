"""CAS 登录错误分类与 ConnectorRuntime 的 7 个工具全链路（fixture）。"""

from __future__ import annotations

import logging

import pytest
from support import (
    FIXTURE_COOKIE_VALUE,
    FIXTURE_DIR,
    MASKED_ACCOUNT,
    SECRET_KEY,
    TEST_CAPTCHA,
    TEST_PASSWORD,
    TEST_USERNAME,
    bind_direct,
    load_test_routes,
    route_for,
)

from campus_connector.errors import ConnectorError


def test_cas_wrong_password_stops_without_retry(runtime_factory) -> None:
    bundle = runtime_factory()
    session = bundle.runtime.begin_binding()
    try:
        with pytest.raises(ConnectorError) as excinfo:
            bundle.runtime.complete_binding(
                session,
                username=TEST_USERNAME,
                password="wrong-password",
                captcha=TEST_CAPTCHA,
            )
        assert excinfo.value.kind == "AUTH_FAILED"
        assert len([call for call in bundle.transport.calls if call[0] == "POST"]) == 1
        assert bundle.runtime.bound is False
        assert bundle.store.get_secret(SECRET_KEY) is None
        assert len(bundle.runtime.cookie_jar) == 0
    finally:
        session.stop()


def test_cas_requires_captcha_before_posting_credentials(runtime_factory) -> None:
    bundle = runtime_factory()
    session = bundle.runtime.begin_binding()
    try:
        with pytest.raises(ConnectorError) as excinfo:
            bundle.runtime.complete_binding(
                session, username=TEST_USERNAME, password=TEST_PASSWORD
            )
        assert excinfo.value.kind == "CAPTCHA_REQUIRED"
        assert [call for call in bundle.transport.calls if call[0] == "POST"] == []
    finally:
        session.stop()


def test_cas_mfa_required(runtime_factory) -> None:
    bundle = runtime_factory()
    session = bundle.runtime.begin_binding()
    try:
        with pytest.raises(ConnectorError) as excinfo:
            bundle.runtime.complete_binding(
                session,
                username="mfa-user",
                password=TEST_PASSWORD,
                captcha=TEST_CAPTCHA,
            )
        assert excinfo.value.kind == "MFA_REQUIRED"
        assert bundle.runtime.bound is False
    finally:
        session.stop()


def test_bind_result_includes_subject_ref_and_emits_bind_url(runtime_factory, capsys) -> None:
    bundle = runtime_factory()
    capsys.readouterr()
    session = bundle.runtime.begin_binding()
    try:
        captured = capsys.readouterr()
        assert "BIND_URL=" in captured.err
        url_lines = [line for line in captured.err.splitlines() if line.startswith("BIND_URL=")]
        assert url_lines[-1] == f"BIND_URL={session.url}"
        assert session.url.startswith("http://127.0.0.1:")
    finally:
        session.stop()

    data = bind_direct(bundle.runtime)
    assert data["maskedAccount"] == MASKED_ACCOUNT
    assert str(data["subjectRef"]).startswith("subj_")
    assert TEST_USERNAME not in str(data["subjectRef"])


def test_calendar_before_binding_and_auth_required(runtime_factory) -> None:
    bundle = runtime_factory()
    runtime = bundle.runtime
    status = runtime.auth_get_status()
    assert status["ok"] is True
    data = status["data"]
    assert data["bound"] is False
    assert "academic.schedule" in data["capabilities"]

    calendar = runtime.academic_get_calendar(date="2026-12-17")
    assert calendar["ok"] is True
    cal_data = calendar["data"]
    assert cal_data["date"] == "2026-12-17"
    assert cal_data["weekday"] == 4
    assert cal_data["weekdayName"] == "周四"
    assert cal_data["term"] == "2026-2027 学年第一学期"
    assert cal_data["teachingWeek"] == 15

    vacation = runtime.academic_get_calendar(date="2027-02-01")
    assert vacation["ok"] is True
    assert vacation["data"]["term"] == ""
    assert "学期未开始" in vacation["data"]["calendarNote"]

    for envelope in (
        runtime.academic_get_schedule(day="today"),
        runtime.academic_get_grades(),
        runtime.academic_get_exams(),
    ):
        assert envelope["ok"] is False
        assert envelope["error"]["kind"] == "AUTH_REQUIRED"


def test_full_bound_flow_and_log_redaction(bound_runtime, caplog) -> None:
    caplog.set_level(logging.INFO)
    bundle = bound_runtime
    runtime = bundle.runtime

    status = runtime.auth_get_status()
    assert status["data"]["bound"] is True
    assert status["data"]["maskedAccount"] == MASKED_ACCOUNT
    stored = bundle.store.get_secret(SECRET_KEY)
    assert stored is not None and TEST_USERNAME in stored and TEST_PASSWORD in stored

    today = runtime.academic_get_schedule(day="today")
    assert today["ok"] is True
    assert today["data"]["teachingWeek"] == 15
    assert [course["name"] for course in today["data"]["courses"]] == ["数据结构", "体育"]

    tomorrow = runtime.academic_get_schedule(day="tomorrow")
    assert [course["name"] for course in tomorrow["data"]["courses"]] == ["线性代数"]

    this_week = runtime.academic_get_schedule(day="this_week")
    this_week_names = {course["name"] for course in this_week["data"]["courses"]}
    assert this_week_names == {"高等数学", "数据结构", "体育", "线性代数"}

    next_week = runtime.academic_get_schedule(day="next_week")
    next_week_names = {course["name"] for course in next_week["data"]["courses"]}
    assert next_week_names == {"高等数学", "大学英语", "数据结构", "线性代数"}

    monday = runtime.academic_get_schedule(weekday=1, week=16)
    assert [course["name"] for course in monday["data"]["courses"]] == ["高等数学"]

    grades = runtime.academic_get_grades()
    assert grades["ok"] is True
    assert grades["data"]["weightedGpa"] == 3.97
    assert len(grades["data"]["items"]) == 2

    exams = runtime.academic_get_exams()
    assert exams["ok"] is True
    assert len(exams["data"]["items"]) == 2

    # 日志/审计不含密码、完整学号、Cookie
    audit_text = " ".join(entry.__dict__.__repr__() for entry in bundle.audit.entries)
    combined = caplog.text + audit_text
    assert TEST_PASSWORD not in combined
    assert TEST_USERNAME not in combined
    assert FIXTURE_COOKIE_VALUE not in combined
    assert any(entry.action == "auth.bind" and entry.outcome == "ok" for entry in bundle.audit.entries)

    logout = runtime.auth_logout()
    assert logout == {"ok": True}
    assert bundle.store.get_secret(SECRET_KEY) is None
    assert len(runtime.cookie_jar) == 0
    assert runtime.bound is False
    assert runtime.masked_account is None
    assert runtime.auth_get_status()["data"]["bound"] is False
    assert runtime.academic_get_schedule()["error"]["kind"] == "AUTH_REQUIRED"


def test_schedule_schema_changed_returns_error(runtime_factory) -> None:
    routes = load_test_routes()
    route_for(routes, "xskbcx_cxXsKb.html").body = (
        FIXTURE_DIR / "jw_schema_changed.html"
    ).read_text(encoding="utf-8")
    bundle = runtime_factory(routes)
    bind_direct(bundle.runtime)
    envelope = bundle.runtime.academic_get_schedule(day="today")
    assert envelope["ok"] is False
    assert envelope["error"]["kind"] == "SCHEMA_CHANGED"


def test_schedule_timeout_and_rate_limited_errors(runtime_factory) -> None:
    timeout_routes = load_test_routes()
    route_for(timeout_routes, "xskbcx_cxXsKb.html").error = "timeout"
    bundle = runtime_factory(timeout_routes)
    bind_direct(bundle.runtime)
    timeout = bundle.runtime.academic_get_schedule(day="today")
    assert timeout["ok"] is False
    assert timeout["error"]["kind"] == "UPSTREAM_DOWN"
    assert timeout["error"]["retryable"] is True

    limited_routes = load_test_routes()
    route_for(limited_routes, "cjcx_cxDgXscj.html").status = 429
    bundle = runtime_factory(limited_routes)
    bind_direct(bundle.runtime)
    limited = bundle.runtime.academic_get_grades()
    assert limited["ok"] is False
    assert limited["error"]["kind"] == "RATE_LIMITED"
    assert limited["error"]["retryable"] is True


def test_empty_exams_returns_ok_empty_list(runtime_factory) -> None:
    routes = load_test_routes()
    route_for(routes, "kscx_cxXsksxxIndex.html").body = (
        FIXTURE_DIR / "jw_empty_exams.html"
    ).read_text(encoding="utf-8")
    bundle = runtime_factory(routes)
    bind_direct(bundle.runtime)
    envelope = bundle.runtime.academic_get_exams()
    assert envelope == {
        "ok": True,
        "data": {"term": "2026-2027 学年第一学期", "items": []},
    }


def test_redirect_to_non_allowlisted_host_blocks_binding(runtime_factory) -> None:
    routes = load_test_routes()
    for route in routes:
        if (
            route.method == "POST"
            and route.url.endswith("/authserver/login")
            and not route.match_body_contains
        ):
            route.headers = {"Location": "https://evil.example.com/steal"}
            break
    bundle = runtime_factory(routes)
    with pytest.raises(ConnectorError) as excinfo:
        bind_direct(bundle.runtime)
    assert excinfo.value.kind == "NOT_CONFIGURED"
    assert bundle.runtime.bound is False
    assert len(bundle.runtime.cookie_jar) == 0
    assert not any("evil.example.com" in url for _, url in bundle.transport.calls)
