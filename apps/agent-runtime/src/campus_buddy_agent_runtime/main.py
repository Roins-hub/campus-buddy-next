from fastapi import FastAPI
from pydantic import BaseModel

from . import __version__

app = FastAPI(
    title="Campus Buddy Agent Runtime",
    version=__version__,
    description="校园搭子本地智能体运行时（骨架占位，尚未接入 camel-ai 编排逻辑）",
)


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str


class RuntimeInfo(BaseModel):
    name: str
    version: str
    engine: str
    agents: list[str]


@app.get("/healthz", response_model=HealthResponse)
def healthz() -> HealthResponse:
    return HealthResponse(status="ok", service="agent-runtime", version=__version__)


@app.get("/v1/runtime", response_model=RuntimeInfo)
def runtime_info() -> RuntimeInfo:
    # TODO: 接入 camel-ai 后返回实际注册的智能体列表
    return RuntimeInfo(
        name="campus-buddy-agent-runtime",
        version=__version__,
        engine="camel-ai",
        agents=[],
    )
