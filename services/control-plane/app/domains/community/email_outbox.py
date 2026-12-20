"""通知邮件 outbox 后台投递：读取 pending 行，解密收件人邮箱并发送，失败重试至上限。"""

from __future__ import annotations

import logging
from collections.abc import Callable

from sqlmodel import Session, select

from app.core.config import settings
from app.core.crypto import decrypt_sensitive
from app.core.security import utcnow
from app.domains.community.models import EmailOutbox
from app.domains.identity.email import send_email
from app.domains.identity.models import AppUser

logger = logging.getLogger("campus.email")


def process_email_outbox_once(
    session: Session,
    *,
    sender: Callable[..., None] = send_email,
    limit: int = 20,
) -> dict[str, int]:
    """处理一批待发送通知邮件；返回 {processed, sent, failed, canceled, retrying}。"""
    rows = session.exec(
        select(EmailOutbox)
        .where(EmailOutbox.status == "pending")
        .order_by(EmailOutbox.created_at)
        .limit(limit)
    ).all()
    sent = failed = canceled = retrying = 0
    now = utcnow()
    max_attempts = max(1, settings.email_outbox_max_attempts)
    for row in rows:
        user = session.get(AppUser, row.user_id)
        email = (
            decrypt_sensitive(user.email_encrypted)
            if user is not None and user.deleted_at is None
            else None
        )
        if not email:
            row.status = "canceled"
            row.attempts = (row.attempts or 0) + 1
            row.last_error = "no_email"
            session.add(row)
            canceled += 1
            continue
        try:
            sender(to=email, subject=row.subject, body=row.body)
        except Exception as exc:  # noqa: BLE001 - 单封失败不中断批处理
            row.attempts = (row.attempts or 0) + 1
            row.last_error = f"{type(exc).__name__}: {str(exc)[:240]}"
            if row.attempts >= max_attempts:
                row.status = "failed"
                failed += 1
            else:
                retrying += 1
            logger.warning(
                "email_outbox_send_failed id=%s attempts=%s error=%s",
                row.id,
                row.attempts,
                type(exc).__name__,
            )
        else:
            row.status = "sent"
            row.attempts = (row.attempts or 0) + 1
            row.sent_at = now
            row.last_error = None
            sent += 1
        session.add(row)
    session.commit()
    return {
        "processed": len(rows),
        "sent": sent,
        "failed": failed,
        "canceled": canceled,
        "retrying": retrying,
    }
