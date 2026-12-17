"""邮箱验证码发送。M1 仅支持 console 模式（本地/测试）；生产 SMTP 在后续切片接入。"""

from __future__ import annotations

import logging

from app.core.config import settings
from app.core.errors import ProblemError
from app.core.security import mask_email

logger = logging.getLogger("campus.email")

_DEV_ENVIRONMENTS = {"local", "dev", "test"}


def send_email_code(*, email: str, code: str, purpose: str, expires_in: int) -> None:
    if settings.email_mode == "console":
        # 安全兜底：console 模式只允许本地/测试环境，避免生产环境把验证码写进日志
        if settings.environment not in _DEV_ENVIRONMENTS:
            raise ProblemError("INTERNAL", "当前环境未配置邮件发送通道")
        logger.info(
            "email_code email=%s purpose=%s code=%s expires_in=%s",
            mask_email(email),
            purpose,
            code,
            expires_in,
        )
        return
    raise ProblemError("INTERNAL", "邮件发送通道尚未配置")
