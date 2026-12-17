from fastapi import FastAPI

from app import __version__
from app.api import health
from app.api.v1.router import router as v1_router
from app.core.config import settings

app = FastAPI(
    title=settings.app_name,
    version=__version__,
    description="校园搭子云端控制面（骨架占位）：账号、会话同步、生成任务与计费将由 v1 接口提供",
)

app.include_router(health.router)
app.include_router(v1_router, prefix="/v1")
