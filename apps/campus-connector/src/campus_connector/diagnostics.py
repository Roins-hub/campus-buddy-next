"""自助适配器只读连接诊断（P1-H，见 ADR-0015）。

不登录、不提交凭据、不返回页面原文；所有请求经既有 HttpClient（每跳 egress 白名单、
限速、超时、审计）。检查结果用 pass/warn/fail 与可读中文消息表达。
"""

from __future__ import annotations

from typing import Any

from .cas import inspect_login_page
from .errors import ConnectorError
from .http_client import HttpClient
from .profile import SchoolProfile

DIAGNOSTIC_CAPABILITY = "adapter.diagnose"
REQUIRED_FIELD_MAP = ("courseName", "teacher", "weekday", "periods", "weeks")
ACADEMIC_PATH_CHECKS = (
    ("academic_schedule", "课表页面", "schedule"),
    ("academic_grades", "成绩页面", "grades"),
    ("academic_exams", "考试页面", "exams"),
)


def _check(check_id: str, label: str, status: str, message: str) -> dict[str, str]:
    return {
        "id": check_id,
        "label": label,
        "status": status,
        "message": message[:300],
    }


def _check_profile(profile: SchoolProfile) -> dict[str, str]:
    if not profile.egress_allowlist:
        return _check("profile", "profile 配置", "fail", "egressAllowlist 为空，无法发起任何学校系统请求")
    return _check(
        "profile",
        "profile 配置",
        "pass",
        f"profile 已加载（kit={profile.adapter.kit}，出站白名单 {len(profile.egress_allowlist)} 个主机）",
    )


def _check_fields(profile: SchoolProfile) -> dict[str, str]:
    issues: list[str] = []
    warnings: list[str] = []
    if not profile.auth.entry_url.lower().startswith("https://"):
        warnings.append("认证入口不是 https 地址")
    if not profile.systems.academic.base_url.lower().startswith("https://"):
        warnings.append("教务系统根地址不是 https 地址")
    paths = profile.systems.academic.paths
    for label, value in (
        ("课表", paths.schedule),
        ("成绩", paths.grades),
        ("考试", paths.exams),
    ):
        if not value.strip():
            issues.append(f"{label}页面路径为空")
        elif not value.startswith("/"):
            issues.append(f"{label}页面路径必须以 / 开头")
    missing = [key for key in REQUIRED_FIELD_MAP if not profile.systems.academic.field_map.get(key)]
    if missing:
        issues.append(f"字段映射缺少 {', '.join(missing)}")
    missing_terms = [
        key
        for key in ("1", "2", "3")
        if not str(profile.systems.academic.term_encoding.get(key, "")).strip()
    ]
    if missing_terms:
        warnings.append(f"学期编码缺少 {', '.join(missing_terms)}，对应学期无法映射")
    if issues:
        return _check("profile_fields", "配置项完整性", "fail", "；".join(issues))
    if warnings:
        return _check("profile_fields", "配置项完整性", "warn", "；".join(warnings))
    return _check(
        "profile_fields",
        "配置项完整性",
        "pass",
        f"路径 3 项、字段映射 {len(profile.systems.academic.field_map)} 项与学期编码 "
        f"{len(profile.systems.academic.term_encoding)} 项均已配置（kit={profile.adapter.kit}）",
    )


def _check_auth_page(profile: SchoolProfile, http: HttpClient) -> dict[str, str]:
    try:
        response = http.request(
            "GET", profile.auth.entry_url, capability=DIAGNOSTIC_CAPABILITY
        )
    except ConnectorError as exc:
        return _check("auth_page", "认证入口页面", "fail", f"无法访问认证入口：{exc.message}")
    if response.status >= 400:
        return _check(
            "auth_page",
            "认证入口页面",
            "fail",
            f"认证入口返回 HTTP {response.status}，请检查认证入口地址是否正确",
        )
    info = inspect_login_page(response.text)
    if info["maintenance"]:
        return _check("auth_page", "认证入口页面", "fail", "认证系统维护中，请稍后重试")
    if not info["login_form"]:
        return _check(
            "auth_page",
            "认证入口页面",
            "warn",
            "未检测到账号密码登录表单（可能是前端渲染、统一认证跳转或页面结构变化），仍可尝试绑定",
        )
    message = "已检测到账号密码登录表单"
    if info["captcha"]:
        message += "（登录页包含验证码/滑块，需在本机绑定页完成）"
    if info["mfa"]:
        message += "；检测到二次验证标记，需在本机绑定页完成"
        return _check("auth_page", "认证入口页面", "warn", message)
    return _check("auth_page", "认证入口页面", "pass", message)


