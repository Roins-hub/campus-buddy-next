"""协议族 kit：正方教务 v9 只读解析（课表 / 成绩 / 考试）。

支持两个协议族 kit（见 ADR-0004 / ADR-0016）：
- jwglxt_v9：HTML 页面解析（data-* 属性 / 真实表头列映射 / 列序回退，字段映射由 fieldMap 声明）；
- jwglxt_v9_json：正方 v9 JSON 接口解析（优先 POST 表单 xnm/xqm，404/405 回退 GET；兼容 kbList/items 等列表字段）。

字段映射由 profile.systems.academic.fieldMap 声明（缺省键使用默认值），学期编码
profile.systems.academic.termEncoding 用于把学期 1/2/3 映射为学校系统的 xnm/xqm 参数。
解析失败必须抛 SCHEMA_CHANGED，不得返回空数组冒充成功。
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urlencode, urljoin
from zoneinfo import ZoneInfo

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

SCHEDULE_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "courseName": ("课程名称", "课程名", "课程", "科目", "教学班", "课程/环节"),
    "teacher": ("任课教师", "教师姓名", "教师", "老师", "主讲教师"),
    "weekday": ("上课星期", "星期几", "星期", "周几"),
    "periods": ("上课节次", "节次", "上课时间", "时间"),
    "weeks": ("上课周次", "起止周次", "起止周", "周次"),
    "location": ("上课地点", "上课教室", "地点", "教室", "场地"),
}
GRADE_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "name": ("课程名称", "课程名", "课程", "科目"),
    "credit": ("学分",),
    "score": ("总成绩", "最终成绩", "成绩", "成绩(分)"),
    "gradePoint": ("绩点", "平均绩点"),
    "nature": ("课程性质", "修读性质", "性质"),
}
EXAM_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "course": ("课程名称", "课程名", "课程", "科目"),
    "time": ("考试时间", "考试日期", "时间"),
    "location": ("考试地点", "考场", "地点", "教室"),
    "seat": ("座位号", "座位", "座号"),
}
DEFAULT_SCHEDULE_COLUMNS = {
    "courseName": 0,
    "teacher": 2,
    "weekday": 1,
    "periods": 3,
    "weeks": 4,
    "location": 5,
}
DEFAULT_GRADE_COLUMNS = {"name": 0, "credit": 1, "score": 2, "gradePoint": 3, "nature": 4}
DEFAULT_EXAM_COLUMNS = {"course": 0, "time": 1, "location": 2, "seat": 3}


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
            self._table = {
                "role": role,
                "id": values.get("id", ""),
                "rows": [],
            }
            self.tables.append(self._table)
        elif tag == "tr" and self._table is not None:
            data = {key[5:]: value for key, value in values.items() if key.startswith("data-")}
            self._row = {"attrs": data, "cells": [], "header": False}
            rows = self._table["rows"]
            assert isinstance(rows, list)
            rows.append(self._row)
        elif tag in {"td", "th"} and self._row is not None:
            self._cell = []
            if tag == "th":
                self._row["header"] = True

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


def _normalize_header(text: str) -> str:
    return re.sub(r"\s+", "", text).replace("：", "").replace(":", "").lower()


def _header_columns(
    table: dict[str, object],
    aliases: dict[str, tuple[str, ...]],
) -> tuple[dict[str, int], dict[str, object] | None]:
    """根据表头（th 行或首行别名匹配）计算逻辑字段 -> 列下标。"""
    rows = table["rows"]
    assert isinstance(rows, list)
    header_row: dict[str, object] | None = None
    for row in rows:
        if isinstance(row, dict) and row.get("header") and row.get("cells"):
            header_row = row
            break
    if header_row is None:
        cells = [
            row.get("cells")
            for row in rows
            if isinstance(row, dict) and isinstance(row.get("cells"), list) and row.get("cells")
        ]
        if cells:
            first_cells = cells[0]
            assert isinstance(first_cells, list)
            normalized = [_normalize_header(str(cell)) for cell in first_cells]
            hits = sum(
                1
                for names in aliases.values()
                if any(alias.lower() in cell for cell in normalized for alias in names)
            )
            if hits >= 2:
                header_row = next(
                    row
                    for row in rows
                    if isinstance(row, dict) and row.get("cells") is first_cells
                )
    if header_row is None:
        return {}, None
    cells = header_row["cells"]
    assert isinstance(cells, list)
    normalized_cells = [_normalize_header(str(cell)) for cell in cells]
    mapping: dict[str, int] = {}
    for key, names in aliases.items():
        best_index: int | None = None
        for alias in names:
            alias_norm = _normalize_header(alias)
            for index, cell in enumerate(normalized_cells):
                if index in mapping.values():
                    continue
                if cell == alias_norm or alias_norm in cell:
                    best_index = index
                    break
            if best_index is not None:
                break
        if best_index is not None:
            mapping[key] = best_index
    return mapping, header_row


def _find_table(html: str, role: str) -> dict[str, object] | None:
    tables = _parse_tables(html)
    for table in tables:
        if table["role"] == role:
            return table
    # 真实页面往往没有 data-role：按 id 关键字或表头别名识别
    role_lower = role.lower()
    id_hints = {
        "schedule": ("kb", "kcb", "schedule"),
        "grades": ("cj", "grade", "score"),
        "exams": ("ks", "exam"),
    }
    for table in tables:
        table_id = str(table.get("id") or "").lower()
        if any(hint in table_id for hint in id_hints.get(role_lower, (role_lower,))):
            return table
    aliases = {
        "schedule": SCHEDULE_HEADER_ALIASES,
        "grades": GRADE_HEADER_ALIASES,
        "exams": EXAM_HEADER_ALIASES,
    }.get(role_lower)
    if aliases is not None:
        for table in tables:
            columns, _ = _header_columns(table, aliases)
            if len(columns) >= 2:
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
    if 0 <= cell_index < len(cells):
        return str(cells[cell_index]).strip()
    return default


def _data_rows(
    table: dict[str, object], header_row: dict[str, object] | None = None
) -> list[dict[str, object]]:
    rows = table["rows"]
    assert isinstance(rows, list)
    result: list[dict[str, object]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        if row is header_row or row.get("header"):
            continue
        if row.get("attrs") or row.get("cells"):
            result.append(row)
    return result


def _resolved_field_map(field_map: dict[str, str] | None) -> dict[str, str]:
    return {**DEFAULT_FIELD_MAP, **(field_map or {})}


def parse_schedule(
    html: str, field_map: dict[str, str] | None = None
) -> list[dict[str, object]]:
    table = _find_table(html, "schedule")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "课表页面结构变化（未找到课表）")
    mapping = _resolved_field_map(field_map)
    aliases = {
        key: (*SCHEDULE_HEADER_ALIASES[key], mapping[key]) for key in DEFAULT_FIELD_MAP
    }
    columns, header_row = _header_columns(table, aliases)
    courses: list[dict[str, object]] = []
    for row in _data_rows(table, header_row):
        name = _value(
            row,
            (mapping["courseName"], "course"),
            columns.get("courseName", DEFAULT_SCHEDULE_COLUMNS["courseName"]),
        )
        if not name:
            continue
        try:
            weekday = int(
                _value(
                    row,
                    (mapping["weekday"], "weekday"),
                    columns.get("weekday", DEFAULT_SCHEDULE_COLUMNS["weekday"]),
                    "0",
                )
            )
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段解析失败") from exc
        if not 1 <= weekday <= 7:
            raise ConnectorError("SCHEMA_CHANGED", "课表星期字段超出范围")
        courses.append(
            {
                "name": name,
                "teacher": _value(
                    row,
                    (mapping["teacher"], "teacher"),
                    columns.get("teacher", DEFAULT_SCHEDULE_COLUMNS["teacher"]),
                ),
                "weekday": weekday,
                "periods": _value(
                    row,
                    (mapping["periods"], "periods"),
                    columns.get("periods", DEFAULT_SCHEDULE_COLUMNS["periods"]),
                ),
                "weeks": _value(
                    row,
                    (mapping["weeks"], "weeks"),
                    columns.get("weeks", DEFAULT_SCHEDULE_COLUMNS["weeks"]),
                ),
                "location": _value(
                    row,
                    (mapping["location"], "location"),
                    columns.get("location", DEFAULT_SCHEDULE_COLUMNS["location"]),
                ),
            }
        )
    return courses


def parse_grades(html: str) -> tuple[list[dict[str, object]], float | None]:
    table = _find_table(html, "grades")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "成绩页面结构变化（未找到成绩表）")
    columns, header_row = _header_columns(table, GRADE_HEADER_ALIASES)
    items: list[dict[str, object]] = []
    for row in _data_rows(table, header_row):
        name = _value(row, ("course",), columns.get("name", DEFAULT_GRADE_COLUMNS["name"]))
        if not name:
            continue
        try:
            credit = float(
                _value(
                    row,
                    ("credit",),
                    columns.get("credit", DEFAULT_GRADE_COLUMNS["credit"]),
                    "0",
                )
            )
            grade_point = float(
                _value(
                    row,
                    ("gradePoint",),
                    columns.get("gradePoint", DEFAULT_GRADE_COLUMNS["gradePoint"]),
                    "0",
                )
            )
        except ValueError as exc:
            raise ConnectorError("SCHEMA_CHANGED", "成绩表学分/绩点字段解析失败") from exc
        items.append(
            {
                "name": name,
                "credit": credit,
                "score": _value(
                    row, ("score",), columns.get("score", DEFAULT_GRADE_COLUMNS["score"])
                ),
                "gradePoint": grade_point,
                "nature": _value(
                    row, ("nature",), columns.get("nature", DEFAULT_GRADE_COLUMNS["nature"])
                ),
            }
        )
    return items, _weighted_gpa(items)


def parse_exams(html: str) -> list[dict[str, object]]:
    table = _find_table(html, "exams")
    if table is None:
        raise ConnectorError("SCHEMA_CHANGED", "考试页面结构变化（未找到考试表）")
    columns, header_row = _header_columns(table, EXAM_HEADER_ALIASES)
    exams: list[dict[str, object]] = []
    for row in _data_rows(table, header_row):
        course = _value(row, ("course",), columns.get("course", DEFAULT_EXAM_COLUMNS["course"]))
        if not course:
            continue
        exams.append(
            {
                "course": course,
                "time": _value(row, ("time",), columns.get("time", DEFAULT_EXAM_COLUMNS["time"])),
                "location": _value(
                    row, ("location",), columns.get("location", DEFAULT_EXAM_COLUMNS["location"])
                ),
                "seat": _value(row, ("seat",), columns.get("seat", DEFAULT_EXAM_COLUMNS["seat"])),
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


_TERM_NAME_RE = re.compile(
    r"(\d{4})\s*[-–—~至]\s*\d{4}\s*学年\s*第?\s*([一二三123]|短|小学期)\s*学期?"
)


def infer_term_from_name(name: str) -> dict[str, Any] | None:
    match = _TERM_NAME_RE.search(name)
    if not match:
        return None
    year = int(match.group(1))
    token = match.group(2)
    if token in {"一", "1"}:
        semester = 1
    elif token in {"二", "2"}:
        semester = 2
    else:
        semester = 3
    return {"year": year, "semester": semester}


class AcademicClient:
    def __init__(self, profile: SchoolProfile, http: HttpClient) -> None:
        self.profile = profile
        self.http = http
        self.kit = profile.adapter.kit
        self.field_map = dict(profile.systems.academic.field_map or {})
        self.term_encoding = dict(profile.systems.academic.term_encoding or {})

    def _term_params(self, term: dict[str, Any] | None) -> dict[str, str]:
        if not isinstance(term, dict):
            return {}
        params: dict[str, str] = {}
        year = term.get("year")
        semester = term.get("semester")
        if isinstance(year, int) and 2000 <= year <= 2100:
            params["xnm"] = str(year)
        if isinstance(semester, int) and semester in (1, 2, 3):
            code = str(self.term_encoding.get(str(semester), "")).strip()
            if code:
                params["xqm"] = code
        return params

    def _url(self, path_key: str, term: dict[str, Any] | None = None) -> str:
        paths = self.profile.systems.academic.paths
        path = getattr(paths, path_key)
        base = self.profile.systems.academic.base_url.rstrip("/") + "/"
        url = urljoin(base, str(path).lstrip("/"))
        params = self._term_params(term)
        if params:
            separator = "&" if "?" in url else "?"
            url = f"{url}{separator}{urlencode(params)}"
        return url

    def _infer_current_term(self) -> dict[str, Any] | None:
        try:
            today = datetime.now(ZoneInfo(self.profile.school.timezone)).date()
        except Exception:  # noqa: BLE001 - 时区非法时退回本地日期
            today = date.today()
        for item in self.profile.calendar.terms:
            if item.start_date <= today <= item.end_date:
                return infer_term_from_name(item.name)
        return None

    def _check_auth(self, response: Any) -> None:
        if response.status in {401, 403}:
            raise ConnectorError("AUTH_REQUIRED", "教务会话已失效，请重新绑定")
        if 'type="password"' in response.text or "/authserver" in response.url:
            raise ConnectorError("AUTH_REQUIRED", "尚未登录教务系统，请先调用 auth_bind")
        if response.status >= 400:
            raise ConnectorError("UPSTREAM_DOWN", "教务系统返回异常")

    def _fetch(
        self, path_key: str, capability: str, term: dict[str, Any] | None = None
    ) -> str:
        response = self.http.request(
            "GET", self._url(path_key, term), capability=capability
        )
        self._check_auth(response)
        return response.text

    def _fetch_json(
        self, path_key: str, capability: str, term: dict[str, Any] | None = None
    ) -> str:
        effective = term if self._term_params(term) else (term or self._infer_current_term())
        url = self._url(path_key, effective)
        params = self._term_params(effective)
        # 正方 v9 JSON 接口通常为 POST 表单（xnm/xqm）；部分部署/兼容接口走 GET（404/405 时回退）
        response = self.http.request(
            "POST", url, data=params or None, capability=capability
        )
        if response.status in {404, 405}:
            response = self.http.request("GET", url, capability=capability)
        self._check_auth(response)
        return response.text

    def fetch_schedule(
        self, term: dict[str, Any] | None = None
    ) -> list[dict[str, object]]:
        if self.kit == "jwglxt_v9_json":
            return parse_json_schedule(
                self._fetch_json("schedule", "academic.schedule", term), self.field_map
            )
        return parse_schedule(
            self._fetch("schedule", "academic.schedule", term), self.field_map
        )

    def fetch_grades(
        self, term: dict[str, Any] | None = None
    ) -> tuple[list[dict[str, object]], float | None]:
        if self.kit == "jwglxt_v9_json":
            return parse_json_grades(self._fetch_json("grades", "academic.grades", term))
        return parse_grades(self._fetch("grades", "academic.grades", term))

    def fetch_exams(
        self, term: dict[str, Any] | None = None
    ) -> list[dict[str, object]]:
        if self.kit == "jwglxt_v9_json":
            return parse_json_exams(self._fetch_json("exams", "academic.exams", term))
        return parse_exams(self._fetch("exams", "academic.exams", term))
