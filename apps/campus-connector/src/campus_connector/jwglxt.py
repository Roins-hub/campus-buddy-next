"""协议族 kit：正方教务 v9 只读解析（课表 / 成绩 / 考试）。

支持两个协议族 kit（见 ADR-0004 / ADR-0016）：
- jwglxt_v9：HTML 页面解析（按 profile.systems.academic.fieldMap 读取 data-* 属性，缺失时回退逻辑名/列序）；
- jwglxt_v9_json：正方 v9 JSON 接口解析（GET 页面/接口，返回 JSON 列表）。

字段映射由 profile.systems.academic.fieldMap 声明（缺省键使用默认值），学期编码
profile.systems.academic.termEncoding 用于把学期 1/2/3 映射为学校系统的 xqm 查询参数。
解析失败必须抛 SCHEMA_CHANGED，不得返回空数组冒充成功。
"""

from __future__ import annotations

import json
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urlencode, urljoin

from .errors import ConnectorError
from .http_client import HttpClient
from .profile import SchoolProfile

DEFAULT_FIELD_MAP = {
    "courseName": "kcmc",
    "teacher": "xm",
    "weekday": "xqj",
    "periods": "jcs",
    "weeks": "zcd",
    "location": "cdmc",
}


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


def _value(
    row: dict[str, object],
    attrs: tuple[str, ...],
    cell_index: int,
    default: str = "",
) -> str:
    values = row["attrs"]
    assert isinstance(values, dict)
    # HTMLParser 会把属性名转为小写
    for attr in attrs:
        key = attr.lower()
        if key in values:
            return str(values[key]).strip()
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


def _resolved_field_map(field_map: dict[str, str] | None) -> dict[str, str]:
    return {**DEFAULT_FIELD_MAP, **(field_map or {})}


def parse_schedule(
    html: str, field_map: dict[str, str] | None = None
) -> list[dict[str, object]]:
    table = _find_table(html, "schedule")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "课表页面结构变化（未找到课表）")
    mapping = _resolved_field_map(field_map)
    courses: list[dict[str, object]] = []
    for row in _data_rows(table):
        name = _value(row, (mapping["courseName"], "course"), 0)
        if not name:
            continue
        try:
            weekday = int(_value(row, (mapping["weekday"], "weekday"), 1, "0"))
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段解析失败") from exc
        if not 1 <= weekday <= 7:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段超出范围")
        courses.append(
            {
                "name": name,
                "teacher": _value(row, (mapping["teacher"], "teacher"), 2),
                "weekday": weekday,
                "periods": _value(row, (mapping["periods"], "periods"), 3),
                "weeks": _value(row, (mapping["weeks"], "weeks"), 4),
                "location": _value(row, (mapping["location"], "location"), 5),
            }
        )
    return courses


def parse_grades(html: str) -> tuple[list[dict[str, object]], float | None]:
    table = _find_table(html, "grades")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "成绩页面结构变化（未找到成绩表）")
    items: list[dict[str, object]] = []
    for row in _data_rows(table):
        name = _value(row, ("course",), 0)
        if not name:
            continue
        try:
            credit = float(_value(row, ("credit",), 1, "0"))
            grade_point = float(_value(row, ("gradePoint",), 3, "0"))
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "成绩表学分/绩点字段解析失败") from exc
        items.append(
            {
                "name": name,
                "credit": credit,
                "score": _value(row, ("score",), 2),
                "gradePoint": grade_point,
                "nature": _value(row, ("nature",), 4),
            }
        )
    return items, _weighted_gpa(items)


def parse_exams(html: str) -> list[dict[str, object]]:
    table = _find_table(html, "exams")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "考试页面结构变化（未找到考试表）")
    exams: list[dict[str, object]] = []
    for row in _data_rows(table):
        course = _value(row, ("course",), 0)
        if not course:
            continue
        exams.append(
            {
                "course": course,
                "time": _value(row, ("time",), 1),
                "location": _value(row, ("location",), 2),
                "seat": _value(row, ("seat",), 3),
            }
        )
    return exams


def _weighted_gpa(items: list[dict[str, object]]) -> float | None:
    total_credit = sum(float(item["credit"]) for item in items)
    if items and total_credit > 0:
        return round(
            sum(float(item["credit"]) * float(item["gradePoint"]) for item in items)
            / total_credit,
            2,
        )
    return None


# ---- jwglxt_v9_json：正方 v9 JSON 接口模式 ----


def _json_rows(text: str, keys: tuple[str, ...], label: str) -> list[object]:
    try:
        payload = json.loads(text)
    except (json.JSONDecodeError, TypeError) as exc:
        raise ConnectorError("SCHEMA_CHANGED", f"{label}返回内容不是合法 JSON") from exc
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in keys:
            if key in payload:
                value = payload[key]
                if isinstance(value, list):
                    return value
                raise ConnectorError("SCHEMA_CHANGED", f"{label} JSON 字段 {key} 不是数组")
    raise ConnectorError("SCHEMA_CHANGED", f"{label} JSON 缺少列表字段（{'/'.join(keys)}）")


def _json_text(row: dict[str, Any], key: str) -> str:
    value = row.get(key)
    if value is None or isinstance(value, (dict, list)):
        return ""
    return str(value).strip()


