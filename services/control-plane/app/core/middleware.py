"""请求追踪与访问日志中间件（日志仅记录白名单字段，不记录请求体/响应体）。"""

from __future__ import annotations

import logging
import re
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import Response

from app.core import metrics

logger = logging.getLogger("campus.access")

_TRACE_ID_RE = re.compile(r"^[A-Za-z0-9._-]{8,64}$")


def register_middleware(app: FastAPI) -> None:
    @app.middleware("http")
    async def trace_and_log(request: Request, call_next) -> Response:
        incoming = request.headers.get("X-Trace-Id", "")
        trace_id = incoming if _TRACE_ID_RE.match(incoming) else uuid.uuid4().hex
        request.state.trace_id = trace_id
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            duration = time.perf_counter() - started
            metrics.record_request(request.method, "unhandled", 500, duration)
            logger.exception(
                "request_failed method=%s path=%s trace_id=%s",
                request.method,
                request.url.path,
                trace_id,
            )
            raise
        duration = time.perf_counter() - started
        route = getattr(request.scope.get("route"), "path", None) or "unmatched"
        # 指标只记录路由模板（不含查询串/路径参数），并跳过 /metrics 自身避免自噪声
        if route != "/metrics":
            metrics.record_request(request.method, route, response.status_code, duration)
        duration_ms = int(duration * 1000)
        response.headers["X-Trace-Id"] = trace_id
        logger.info(
            "request method=%s path=%s status=%s duration_ms=%s trace_id=%s",
            request.method,
            request.url.path,
            response.status_code,
            duration_ms,
            trace_id,
        )
        return response
