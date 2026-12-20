"""邮件发送：邮箱验证码、管理员密码重置验证码与通知邮件。

- `email_mode=console`：仅允许 local/dev/test，验证码输出到服务端日志（带掩码邮箱），不落库明文、不在响应中返回；
- `email_mode=smtp`：通过真实 SMTP（STARTTLS / SSL / 明文）发送，生产环境必须使用；
- 发送失败统一映射为 503 UPSTREAM_DOWN（不泄露 SMTP 账号、密码、验证码或底层错误细节）。
"""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import settings
from app.core.errors import ProblemError
from app.core.security import mask_email

logger = logging.getLogger("campus.email")

_DEV_ENVIRONMENTS = {"local", "dev", "test"}


def smtp_configured() -> bool:
    return settings.email_mode.strip().lower() == "smtp" and bool(settings.smtp_host.strip())


def _send_via_smtp(*, to: str, subject: str, body: str) -> None:
    host = settings.smtp_host.strip()
    if not host:
        raise ProblemError("INTERNAL", "邮件服务未配置（缺少 CAMPUS_CP_SMTP_HOST）")
    sender = (settings.smtp_from or settings.email_from).strip()
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = sender
    message["To"] = to
    message.set_content(body)

    security = settings.smtp_security.strip().lower()
    if security not in {"starttls", "ssl", "none"}:
        raise ProblemError("INTERNAL", "邮件安全模式配置无效（仅支持 starttls/ssl/none）")
    timeout = settings.smtp_timeout_seconds
    client: smtplib.SMTP | None = None
    try:
        if security == "ssl":
            client = smtplib.SMTP_SSL(
                host,
                settings.smtp_port,
                timeout=timeout,
                context=ssl.create_default_context(),
            )
        else:
            client = smtplib.SMTP(host, settings.smtp_port, timeout=timeout)
        client.ehlo()
        if security == "starttls":
            client.starttls(context=ssl.create_default_context())
            client.ehlo()
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password)
        client.send_message(message)
    except ProblemError:
        raise
    except Exception as exc:  # 任何 SMTP 异常统一为可重试的上游不可用
        logger.error(
            "smtp_send_failed host=%s to=%s error=%s",
            host,
            mask_email(to),
            type(exc).__name__,
        )
        raise ProblemError("UPSTREAM_DOWN", "邮件发送失败，请稍后重试") from exc
    finally:
        if client is not None:
            try:
                client.quit()
            except Exception:  # noqa: BLE001
                try:
                    client.close()
                except Exception:  # noqa: BLE001
                    logger.debug("smtp_close_failed")


def send_email(*, to: str, subject: str, body: str) -> None:
    """发送纯文本邮件；console 模式只记录掩码收件人与主题（用于本地/测试）。"""
    mode = settings.email_mode.strip().lower()
    if mode == "console":
        if settings.environment not in _DEV_ENVIRONMENTS:
            raise ProblemError("INTERNAL", "当前环境未配置邮件发送通道")
        logger.info("email_console to=%s subject=%s", mask_email(to), subject[:80])
        return
    if mode == "smtp":
        _send_via_smtp(to=to, subject=subject, body=body)
        return
    raise ProblemError("INTERNAL", "邮件发送通道配置无效（CAMPUS_CP_EMAIL_MODE 仅支持 console/smtp）")


def send_email_code(*, email: str, code: str, purpose: str, expires_in: int) -> None:
    if settings.email_mode.strip().lower() == "console":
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
    purpose_label = "绑定邮箱" if purpose == "bind_email" else "登录"
    minutes = max(1, expires_in // 60)
    subject = f"【校园搭子】{purpose_label}验证码"
    body = (
        f"你的校园搭子{purpose_label}验证码是：{code}\n\n"
        f"验证码 {minutes} 分钟内有效，仅可使用一次。\n"
        "如非本人操作，请忽略本邮件，不要将验证码告知他人。\n"
    )
    send_email(to=email, subject=subject, body=body)


def send_admin_password_reset_code(*, email: str, code: str, expires_in: int) -> None:
    if settings.email_mode.strip().lower() == "console":
        if settings.environment not in _DEV_ENVIRONMENTS:
            raise ProblemError("INTERNAL", "当前环境未配置邮件发送通道")
        logger.info(
            "email_admin_reset email=%s code=%s expires_in=%s",
            mask_email(email),
            code,
            expires_in,
        )
        return
    minutes = max(1, expires_in // 60)
    subject = "【校园搭子】管理员密码重置验证码"
    body = (
        f"你正在重置校园搭子管理台账号密码，验证码是：{code}\n\n"
        f"验证码 {minutes} 分钟内有效，仅可使用一次。\n"
        "如非本人操作，请立即检查管理员账号安全并修改密码。\n"
    )
    send_email(to=email, subject=subject, body=body)
