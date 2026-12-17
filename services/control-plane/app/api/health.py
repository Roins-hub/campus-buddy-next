import hmac

from fastapi import APIRouter, Header, Response
from pydantic import BaseModel
from sqlalchemy import text

from app import __version__
from app.core import metrics
from app.core.config import settings
from app.core.db import engine
from app.core.errors import ProblemError

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str


class ReadyResponse(BaseModel):
    status: str
    checks: dict[str, str]


@router.get("/healthz", response_model=HealthResponse)
def healthz() -> HealthResponse:
    return HealthResponse(
        status="ok",
        service="control-plane",
        version=__version__,
        environment=settings.environment,
    )


@router.get("/readyz", response_model=ReadyResponse)
def readyz(response: Response) -> ReadyResponse:
    """就绪探针：检查数据库连通性；异常返回 503 且不泄露底层错误详情。"""
    database_ok = True
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 - 任何连接/查询异常都视为未就绪
        database_ok = False
    if not database_ok:
        response.status_code = 503
    return ReadyResponse(
        status="ok" if database_ok else "degraded",
        checks={"database": "ok" if database_ok else "error"},
    )


def _metrics_authorized(authorization: str | None) -> bool:
    token = settings.metrics_token
    if token:
        scheme, _, supplied = (authorization or "").partition(" ")
        return scheme.lower() == "bearer" and hmac.compare_digest(supplied.strip(), token)
    return settings.environment.lower() in {"local", "dev", "test"}


@router.get("/metrics")
def prometheus_metrics(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> Response:
    """Prometheus 文本指标：配置令牌后需 Bearer；未配置时仅 local/dev/test 可访问。"""
    if not _metrics_authorized(authorization):
        if settings.metrics_token:
            raise ProblemError("UNAUTHORIZED", "缺少或无效的监控令牌")
        raise ProblemError("FORBIDDEN", "监控指标未启用（生产环境需配置监控令牌）")
    return Response(
        content=metrics.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
        headers={"Cache-Control": "no-store"},
    )
