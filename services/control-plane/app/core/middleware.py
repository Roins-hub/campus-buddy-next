"""请求追踪与访问日志中间件（日志仅记录白名单字段，不记录请求体/响应体）。"""

from __future__ import annotations

import logging
import re
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import Response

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
            logger.exception(
                "request_failed method=%s path=%s trace_id=%s",
                request.method,
                request.url.path,
                trace_id,
            )
            raise
        duration_ms = int((time.perf_counter() - started) * 1000)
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
