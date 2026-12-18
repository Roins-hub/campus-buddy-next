"""教务解析器与周次过滤（fixture HTML）。"""

from __future__ import annotations

import json

import pytest
from support import FIXED_TODAY, FIXTURE_DIR, bind_direct, load_test_profile, load_test_routes

from campus_connector.audit import AuditLog
from campus_connector.errors import ConnectorError
from campus_connector.http_client import FixtureRoute, FixtureTransport
from campus_connector.jwglxt import (
    parse_exams,
    parse_grades,
    parse_json_exams,
    parse_json_grades,
    parse_json_schedule,
    parse_schedule,
)
from campus_connector.ratelimit import RateLimiter
from campus_connector.runtime import ConnectorRuntime, week_matches
from campus_connector.vault import InMemorySecretStore


def _read(name: str) -> str:
    return (FIXTURE_DIR / name).read_text(encoding="utf-8")


def test_week_matches() -> None:
    assert week_matches("1-16", 1) and week_matches("1-16", 16)
    assert not week_matches("1-8,10-16", 9)
    assert week_matches("1-8,10-16", 10)
    assert week_matches("1-16单", 15)
    assert not week_matches("1-16单", 16)
    assert week_matches("1-16双", 16)
    assert not week_matches("1-16双", 15)
    assert week_matches("1-16(单周)", 3)
    assert not week_matches("无法解析", 1)


def test_parse_schedule() -> None:
    courses = parse_schedule(_read("jw_schedule.html"))
    assert len(courses) == 5
    first = courses[0]
    assert first == {
        "name": "高等数学",
        "teacher": "张老师",
        "weekday": 1,
        "periods": "1-2",
        "weeks": "1-16",
        "location": "A101",
    }


def test_parse_grades_computes_weighted_gpa() -> None:
    items, weighted = parse_grades(_read("jw_grades.html"))
    assert len(items) == 2
    assert items[0]["name"] == "高等数学"
    assert items[0]["credit"] == 4.0
    assert weighted == 3.97


def test_parse_exams_and_empty() -> None:
    exams = parse_exams(_read("jw_exams.html"))
    assert exams[0] == {
        "course": "数据结构",
        "time": "2026-12-28 09:00-11:00",
        "location": "C305",
        "seat": "12",
    }
    assert parse_exams(_read("jw_empty_exams.html")) == []


def test_schema_changed_raises_instead_of_empty_success() -> None:
    broken = _read("jw_schema_changed.html")
    for parser in (parse_schedule, parse_grades, parse_exams):
        with pytest.raises(ConnectorError) as excinfo:
            parser(broken)
        assert excinfo.value.kind == "SCHEMA_CHANGED"


def test_parse_schedule_uses_custom_field_map() -> None:
    html = (
        '<table data-role="schedule"><tbody>'
        '<tr data-kc_mc="操作系统" data-js_m="刘老师" data-xq="3" '
        'data-jc="1-2" data-zc="1-8" data-dd="D101"></tr>'
        "</tbody></table>"
    )
    courses = parse_schedule(
        html,
        {
            "courseName": "kc_mc",
            "teacher": "js_m",
            "weekday": "xq",
            "periods": "jc",
            "weeks": "zc",
            "location": "dd",
        },
    )
    assert courses == [
        {
            "name": "操作系统",
            "teacher": "刘老师",
            "weekday": 3,
            "periods": "1-2",
            "weeks": "1-8",
            "location": "D101",
        }
    ]