def _check_academic_path(
    profile: SchoolProfile,
    http: HttpClient,
    *,
    check_id: str,
    label: str,
    path: str,
) -> dict[str, str]:
    if not path.strip():
        return _check(check_id, label, "fail", "页面路径为空，请在高级配置中填写以 / 开头的路径")
    if not path.startswith("/"):
        return _check(check_id, label, "fail", "页面路径必须以 / 开头")
    url = profile.systems.academic.base_url.rstrip("/") + path
    try:
        response = http.request("GET", url, capability=DIAGNOSTIC_CAPABILITY)
    except ConnectorError as exc:
        return _check(check_id, label, "fail", f"无法访问{label}：{exc.message}")
    if 200 <= response.status < 300:
        return _check(
            check_id,
            label,
            "pass",
            f"页面可访问（HTTP {response.status}）；未登录仅检查页面可达，内容结构需绑定后验证",
        )
    if 300 <= response.status < 400:
        return _check(check_id, label, "warn", f"{label}返回重定向（HTTP {response.status}），请确认最终跳转地址")
    if 400 <= response.status < 500:
        return _check(
            check_id,
            label,
            "fail",
            f"{label}返回 HTTP {response.status}，请检查页面路径是否正确（留空可使用默认路径）",
        )
    return _check(check_id, label, "fail", f"{label}返回异常 HTTP {response.status}")


def _check_calendar(profile: SchoolProfile, calendar_data: dict[str, Any]) -> dict[str, str]:
    if not profile.calendar.terms:
        return _check(
            "calendar",
            "学期校历",
            "warn",
            "尚未配置学期校历：课表教学周按第 1 周起算，建议维护者在管理台维护本校校历",
        )
    term = str(calendar_data.get("term") or "")
    if not term:
        return _check(
            "calendar",
            "学期校历",
            "warn",
            "已配置学期校历，但当前日期不在任何学期内，请检查校历起止日期",
        )
    week = calendar_data.get("teachingWeek")
    return _check(
        "calendar",
        "学期校历",
        "pass",
        f"已配置校历，当前学期：{term}，第 {week} 教学周",
    )


def _check_security(profile: SchoolProfile) -> dict[str, str]:
    if not profile.legal.read_only:
        return _check("security", "只读与登录保护", "fail", "profile 未开启只读限制（legal.readOnly 必须为 true）")
    if profile.rate_limit.login_failure_limit != 1:
        return _check("security", "只读与登录保护", "fail", "登录失败保护未启用（loginFailureLimit 必须为 1）")
    return _check("security", "只读与登录保护", "pass", "只读查询与登录失败即停保护已开启")


def run_adapter_diagnostics(
    profile: SchoolProfile,
    http: HttpClient,
    calendar_data: dict[str, Any],
) -> dict[str, Any]:
    checks: list[dict[str, str]] = [
        _check_profile(profile),
        _check_fields(profile),
        _check_auth_page(profile, http),
    ]
    paths = profile.systems.academic.paths
    path_values = {
        "schedule": paths.schedule,
        "grades": paths.grades,
        "exams": paths.exams,
    }
    for check_id, label, key in ACADEMIC_PATH_CHECKS:
        checks.append(
            _check_academic_path(
                profile, http, check_id=check_id, label=label, path=path_values[key]
            )
        )
    checks.append(_check_calendar(profile, calendar_data))
    checks.append(_check_security(profile))
    statuses = {check["status"] for check in checks}
    if "fail" in statuses:
        overall = "fail"
    elif "warn" in statuses:
        overall = "warn"
    else:
        overall = "pass"
    return {"overall": overall, "checks": checks}
