import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import __version__
from app.api import health
from app.api.v1.router import router as v1_router
from app.core.config import settings
from app.core.errors import register_exception_handlers
from app.core.middleware import register_middleware

# 让本地开发环境（email_mode=console）的验证码日志与访问审计能在 uvicorn 日志中看到；
# 生产环境使用 SMTP，不会输出验证码
_campus_logger = logging.getLogger("campus")
if not _campus_logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    )
    _campus_logger.addHandler(_handler)
    _campus_logger.setLevel(logging.INFO)

logger = logging.getLogger("campus.email")


def _run_outbox_once() -> None:
    from sqlmodel import Session

    from app.core.db import engine
    from app.domains.community.email_outbox import process_email_outbox_once

    with Session(engine) as session:
        process_email_outbox_once(session)


async def _email_outbox_loop() -> None:
    interval = max(1.0, settings.email_outbox_poll_seconds)
    while True:
        try:
            await asyncio.to_thread(_run_outbox_once)
        except Exception:  # 后台任务异常不退出循环
            logger.exception("email_outbox_loop_failed")
        await asyncio.sleep(interval)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    task: asyncio.Task[None] | None = None
    # 仅当 SMTP 已配置时启动通知邮件投递任务；console 模式（本地/测试）不启动后台任务
    if settings.email_mode.strip().lower() == "smtp" and settings.smtp_host.strip():
        task = asyncio.create_task(_email_outbox_loop())
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                logger.debug("email_outbox_task_cancelled")
            except Exception:
                logger.exception("email_outbox_task_failed")


app = FastAPI(
    title=settings.app_name,
    version=__version__,
    description=(
        "校园搭子云端控制面：设备优先账号（邮箱可选绑定/登录）、学校目录、"
        "校园绑定证明与同意记录。接口契约见 packages/contracts/openapi/campus-buddy.v1.yaml。"
    ),
    lifespan=lifespan,
)

register_middleware(app)
register_exception_handlers(app)

app.include_router(health.router)
app.include_router(v1_router, prefix="/v1")
