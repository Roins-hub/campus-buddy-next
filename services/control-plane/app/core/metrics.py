"""进程内 Prometheus 文本指标（零依赖，见 ADR-0012）。

仅记录路由模板、方法、状态码与耗时聚合，不记录请求体/响应体/查询参数，避免泄露 L2/L3 数据。
"""

from __future__ import annotations

import threading
from collections import defaultdict

from app import __version__
from app.core.config import settings

_lock = threading.Lock()
_http_requests: dict[tuple[str, str, str], int] = defaultdict(int)
_http_duration_sum: dict[tuple[str, str], float] = defaultdict(float)
_http_duration_count: dict[tuple[str, str], int] = defaultdict(int)
_update_checks: dict[str, int] = defaultdict(int)


def record_request(method: str, route: str, status: int, duration_seconds: float) -> None:
    with _lock:
        _http_requests[(method, route, str(status))] += 1
        _http_duration_sum[(method, route)] += duration_seconds
        _http_duration_count[(method, route)] += 1


def record_update_check(result: str) -> None:
    with _lock:
        _update_checks[result] += 1


def reset_metrics() -> None:
    with _lock:
        _http_requests.clear()
        _http_duration_sum.clear()
        _http_duration_count.clear()
        _update_checks.clear()


def _escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def render_prometheus() -> str:
    lines: list[str] = []
    lines.append("# HELP campus_cp_build_info Control plane build information")
    lines.append("# TYPE campus_cp_build_info gauge")
    lines.append(
        "campus_cp_build_info{"
        f'version="{_escape(__version__)}",'
        f'environment="{_escape(settings.environment)}"'
        "} 1"
    )
    with _lock:
        requests = dict(_http_requests)
        duration_sums = dict(_http_duration_sum)
        duration_counts = dict(_http_duration_count)
        update_checks = dict(_update_checks)

    lines.append("# HELP campus_cp_http_requests_total Total HTTP requests by method, route and status")
    lines.append("# TYPE campus_cp_http_requests_total counter")
    for (method, route, status), count in sorted(requests.items()):
        lines.append(
            "campus_cp_http_requests_total{"
            f'method="{_escape(method)}",route="{_escape(route)}",status="{_escape(status)}"'
            f"}} {count}"
        )
    lines.append(
        "# HELP campus_cp_http_request_duration_seconds HTTP request duration in seconds (summary)"
    )
    lines.append("# TYPE campus_cp_http_request_duration_seconds summary")
    for (method, route), total in sorted(duration_sums.items()):
        labels = f'method="{_escape(method)}",route="{_escape(route)}"'
        lines.append(f"campus_cp_http_request_duration_seconds_sum{{{labels}}} {total:.6f}")
        lines.append(
            "campus_cp_http_request_duration_seconds_count{"
            f"{labels}}} {duration_counts[(method, route)]}"
        )
    lines.append("# HELP campus_cp_update_checks_total Desktop update checks by result")
    lines.append("# TYPE campus_cp_update_checks_total counter")
    for result, count in sorted(update_checks.items()):
        lines.append(
            f'campus_cp_update_checks_total{{result="{_escape(result)}"}} {count}'
        )
    lines.append("")
    return "\n".join(lines)
