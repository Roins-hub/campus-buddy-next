"""本地智能体运行时 HTTP 入口（仅监听 127.0.0.1）。

接口对齐 packages/contracts/openapi/agent-runtime.v1.yaml：
- POST /v1/runs 创建运行并立即返回 202 runId
- GET  /v1/runs/{run_id}/events SSE 事件流（支持 Last-Event-ID）
- POST /v1/runs/{run_id}/cancel 取消运行

access token 只用于本次运行请求控制面，不落盘、不写入日志。
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Iterator
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .errors import AgentError
from .runtime import AgentRuntime, RunEvent, RunState, get_runtime, token_digest
from .schemas import RunAccepted, RunCancelResponse, RunCreateRequest, RuntimeInfo

logger = logging.getLogger("campus.agent.api")

RuntimeDep = Annotated[AgentRuntime, Depends(get_runtime)]
AuthorizationHeader = Annotated[str | None, Header()]
LastEventIdHeader = Annotated[str | None, Header(alias="Last-Event-ID")]

_RETRYABLE_KINDS = {"UPSTREAM_DOWN", "RATE_LIMITED", "RATE_LIMITED_API", "INTERNAL"}
_STATUS_TO_KIND: dict[int, str] = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "BAD_REQUEST",
    409: "CONFLICT",
    422: "VALIDATION_FAILED",
    429: "RATE_LIMITED",
    500: "INTERNAL",
}


def _trace_id(request: Request) -> str:
    return getattr(request.state, "trace_id", "unknown")


def _problem_response(
    *,
    status_code: int,
    kind: str,
    message: str,
    trace_id: str,
    retryable: bool | None = None,
    details: dict[str, Any] | None = None,
) -> JSONResponse:
    body: dict[str, Any] = {
        "code": kind,
        "kind": kind,
        "message": message,
        "retryable": kind in _RETRYABLE_KINDS if retryable is None else retryable,
        "traceId": trace_id,
    }
    if details:
        body["details"] = details
    return JSONResponse(
        status_code=status_code,
        content=body,
        media_type="application/problem+json",
    )


def create_app() -> FastAPI:
    application = FastAPI(
        title="Campus Buddy Agent Runtime",
        version=__version__,
        description="校园搭子本地智能体运行时（单 Agent 工具循环 + 流式事件）",
    )

    @application.middleware("http")
    async def attach_trace_id(request: Request, call_next):
        request.state.trace_id = uuid.uuid4().hex[:16]
        return await call_next(request)

    @application.exception_handler(AgentError)
    async def handle_agent_error(request: Request, exc: AgentError) -> JSONResponse:
        return _problem_response(
            status_code=exc.status_code,
            kind=exc.kind,
            message=exc.message,
            trace_id=_trace_id(request),
            retryable=exc.retryable,
        )

    @application.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = [
            {
                "loc": [str(part) for part in item.get("loc", [])],
                "type": str(item.get("type", "value_error")),
                "msg": str(item.get("msg", "invalid value")),
            }
            for item in exc.errors()
        ]
        return _problem_response(
            status_code=422,
            kind="VALIDATION_FAILED",
            message="请求参数校验失败",
            trace_id=_trace_id(request),
            details={"errors": errors},
        )

    @application.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        kind = _STATUS_TO_KIND.get(exc.status_code, "INTERNAL")
        default_messages = {"Not Found": "接口不存在", "Method Not Allowed": "请求方法不允许"}
        raw_message = exc.detail if isinstance(exc.detail, str) and exc.detail else "请求失败"
        message = default_messages.get(raw_message, raw_message)
        return _problem_response(
            status_code=exc.status_code,
            kind=kind,
            message=message,
            trace_id=_trace_id(request),
        )

    @application.exception_handler(Exception)
    async def handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled error trace_id=%s", _trace_id(request))
        return _problem_response(
            status_code=500,
            kind="INTERNAL",
            message="服务内部错误，请稍后重试",
            trace_id=_trace_id(request),
        )

    @application.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok", "service": "agent-runtime", "version": __version__}

    @application.get("/v1/runtime", response_model=RuntimeInfo)
    def runtime_info() -> RuntimeInfo:
        return RuntimeInfo(
            name="campus-buddy-agent-runtime",
            version=__version__,
            engine="single-agent",
            agents=["campus-assistant"],
        )

    @application.post("/v1/runs", status_code=202, response_model=RunAccepted)
    def create_run(
        payload: RunCreateRequest,
        runtime: RuntimeDep,
        authorization: AuthorizationHeader = None,
    ) -> RunAccepted:
        token = _require_token(authorization)
        runtime.create_run(payload, token)
        return RunAccepted(
            run_id=payload.run_id,
            conversation_id=payload.conversation_id,
            status="running",
        )

    @application.get("/v1/runs/{run_id}/events")
    def stream_run_events(
        run_id: str,
        runtime: RuntimeDep,
        authorization: AuthorizationHeader = None,
        last_event_id: LastEventIdHeader = None,
    ) -> StreamingResponse:
        token = _require_token(authorization)
        state = _authorized_run(runtime, run_id, token)
        cursor = _parse_last_event_id(last_event_id)
        return StreamingResponse(
            _stream_events(state, cursor),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-store",
                "X-Accel-Buffering": "no",
            },
        )

    @application.post("/v1/runs/{run_id}/cancel", response_model=RunCancelResponse)
    def cancel_run(
        run_id: str,
        runtime: RuntimeDep,
        authorization: AuthorizationHeader = None,
    ) -> RunCancelResponse:
        token = _require_token(authorization)
        _authorized_run(runtime, run_id, token)
        runtime.cancel(run_id)
        return RunCancelResponse(ok=True)

    return application


def _require_token(authorization: str | None) -> str:
    if not authorization:
        raise AgentError("UNAUTHORIZED", "缺少访问令牌，请先登录")
    scheme, _, token = authorization.partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        raise AgentError("UNAUTHORIZED", "访问令牌格式不正确")
    return token


def _authorized_run(runtime: AgentRuntime, run_id: str, token: str) -> RunState:
    state = runtime.get_run(run_id)
    if state is None:
        raise AgentError("NOT_FOUND", "运行不存在或已过期")
    if state.auth_digest != token_digest(token):
        raise AgentError("UNAUTHORIZED", "无权访问该运行")
    return state


def _parse_last_event_id(raw: str | None) -> int:
    if raw is None or not raw.strip():
        return 0
    try:
        value = int(raw.strip())
    except ValueError as exc:
        raise AgentError("BAD_REQUEST", "Last-Event-ID 必须是正整数") from exc
    if value < 0:
        raise AgentError("BAD_REQUEST", "Last-Event-ID 必须是正整数")
    return value


def _sse_frame(run_id: str, item: RunEvent) -> str:
    payload = {"runId": run_id, "seq": item.seq, "event": item.event, "data": item.data}
    data = json.dumps(payload, ensure_ascii=False)
    return f"id: {item.seq}\nevent: {item.event}\ndata: {data}\n\n"


def _stream_events(state: RunState, cursor: int) -> Iterator[str]:
    while True:
        with state.condition:
            pending = [item for item in state.events if item.seq > cursor]
            status = state.status
        if pending:
            for item in pending:
                cursor = item.seq
                yield _sse_frame(state.run_id, item)
            continue
        if status != "running":
            return
        with state.condition:
            state.condition.wait(timeout=0.2)


app = create_app()
