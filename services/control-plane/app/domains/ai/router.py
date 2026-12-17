"""AI 网关接口：模型列表与对话补全（SSE）。零留存：只记用量计量，不存正文。"""

from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import Iterator

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlmodel import Session

from app.api.v1.deps import AuthContext, get_auth_context
from app.core.config import settings
from app.core.db import engine, get_session
from app.core.errors import ProblemError
from app.domains.ai.models import AiUsage
from app.domains.ai.provider import ChatProvider, UsageTracker, get_provider
from app.domains.ai.ratelimit import limiter
from app.domains.ai.schemas import ChatRequest, ModelListResponse, ModelOut
from app.domains.school.models import School

logger = logging.getLogger("campus.ai")

router = APIRouter(prefix="/ai", tags=["AI"])


def _resolve_school_policy(
    session: Session, school_id: str | None
) -> tuple[bool, list[str], uuid.UUID | None]:
    if not school_id:
        return True, [], None
    try:
        school_uuid = uuid.UUID(school_id)
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", "schoolId 必须是有效的 UUID") from exc
    school = session.get(School, school_uuid)
    if school is None or school.status == "draft":
        raise ProblemError("BAD_REQUEST", "当前学校不可用")
    policy = school.policy or {}
    allowlist = [str(item) for item in (policy.get("modelAllowlist") or [])]
    allowed = bool(policy.get("allowCloudOrchestration", False))
    return allowed, allowlist, school_uuid


def _allowed_models(
    provider: ChatProvider, allowed_by_school: bool, allowlist: list[str]
) -> list[str]:
    if not provider.ready or not allowed_by_school:
        return []
    models = provider.models()
    if allowlist:
        models = [model for model in models if model in allowlist]
    return models


@router.get("/models", response_model=ModelListResponse)
def list_models(
    school_id: str | None = Query(default=None, alias="schoolId", max_length=64),
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> ModelListResponse:
    provider = get_provider()
    allowed_by_school, allowlist, _ = _resolve_school_policy(session, school_id)
    allowed_set = set(_allowed_models(provider, allowed_by_school, allowlist))
    return ModelListResponse(
        items=[
            ModelOut(
                id=model_id,
                provider=provider.name,
                context_window=provider.context_window,
                modalities=["text"],
                allowed=model_id in allowed_set,
            )
            for model_id in provider.models()
        ]
    )


@router.post("/chat")
def chat(
    payload: ChatRequest,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    provider = get_provider()
    allowed_by_school, allowlist, school_uuid = _resolve_school_policy(session, payload.school_id)
    allowed_models = _allowed_models(provider, allowed_by_school, allowlist)
    if payload.model not in allowed_models:
        raise ProblemError("BAD_REQUEST", "当前学校未开通该模型或模型不可用")

    user_id = ctx.user.id
    device_id = ctx.device.id
    allowed, retry_after = limiter.check(
        f"{user_id}:{device_id}", settings.ai_rate_limit_per_minute
    )
    if not allowed:
        raise ProblemError(
            "RATE_LIMITED_API",
            "对话请求过于频繁，请稍后再试",
            headers={"Retry-After": str(retry_after)},
        )

    tracker = UsageTracker()

    def event_stream() -> Iterator[str]:
        started = time.perf_counter()
        try:
            yield from provider.stream_chat(payload, tracker)
        except Exception:
            logger.warning("ai provider stream failed", exc_info=True)
            error_frame = {
                "error": {
                    "kind": "UPSTREAM_DOWN",
                    "message": "模型服务暂时不可用，请稍后重试",
                    "retryable": True,
                }
            }
            yield f"data: {json.dumps(error_frame, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"
        finally:
            latency_ms = int((time.perf_counter() - started) * 1000)
            try:
                with Session(engine) as usage_session:
                    usage_session.add(
                        AiUsage(
                            user_id=user_id,
                            device_id=device_id,
                            school_id=school_uuid,
                            model=payload.model,
                            tokens_in=tracker.tokens_in,
                            tokens_out=tracker.tokens_out,
                            purpose="chat",
                            latency_ms=latency_ms,
                        )
                    )
                    usage_session.commit()
            except Exception:
                logger.warning("failed to record ai usage", exc_info=True)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
