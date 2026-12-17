"""协议族 kit：正方教务 v9 只读解析（课表 / 成绩 / 考试）。

解析失败必须抛 SCHEMA_CHANGED，不得返回空数组冒充成功。
"""

from __future__ import annotations

from html.parser import HTMLParser
from urllib.parse import urljoin

from .errors import ConnectorError
from .http_client import HttpClient
from .profile import SchoolProfile


class _TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.tables: list[dict[str, object]] = []
        self._table: dict[str, object] | None = None
        self._row: dict[str, object] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {key.lower(): (value or "") for key, value in attrs}
        if tag == "table":
            role = values.get("data-role") or values.get("id", "")
            self._table = {"role": role, "rows": []}
            self.tables.append(self._table)
        elif tag == "tr" and self._table is not None:
            data = {key[5:]: value for key, value in values.items() if key.startswith("data-")}
            self._row = {"attrs": data, "cells": []}
            rows = self._table["rows"]
            assert isinstance(rows, list)
            rows.append(self._row)
        elif tag in {"td", "th"} and self._row is not None:
            self._cell = []

    def handle_endtag(self, tag: str) -> None:
        if tag in {"td", "th"} and self._cell is not None and self._row is not None:
            cells = self._row["cells"]
            assert isinstance(cells, list)
            cells.append(" ".join("".join(self._cell).split()))
            self._cell = None
        elif tag == "tr":
            self._row = None
        elif tag == "table":
            self._table = None

    def handle_data(self, data: str) -> None:
        if self._cell is not None:
            self._cell.append(data)


def _parse_tables(html: str) -> list[dict[str, object]]:
    parser = _TableParser()
    parser.feed(html)
    parser.close()
    return parser.tables


def _find_table(html: str, role: str) -> dict[str, object] | None:
    for table in _parse_tables(html):
        if table["role"] == role:
            return table
    return None


def _value(row: dict[str, object], attr: str, cell_index: int, default: str = "") -> str:
    attrs = row["attrs"]
    assert isinstance(attrs, dict)
    # HTMLParser 会把属性名转为小写
    if attr.lower() in attrs:
        return str(attrs[attr.lower()]).strip()
    cells = row["cells"]
    assert isinstance(cells, list)
    if cell_index < len(cells):
        return str(cells[cell_index]).strip()
    return default


def _data_rows(table: dict[str, object]) -> list[dict[str, object]]:
    rows = table["rows"]
    assert isinstance(rows, list)
    return [
        row
        for row in rows
        if isinstance(row, dict) and (row.get("attrs") or row.get("cells"))
    ]


def parse_schedule(html: str) -> list[dict[str, object]]:
    table = _find_table(html, "schedule")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "课表页面结构变化（未找到课表）")
    courses: list[dict[str, object]] = []
    for row in _data_rows(table):
        name = _value(row, "course", 0)
        if not name:
            continue
        try:
            weekday = int(_value(row, "weekday", 1, "0"))
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段解析失败") from exc
        if not 1 <= weekday <= 7:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段超出范围")
        courses.append(
            {
                "name": name,
                "teacher": _value(row, "teacher", 2),
                "weekday": weekday,
                "periods": _value(row, "periods", 3),
                "weeks": _value(row, "weeks", 4),
                "location": _value(row, "location", 5),
            }
        )
    return courses


def parse_grades(html: str) -> tuple[list[dict[str, object]], float | None]:
    table = _find_table(html, "grades")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "成绩页面结构变化（未找到成绩表）")
    items: list[dict[str, object]] = []
    for row in _data_rows(table):
        name = _value(row, "course", 0)
        if not name:
            continue
        try:
            credit = float(_value(row, "credit", 1, "0"))
            grade_point = float(_value(row, "gradePoint", 3, "0"))
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "成绩表学分/绩点字段解析失败") from exc
        items.append(
            {
                "name": name,
                "credit": credit,
                "score": _value(row, "score", 2),
                "gradePoint": grade_point,
                "nature": _value(row, "nature", 4),
            }
        )
    total_credit = sum(float(item["credit"]) for item in items)
    weighted: float | None = None
    if items and total_credit > 0:
        weighted = round(
            sum(float(item["credit"]) * float(item["gradePoint"]) for item in items) / total_credit,
            2,
        )
    return items, weighted


def parse_exams(html: str) -> list[dict[str, object]]:
    table = _find_table(html, "exams")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "考试页面结构变化（未找到考试表）")
    exams: list[dict[str, object]] = []
    for row in _data_rows(table):
        course = _value(row, "course", 0)
        if not course:
            continue
        exams.append(
            {
                "course": course,
                "time": _value(row, "time", 1),
                "location": _value(row, "location", 2),
                "seat": _value(row, "seat", 3),
            }
        )
    return exams


class AcademicClient:
    def __init__(self, profile: SchoolProfile, http: HttpClient) -> None:
        self.profile = profile
        self.http = http

    def _url(self, path_key: str) -> str:
        paths = self.profile.systems.academic.paths
        path = getattr(paths, path_key)
        base = self.profile.systems.academic.base_url.rstrip("/") + "/"
        return urljoin(base, str(path).lstrip("/"))

    def _fetch(self, path_key: str, capability: str) -> str:
        response = self.http.request("GET", self._url(path_key), capability=capability)
        if response.status in {401, 403}:
            raise ConnectorError("AUTH_REQUIRED", "教务会话已失效，请重新绑定")
        if 'type="password"' in response.text or "/authserver" in response.url:
            raise ConnectorError("AUTH_REQUIRED", "尚未登录教务系统，请先调用 auth_bind")
        if response.status >= 400:
            raise ConnectorError("UPSTREAM_DOWN", "教务系统返回异常")
        return response.text

    def fetch_schedule(self) -> list[dict[str, object]]:
        return parse_schedule(self._fetch("schedule", "academic.schedule"))

    def fetch_grades(self) -> tuple[list[dict[str, object]], float | None]:
        return parse_grades(self._fetch("grades", "academic.grades"))

    def fetch_exams(self) -> list[dict[str, object]]:
        return parse_exams(self._fetch("exams", "academic.exams"))
