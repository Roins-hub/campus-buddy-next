"""连接器运行时：持有当前学校 profile、内存会话与凭据存储，向 MCP 工具提供能力。"""

from __future__ import annotations

import json
import os
import re
import secrets
import sys
import threading
import time
from collections.abc import Callable
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .audit import AuditLog
from .binding import BindingSession
from .cas import CasClient
from .diagnostics import run_adapter_diagnostics
from .errors import ConnectorError, error_envelope
from .http_client import (
    FixtureTransport,
    HttpClient,
    LiveHttpTransport,
    Transport,
    load_fixture_routes,
)
from .jwglxt import AcademicClient
from .profile import ProfileError, SchoolProfile, load_profile
from .ratelimit import RateLimiter
from .vault import CookieJar, InMemorySecretStore, KeyringSecretStore, SecretStore

WEEKDAY_NAMES = {
    1: "周一",
    2: "周二",
    3: "周三",
    4: "周四",
    5: "周五",
    6: "周六",
    7: "周日",
}


def mask_account(account: str) -> str:
    text = account.strip()
    if len(text) >= 6:
        return f"{text[:2]}****{text[-2:]}"
    if len(text) >= 3:
        return f"{text[0]}***{text[-1]}"
    return "***"


def week_matches(weeks: str, week: int) -> bool:
    """解析周次表达式，如 `1-16`、`1-8,10-16`、`1-16单`、`2-16双`。"""
    cleaned = weeks.replace("（", "(").replace("）", ")").replace(" ", "")
    for part in re.split(r"[,，;；]+", cleaned):
        if not part:
            continue
        part = part.replace("(", "").replace(")", "")
        parity: str | None = None
        if part.endswith(("单", "单周")):
            parity = "odd"
            part = part.rstrip("单周")
        elif part.endswith(("双", "双周")):
            parity = "even"
            part = part.rstrip("双周")
        match = re.fullmatch(r"(\d+)(?:-(\d+))?", part)
        if not match:
            continue
        start = int(match.group(1))
        end = int(match.group(2) or start)
        if not start <= week <= end:
            continue
        if parity == "odd" and week % 2 == 0:
            continue
        if parity == "even" and week % 2 == 1:
            continue
        return True
    return False