def parse_json_schedule(
    text: str, field_map: dict[str, str] | None = None
) -> list[dict[str, object]]:
    rows = _json_rows(text, ("kbList", "items", "courses"), "课表接口")
    mapping = _resolved_field_map(field_map)
    courses: list[dict[str, object]] = []
    for row in rows:
        if not isinstance(row, dict):
            raise ConnectorError("SCHEMA_CHANGED", "课表 JSON 行结构异常")
        name = _json_text(row, mapping["courseName"])
        if not name:
            continue
        raw_weekday = _json_text(row, mapping["weekday"])
        try:
            weekday = int(raw_weekday)
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段解析失败") from exc
        if not 1 <= weekday <= 7:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段超出范围")
        courses.append(
            {
                "name": name,
                "teacher": _json_text(row, mapping["teacher"]),
                "weekday": weekday,
                "periods": _json_text(row, mapping["periods"]),
                "weeks": _json_text(row, mapping["weeks"]),
                "location": _json_text(row, mapping["location"]),
            }
        )
    return courses


def parse_json_grades(text: str) -> tuple[list[dict[str, object]], float | None]:
    rows = _json_rows(text, ("items", "cjList", "grades"), "成绩接口")
    items: list[dict[str, object]] = []
    for row in rows:
        if not isinstance(row, dict):
            raise ConnectorError("SCHEMA_CHANGED", "成绩 JSON 行结构异常")
        name = _json_text(row, "kcmc")
        if not name:
            continue
        try:
            credit = float(_json_text(row, "xf") or "0")
            grade_point = float(_json_text(row, "jd") or "0")
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "成绩表学分/绩点字段解析失败") from exc
        items.append(
            {
                "name": name,
                "credit": credit,
                "score": _json_text(row, "cj"),
                "gradePoint": grade_point,
                "nature": _json_text(row, "kcxzmc"),
            }
        )
    return items, _weighted_gpa(items)


def parse_json_exams(text: str) -> list[dict[str, object]]:
    rows = _json_rows(text, ("items", "ksList", "exams"), "考试接口")
    exams: list[dict[str, object]] = []
    for row in rows:
        if not isinstance(row, dict):
            raise ConnectorError("SCHEMA_CHANGED", "考试 JSON 行结构异常")
        course = _json_text(row, "kcmc")
        if not course:
            continue
        exams.append(
            {
                "course": course,
                "time": _json_text(row, "kssj"),
                "location": _json_text(row, "cdmc"),
                "seat": _json_text(row, "zwh"),
            }
        )
    return exams


class AcademicClient:
    def __init__(self, profile: SchoolProfile, http: HttpClient) -> None:
        self.profile = profile
        self.http = http
        self.kit = profile.adapter.kit
        self.field_map = dict(profile.systems.academic.field_map or {})
        self.term_encoding = dict(profile.systems.academic.term_encoding or {})

    def _url(self, path_key: str, term: dict[str, Any] | None = None) -> str:
        paths = self.profile.systems.academic.paths
        path = getattr(paths, path_key)
        base = self.profile.systems.academic.base_url.rstrip("/") + "/"
        url = urljoin(base, str(path).lstrip("/"))
        if isinstance(term, dict):
            params: dict[str, str] = {}
            year = term.get("year")
            semester = term.get("semester")
            if isinstance(year, int) and 2000 <= year <= 2100:
                params["xnm"] = str(year)
            if isinstance(semester, int) and semester in (1, 2, 3):
                code = str(self.term_encoding.get(str(semester), "")).strip()
                if code:
                    params["xqm"] = code
            if params:
                separator = "&" if "?" in url else "?"
                url = f"{url}{separator}{urlencode(params)}"
        return url

    def _fetch(
        self, path_key: str, capability: str, term: dict[str, Any] | None = None
    ) -> str:
        response = self.http.request(
            "GET", self._url(path_key, term), capability=capability
        )
        if response.status in {401, 403}:
            raise ConnectorError("AUTH_REQUIRED", "教务会话已失效，请重新绑定")
        if 'type="password"' in response.text or "/authserver" in response.url:
            raise ConnectorError("AUTH_REQUIRED", "尚未登录教务系统，请先调用 auth_bind")
        if response.status >= 400:
            raise ConnectorError("UPSTREAM_DOWN", "教务系统返回异常")
        return response.text

    def fetch_schedule(
        self, term: dict[str, Any] | None = None
    ) -> list[dict[str, object]]:
        text = self._fetch("schedule", "academic.schedule", term)
        if self.kit == "jwglxt_v9_json":
            return parse_json_schedule(text, self.field_map)
        return parse_schedule(text, self.field_map)

    def fetch_grades(
        self, term: dict[str, Any] | None = None
    ) -> tuple[list[dict[str, object]], float | None]:
        text = self._fetch("grades", "academic.grades", term)
        if self.kit == "jwglxt_v9_json":
            return parse_json_grades(text)
        return parse_grades(text)

    def fetch_exams(
        self, term: dict[str, Any] | None = None
    ) -> list[dict[str, object]]:
        text = self._fetch("exams", "academic.exams", term)
        if self.kit == "jwglxt_v9_json":
            return parse_json_exams(text)
        return parse_exams(text)
