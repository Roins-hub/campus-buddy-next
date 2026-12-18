"""统一错误信封（application/problem+json）与异常处理。

错误 kind 与 HTTP 状态对齐 packages/contracts/errors/error-codes.yaml。
响应绝不包含堆栈、SQL、学号、密码、Cookie 或成绩正文。
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("campus.errors")

_STATUS_TO_KIND: dict[int, str] = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    410: "GONE",
    422: "VALIDATION_FAILED",
    429: "RATE_LIMITED_API",
    503: "UPSTREAM_DOWN",
    500: "INTERNAL",
}

_RETRYABLE = {"RATE_LIMITED_API", "UPSTREAM_DOWN", "INTERNAL"}


class ProblemError(Exception):
    def __init__(
        self,
        kind: str,
        message: str,
        *,
        status_code: int | None = None,
        retryable: bool | None = None,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.status_code = status_code or _status_for_kind(kind)
        self.retryable = kind in _RETRYABLE if retryable is None else retryable
        self.details = details
        self.headers = headers


_KIND_TO_STATUS: dict[str, int] = {"APPROVAL_REQUIRED": 409}


def _status_for_kind(kind: str) -> int:
    if kind in _KIND_TO_STATUS:
        return _KIND_TO_STATUS[kind]
    for status, mapped in _STATUS_TO_KIND.items():
        if mapped == kind:
            return status
    return 500


def _trace_id(request: Request) -> str:
    return getattr(request.state, "trace_id", "unknown")


def problem_response(
    *,
    status_code: int,
    kind: str,
    message: str,
    trace_id: str,
    retryable: bool | None = None,
    details: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    body: dict[str, Any] = {
        "code": kind,
        "kind": kind,
        "message": message,
        "retryable": kind in _RETRYABLE if retryable is None else retryable,
        "traceId": trace_id,
    }
    if details:
        body["details"] = details
    return JSONResponse(
        status_code=status_code,
        content=body,
        media_type="application/problem+json",
        headers=headers,
    )


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ProblemError)
    async def handle_problem_error(request: Request, exc: ProblemError) -> JSONResponse:
        return problem_response(
            status_code=exc.status_code,
            kind=exc.kind,
            message=exc.message,
            trace_id=_trace_id(request),
            retryable=exc.retryable,
            details=exc.details,
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = []
        for item in exc.errors():
            errors.append(
                {
                    "loc": [str(part) for part in item.get("loc", [])],
                    "type": str(item.get("type", "value_error")),
                    "msg": str(item.get("msg", "invalid value")),
                }
            )
        return problem_response(
            status_code=422,
            kind="VALIDATION_FAILED",
            message="请求参数校验失败",
            trace_id=_trace_id(request),
            details={"errors": errors},
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        kind = _STATUS_TO_KIND.get(exc.status_code, "INTERNAL")
        default_messages = {"Not Found": "接口不存在", "Method Not Allowed": "请求方法不允许"}
        raw_message = exc.detail if isinstance(exc.detail, str) and exc.detail else "请求失败"
        message = default_messages.get(raw_message, raw_message)
        return problem_response(
            status_code=exc.status_code,
            kind=kind,
            message=message,
            trace_id=_trace_id(request),
            headers=dict(exc.headers or {}),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled error trace_id=%s", _trace_id(request))
        return problem_response(
            status_code=500,
            kind="INTERNAL",
            message="服务内部错误，请稍后重试",
            trace_id=_trace_id(request),
        )