class ConnectorRuntime:
    def __init__(
        self,
        *,
        profile: SchoolProfile | None = None,
        transport: Transport | None = None,
        secret_store: SecretStore | None = None,
        audit: AuditLog | None = None,
        rate_limiter: RateLimiter | None = None,
        http_timeout: float = 10.0,
        today_provider: Callable[[], date] | None = None,
    ) -> None:
        self.profile = profile
        self.audit = audit or AuditLog()
        self.cookie_jar = CookieJar()
        self.bound = False
        self.masked_account: str | None = None
        self.subject_ref: str | None = None
        self.active_binding: BindingSession | None = None
        self._http: HttpClient | None = None
        self._cas: CasClient | None = None
        self._academic: AcademicClient | None = None

        if profile is None:
            self.secret_store: SecretStore = secret_store or InMemorySecretStore()
            self._today = today_provider or date.today
            return

        self.secret_store = secret_store or KeyringSecretStore()
        self._transport = transport or LiveHttpTransport()
        self._rate_limiter = rate_limiter or RateLimiter(profile.rate_limit.rps)
        self._http = HttpClient(
            self._transport,
            list(profile.egress_allowlist),
            self.cookie_jar,
            self._rate_limiter,
            self.audit,
            timeout=http_timeout,
        )
        self._cas = CasClient(profile, self._http)
        self._academic = AcademicClient(profile, self._http)
        self._today = today_provider or self._default_today(profile)

    @staticmethod
    def _default_today(profile: SchoolProfile) -> Callable[[], date]:
        try:
            zone = ZoneInfo(profile.school.timezone)

            def _today() -> date:
                return datetime.now(zone).date()

        except Exception:  # noqa: BLE001 - 时区非法时退回本地日期
            return date.today
        return _today

    # ---- 内部工具 ----

    @property
    def adapter_id(self) -> str:
        return self.profile.adapter_id if self.profile is not None else ""

    def capabilities(self) -> list[str]:
        return list(self.profile.adapter.capabilities) if self.profile is not None else []

    def _secret_key(self) -> str:
        return f"{self.profile.school.id}:{self.adapter_id}:credentials" if self.profile else ""

    def _run(self, action: str, capability: str, fn: Callable[[], dict[str, Any]]) -> dict[str, Any]:
        started = time.perf_counter()
        try:
            data = fn()
        except ConnectorError as exc:
            self.audit.record(
                action,
                capability=capability,
                ok=False,
                error_kind=exc.kind,
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            return error_envelope(exc.kind, exc.message, retryable=exc.retryable)
        except Exception:  # noqa: BLE001 - 兜底不泄露内部细节
            self.audit.record(
                action,
                capability=capability,
                ok=False,
                error_kind="INTERNAL",
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            return error_envelope("INTERNAL", "连接器内部错误", retryable=True)
        self.audit.record(
            action,
            capability=capability,
            ok=True,
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
        return {"ok": True, "data": data}

    def _require_profile(self) -> SchoolProfile:
        if self.profile is None or self._cas is None or self._academic is None:
            raise ConnectorError("NOT_CONFIGURED", "尚未配置学校 profile")
        return self.profile

    def _require_session(self) -> None:
        self._require_profile()
        if self.bound and len(self.cookie_jar) > 0:
            return
        if self._silent_relogin():
            return
        last_error = getattr(self, "_last_relogin_error", None)
        if last_error is not None and last_error.kind in {"CAPTCHA_REQUIRED", "MFA_REQUIRED"}:
            raise ConnectorError(
                "AUTH_REQUIRED", "登录会话已过期，且登录需要验证码/二次验证，请重新绑定校园账号"
            )
        raise ConnectorError("AUTH_REQUIRED", "尚未绑定校园账号或会话已过期，请先调用 auth_bind")

    def _silent_relogin(self) -> bool:
        """会话失效时从本机凭据库读取账号密码自动重登一次（不绕过验证码/MFA，错误密码即停）。"""
        if self.profile is None or self._cas is None:
            return False
        if getattr(self, "_relogin_running", False):
            return False
        self._last_relogin_error = None
        try:
            stored = self.secret_store.get_secret(self._secret_key())
        except ConnectorError:
            stored = None
        if not stored:
            return False
        try:
            payload = json.loads(stored)
        except (json.JSONDecodeError, TypeError):
            return False
        if not isinstance(payload, dict):
            return False
        username = str(payload.get("username") or "").strip()
        password = str(payload.get("password") or "")
        if not username or not password:
            return False
        self._relogin_running = True
        started = time.perf_counter()
        try:
            self.cookie_jar.clear()
            self._cas.login(username, password)
            self.bound = True
            if not self.masked_account:
                self.masked_account = mask_account(username)
            self.audit.record(
                "auth.relogin",
                capability="auth.bind",
                ok=True,
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            return True
        except ConnectorError as exc:
            self.cookie_jar.clear()
            self.bound = False
            self._last_relogin_error = exc
            self.audit.record(
                "auth.relogin",
                capability="auth.bind",
                ok=False,
                error_kind=exc.kind,
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            if exc.kind == "AUTH_FAILED":
                # 密码已变更/失效：清除本机凭据，避免后续调用重复尝试导致锁号
                try:
                    self.secret_store.delete_secret(self._secret_key())
                except ConnectorError:
                    pass
            return False
        except Exception:  # noqa: BLE001 - 自动重登失败不泄露内部细节
            self.cookie_jar.clear()
            self.bound = False
            self.audit.record(
                "auth.relogin",
                capability="auth.bind",
                ok=False,
                error_kind="INTERNAL",
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            return False
        finally:
            self._relogin_running = False

    def _with_session(self, operation: Callable[[], Any]) -> Any:
        """执行教务只读操作；遇到 AUTH_REQUIRED（会话过期/401/403）时自动重登一次并重试一次。"""
        self._require_session()
        try:
            return operation()
        except ConnectorError as exc:
            if exc.kind != "AUTH_REQUIRED":
                raise
            self.bound = False
            if not self._silent_relogin():
                last_error = getattr(self, "_last_relogin_error", None)
                if last_error is not None and last_error.kind in {"CAPTCHA_REQUIRED", "MFA_REQUIRED"}:
                    message = "登录会话已失效，且自动重登需要验证码/二次验证，请重新绑定校园账号"
                else:
                    message = "登录会话已失效，自动重新登录失败，请重新绑定校园账号"
                raise ConnectorError("AUTH_REQUIRED", message) from exc
            return operation()

    # ---- 自助适配器只读诊断（P1-H，见 ADR-0015） ----

    def adapter_diagnose(self) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            profile = self._require_profile()
            if self._http is None:
                raise ConnectorError("NOT_CONFIGURED", "尚未配置学校 profile")
            return run_adapter_diagnostics(profile, self._http, self._calendar_data(self._today()))

        return self._run("adapter.diagnose", "adapter.diagnose", run)

    # ---- 日历/课表计算 ----

    def _calendar_data(self, target: date) -> dict[str, Any]:
        profile = self._require_profile()
        anchor = profile.calendar.teaching_week_anchor
        term = next(
            (item for item in profile.calendar.terms if item.start_date <= target <= item.end_date),
            None,
        )
        week = anchor.week + (target - anchor.date).days // 7
        week = max(1, min(30, week))
        holiday = target.isoformat() in profile.calendar.holidays
        note = profile.calendar.notes
        if term is None:
            upcoming = sorted(
                (item for item in profile.calendar.terms if item.start_date > target),
                key=lambda item: item.start_date,
            )
            if holiday:
                note = "假期中"
            elif upcoming:
                note = f"学期未开始，{upcoming[0].start_date.isoformat()} 开学"
            else:
                note = "学期已结束"
        elif holiday:
            note = "假期中"
        weekday = target.isoweekday()
        return {
            "date": target.isoformat(),
            "weekday": weekday,
            "weekdayName": WEEKDAY_NAMES[weekday],
            "term": term.name if term is not None else "",
            "teachingWeek": week,
            "calendarNote": note,
        }

    def _term_label(self, term: dict[str, Any] | None) -> str:
        if isinstance(term, dict) and (term.get("year") or term.get("semester")):
            return f"{term.get('year', '')}-{term.get('semester', '')}".strip("-")
        return str(self._calendar_data(self._today()).get("term", ""))

    # ---- MCP 工具实现（返回统一信封） ----

    def auth_get_status(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "bound": self.bound,
            "capabilities": self.capabilities(),
            "loginPending": self.active_binding is not None and not self.active_binding.used,
        }
        if self.bound and self.masked_account:
            data["maskedAccount"] = self.masked_account
        return {"ok": True, "data": data}

    def auth_bind(self, *, method: str | None = None, switchAccount: bool = False) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            self._require_profile()
            if self.bound and not switchAccount and self.masked_account:
                data: dict[str, Any] = {
                    "maskedAccount": self.masked_account,
                    "capabilities": self.capabilities(),
                }
                if self.subject_ref:
                    data["subjectRef"] = self.subject_ref
                return data
            session = self.begin_binding(method=method, switch_account=switchAccount)
            wait_seconds = float(os.environ.get("CAMPUS_CONNECTOR_BIND_WAIT_SECONDS", "85"))
            outcome = session.wait(wait_seconds)
            session.stop()
            if self.active_binding is session:
                self.active_binding = None
            if outcome is None:
                session.invalidate()
                raise ConnectorError("AUTH_REQUIRED", "等待用户在本机绑定页完成认证超时，请重新发起绑定")
            return dict(outcome["data"])  # type: ignore[arg-type]

        return self._run("auth.bind", "auth.bind", run)

    def begin_binding(
        self, *, method: str | None = None, switch_account: bool = False
    ) -> BindingSession:
        self._require_profile()
        if (
            self.active_binding is not None
            and self.active_binding.token_valid()
            and self.active_binding._server is not None
        ):
            return self.active_binding
        session = BindingSession(self, method=method, switch_account=switch_account)
        session.start()
        # 桌面端通过 stderr 的事件行拿到本机绑定页地址并打开模态窗口（stdout 专用于 MCP JSON-RPC）
        print(f"BIND_URL={session.url}", file=sys.stderr, flush=True)
        self.active_binding = session
        return session

    def complete_binding(
        self,
        session: BindingSession,
        *,
        username: str,
        password: str,
        captcha: str | None = None,
    ) -> dict[str, Any]:
        self._require_profile()
        if self._cas is None:
            raise ConnectorError("NOT_CONFIGURED", "尚未配置学校 profile")
        if not session.token_valid():
            raise ConnectorError("AUTH_REQUIRED", "绑定链接已失效，请回到应用重新发起")
        started = time.perf_counter()
        try:
            self._cas.login(username, password, captcha=captcha)
        except ConnectorError as exc:
            self.cookie_jar.clear()
            self.audit.record(
                "auth.bind",
                capability="auth.bind",
                ok=False,
                error_kind=exc.kind,
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            raise
        secret_key = self._secret_key()
        try:
            self.secret_store.set_secret(
                secret_key,
                json.dumps({"username": username, "password": password}, ensure_ascii=False),
            )
        except ConnectorError as exc:
            self.cookie_jar.clear()
            self.audit.record(
                "auth.bind",
                capability="auth.bind",
                ok=False,
                error_kind=exc.kind,
                duration_ms=int((time.perf_counter() - started) * 1000),
            )
            raise
        self.masked_account = mask_account(username)
        self.subject_ref = f"subj_{secrets.token_urlsafe(18)}"
        self.bound = True
        session.used = True
        self.audit.record(
            "auth.bind",
            capability="auth.bind",
            ok=True,
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
        return {
            "maskedAccount": self.masked_account,
            "capabilities": self.capabilities(),
            "subjectRef": self.subject_ref,
        }

    def auth_logout(self) -> dict[str, Any]:
        started = time.perf_counter()
        session = self.active_binding
        self.active_binding = None
        if session is not None:
            session.invalidate()
            session.stop()
        if self.profile is not None:
            try:
                self.secret_store.delete_secret(self._secret_key())
            except ConnectorError:
                pass
        self.cookie_jar.clear()
        self.bound = False
        self.masked_account = None
        self.subject_ref = None
        self.audit.record(
            "auth.logout",
            capability="auth.logout",
            ok=True,
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
        return {"ok": True}

    def academic_get_calendar(self, date: str | None = None) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            self._require_profile()
            if date:
                try:
                    target = date_cls.fromisoformat(date)
                except ValueError as exc:
                    raise ConnectorError("SCHEMA_CHANGED", "date 参数格式应为 YYYY-MM-DD") from exc
            else:
                target = self._today()
            return self._calendar_data(target)

        return self._run("academic.calendar", "academic.calendar", run)

    def academic_get_schedule(
        self,
        term: dict[str, Any] | None = None,
        day: str | None = None,
        weekday: int | None = None,
        week: int | None = None,
    ) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            academic = self._academic
            if academic is None:
                raise ConnectorError("NOT_CONFIGURED", "尚未配置学校 profile")
            courses = self._with_session(lambda: academic.fetch_schedule(term))
            today = self._today()
            today_calendar = self._calendar_data(today)
            target_week = week or int(today_calendar["teachingWeek"])
            target_weekday = weekday
            if day == "today":
                if weekday is None:
                    target_weekday = int(today_calendar["weekday"])
            elif day == "tomorrow":
                tomorrow = today + timedelta(days=1)
                tomorrow_calendar = self._calendar_data(tomorrow)
                target_week = week or int(tomorrow_calendar["teachingWeek"])
                if weekday is None:
                    target_weekday = int(tomorrow_calendar["weekday"])
            elif day == "this_week":
                pass
            elif day == "next_week":
                target_week = week or int(today_calendar["teachingWeek"]) + 1
            filtered: list[dict[str, Any]] = []
            for course in courses:
                if target_weekday is not None and int(course["weekday"]) != target_weekday:
                    continue
                if not week_matches(str(course["weeks"]), int(target_week)):
                    continue
                filtered.append(course)
            filtered.sort(key=lambda item: (int(item["weekday"]), str(item["periods"])))
            return {
                "term": self._term_label(term),
                "teachingWeek": int(target_week),
                "courses": filtered,
                "others": [],
            }

        return self._run("academic.schedule", "academic.schedule", run)

    def academic_get_grades(self, term: dict[str, Any] | None = None) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            academic = self._academic
            if academic is None:
                raise ConnectorError("NOT_CONFIGURED", "尚未配置学校 profile")
            items, weighted = self._with_session(lambda: academic.fetch_grades(term))
            data: dict[str, Any] = {"term": self._term_label(term), "items": items}
            if weighted is not None:
                data["weightedGpa"] = weighted
            return data

        return self._run("academic.grades", "academic.grades", run)

    def academic_get_exams(self, term: dict[str, Any] | None = None) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            academic = self._academic
            if academic is None:
                raise ConnectorError("NOT_CONFIGURED", "尚未配置学校 profile")
            items = self._with_session(lambda: academic.fetch_exams(term))
            return {"term": self._term_label(term), "items": items}

        return self._run("academic.exams", "academic.exams", run)


date_cls = date

_runtime: ConnectorRuntime | None = None
_runtime_lock = threading.Lock()


def runtime_from_env() -> ConnectorRuntime:
    profile_path = os.environ.get("CAMPUS_CONNECTOR_PROFILE")
    fixture_dir = os.environ.get("CAMPUS_CONNECTOR_FIXTURE_DIR")
    profile: SchoolProfile | None = None
    if profile_path:
        try:
            profile = load_profile(profile_path)
        except ProfileError as exc:
            raise ConnectorError("NOT_CONFIGURED", f"学校 profile 加载失败: {exc}") from exc
    transport: Transport | None = None
    if fixture_dir:
        transport = FixtureTransport(load_fixture_routes(Path(fixture_dir)))
    backend = os.environ.get(
        "CAMPUS_CONNECTOR_SECRET_BACKEND", "keyring" if profile is not None else "memory"
    )
    if profile is None or backend == "memory":
        secret_store: SecretStore = InMemorySecretStore()
    else:
        secret_store = KeyringSecretStore()
    return ConnectorRuntime(
        profile=profile,
        transport=transport,
        secret_store=secret_store,
    )


def get_runtime() -> ConnectorRuntime:
    global _runtime
    with _runtime_lock:
        if _runtime is None:
            _runtime = runtime_from_env()
        return _runtime


def reset_runtime() -> None:
    global _runtime
    with _runtime_lock:
        _runtime = None
