"""教务解析器与周次过滤（fixture HTML）。"""

from __future__ import annotations

import pytest
from support import FIXTURE_DIR

from campus_connector.errors import ConnectorError
from campus_connector.jwglxt import parse_exams, parse_grades, parse_schedule
from campus_connector.runtime import week_matches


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
