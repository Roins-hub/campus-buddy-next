from fastapi import FastAPI

from app import __version__
from app.api import health
from app.api.v1.router import router as v1_router
from app.core.config import settings
from app.core.errors import register_exception_handlers
from app.core.middleware import register_middleware

app = FastAPI(
    title=settings.app_name,
    version=__version__,
    description=(
        "校园搭子云端控制面：设备优先账号（邮箱可选绑定/登录）、学校目录、"
        "校园绑定证明与同意记录。接口契约见 packages/contracts/openapi/campus-buddy.v1.yaml。"
    ),
)

register_middleware(app)
register_exception_handlers(app)

app.include_router(health.router)
app.include_router(v1_router, prefix="/v1")