def test_parse_json_kit_payloads() -> None:
    schedule_payload = json.dumps(
        {
            "kbList": [
                {
                    "kcmc": "操作系统",
                    "xm": "刘老师",
                    "xqj": "3",
                    "jcs": "1-2",
                    "zcd": "1-8",
                    "cdmc": "D101",
                }
            ]
        },
        ensure_ascii=False,
    )
    assert parse_json_schedule(schedule_payload) == [
        {
            "name": "操作系统",
            "teacher": "刘老师",
            "weekday": 3,
            "periods": "1-2",
            "weeks": "1-8",
            "location": "D101",
        }
    ]
    custom_payload = json.dumps(
        [
            {
                "kc_mc": "编译原理",
                "xm": "周老师",
                "xqj": 5,
                "jcs": "3-4",
                "zcd": "1-16",
                "cdmc": "E202",
            }
        ],
        ensure_ascii=False,
    )
    custom = parse_json_schedule(custom_payload, {"courseName": "kc_mc"})
    assert custom[0]["name"] == "编译原理" and custom[0]["weekday"] == 5

    grades_payload = json.dumps(
        {
            "items": [
                {"kcmc": "高等数学", "xf": "4", "cj": "92", "jd": "4.2", "kcxzmc": "必修"},
                {"kcmc": "大学英语", "xf": "2", "cj": "85", "jd": "3.5", "kcxzmc": "必修"},
            ]
        },
        ensure_ascii=False,
    )
    items, weighted = parse_json_grades(grades_payload)
    assert len(items) == 2 and items[0]["name"] == "高等数学" and weighted == 3.97

    exams_payload = json.dumps(
        {
            "items": [
                {
                    "kcmc": "数据结构",
                    "kssj": "2026-12-28 09:00-11:00",
                    "cdmc": "C305",
                    "zwh": "12",
                }
            ]
        },
        ensure_ascii=False,
    )
    assert parse_json_exams(exams_payload) == [
        {
            "course": "数据结构",
            "time": "2026-12-28 09:00-11:00",
            "location": "C305",
            "seat": "12",
        }
    ]

    for bad in ("not-json", '{"items": "oops"}', '{"rows": []}'):
        with pytest.raises(ConnectorError) as excinfo:
            parse_json_schedule(bad)
        assert excinfo.value.kind == "SCHEMA_CHANGED"
    bad_weekday = json.dumps([{"kcmc": "高数", "xqj": "周一"}], ensure_ascii=False)
    with pytest.raises(ConnectorError) as excinfo:
        parse_json_schedule(bad_weekday)
    assert excinfo.value.kind == "SCHEMA_CHANGED"
    with pytest.raises(ConnectorError) as excinfo:
        parse_json_grades('[{"kcmc": "高数", "xf": "四"}]')
    assert excinfo.value.kind == "SCHEMA_CHANGED"


def test_json_kit_and_term_encoding_query_params() -> None:
    profile = load_test_profile().model_copy(deep=True)
    profile.adapter.kit = "jwglxt_v9_json"
    profile.systems.academic.protocol = "jwglxt_v9_json"
    profile.systems.academic.field_map = {"courseName": "kc_mc"}
    profile.systems.academic.term_encoding = {"1": "3", "2": "22", "3": "16"}
    base = profile.systems.academic.base_url.rstrip("/")
    routes = load_test_routes() + [
        FixtureRoute(
            method="GET",
            url=base + "/jwglxt/kbcx/xskbcx_cxXsKb.html?xnm=2026&xqm=22",
            body=json.dumps(
                {
                    "kbList": [
                        {
                            "kc_mc": "编译原理",
                            "xm": "周老师",
                            "xqj": "5",
                            "jcs": "3-4",
                            "zcd": "1-16",
                            "cdmc": "E202",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
        ),
        FixtureRoute(
            method="GET",
            url=base + "/jwglxt/cjcx/cjcx_cxDgXscj.html?xnm=2026&xqm=22",
            body=json.dumps(
                {"items": [{"kcmc": "编译原理", "xf": "3", "cj": "90", "jd": "4.0", "kcxzmc": "必修"}]},
                ensure_ascii=False,
            ),
        ),
        FixtureRoute(
            method="GET",
            url=base + "/jwglxt/kwgl/kscx_cxXsksxxIndex.html?xnm=2026&xqm=22",
            body=json.dumps(
                {"items": [{"kcmc": "编译原理", "kssj": "2027-01-05 09:00", "cdmc": "E202", "zwh": "3"}]},
                ensure_ascii=False,
            ),
        ),
    ]
    transport = FixtureTransport(routes)
    runtime = ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=InMemorySecretStore(),
        audit=AuditLog(),
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    bind_direct(runtime)
    term = {"year": 2026, "semester": 2}
    schedule = runtime.academic_get_schedule(term=term)
    assert schedule["ok"] is True, schedule
    assert schedule["data"]["courses"][0]["name"] == "编译原理"
    grades = runtime.academic_get_grades(term=term)
    assert grades["ok"] is True and grades["data"]["weightedGpa"] == 4.0
    exams = runtime.academic_get_exams(term=term)
    assert exams["ok"] is True and exams["data"]["items"][0]["seat"] == "3"
    assert any("xnm=2026&xqm=22" in url for _, url in transport.calls)
