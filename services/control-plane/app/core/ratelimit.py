"""控制面登录/验证码限流（数据库滑动窗口，单进程与多 worker 共享）。

- `enforce_rate_limit`：统计窗口内事件数，达到上限返回 429 RATE_LIMITED_API（带 Retry-After），
  否则记录一条事件并提交；调用方应在其他写操作前调用。
- `record_event` / `clear_events`：用于登录失败计数（失败记一次、成功清空）。
- 桶键使用哈希/用户 ID/账号名，不保存明文邮箱或密码。
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

from fastapi import Request
from sqlalchemy import delete
from sqlmodel import Field, Session, SQLModel, select

from app.core.config import settings
from app.core.errors import ProblemError
from app.core.security import as_utc, utcnow

_MAX_BUCKET_LENGTH = 160
_RETENTION = timedelta(days=1)


class RateLimitEvent(SQLModel, table=True):
    __tablename__ = "rate_limit_event"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    bucket: str = Field(max_length=_MAX_BUCKET_LENGTH, index=True)
    created_at: datetime = Field(default_factory=utcnow, index=True)


def client_ip(request: Request | None) -> str:
    if request is None or request.client is None:
        return "unknown"
    return (request.client.host or "unknown")[:64]


def _bucket(name: str) -> str:
    return name[:_MAX_BUCKET_LENGTH]


def _recent_events(session: Session, bucket: str, cutoff: datetime) -> list[RateLimitEvent]:
    rows = session.exec(
        select(RateLimitEvent)
        .where(RateLimitEvent.bucket == bucket, RateLimitEvent.created_at > cutoff)
        .order_by(RateLimitEvent.created_at)
    ).all()
    return list(rows)


def enforce_rate_limit(
    session: Session,
    *,
    bucket: str,
    limit: int,
    window_seconds: int,
    message: str = "操作过于频繁，请稍后再试",
) -> None:
    """窗口内事件数达到 limit 时抛出 429；否则记录一条事件并提交。"""
    if not settings.rate_limit_enabled or limit <= 0:
        return
    key = _bucket(bucket)
    now = utcnow()
    cutoff = now - timedelta(seconds=window_seconds)
    rows = _recent_events(session, key, cutoff)
    if len(rows) >= limit:
        oldest = as_utc(rows[0].created_at)
        retry_after = max(
            1, int((oldest + timedelta(seconds=window_seconds) - now).total_seconds()) + 1
        )
        raise ProblemError(
            "RATE_LIMITED_API", message, headers={"Retry-After": str(retry_after)}
        )
    session.add(RateLimitEvent(bucket=key, created_at=now))
    session.exec(delete(RateLimitEvent).where(RateLimitEvent.created_at < now - _RETENTION))
    session.commit()


def record_event(session: Session, bucket: str) -> None:
    """记录一次失败/尝试事件（不受 limit 影响，仅计数）。"""
    if not settings.rate_limit_enabled:
        return
    now = utcnow()
    session.add(RateLimitEvent(bucket=_bucket(bucket), created_at=now))
    session.exec(delete(RateLimitEvent).where(RateLimitEvent.created_at < now - _RETENTION))
    session.commit()


def ensure_not_locked(
    session: Session,
    *,
    bucket: str,
    limit: int,
    window_seconds: int,
    message: str,
) -> None:
    """只检查失败计数是否达到上限（不记录新事件）；达到则抛出 429。"""
    if not settings.rate_limit_enabled or limit <= 0:
        return
    now = utcnow()
    cutoff = now - timedelta(seconds=window_seconds)
    rows = _recent_events(session, _bucket(bucket), cutoff)
    if len(rows) >= limit:
        oldest = as_utc(rows[0].created_at)
        retry_after = max(
            1, int((oldest + timedelta(seconds=window_seconds) - now).total_seconds()) + 1
        )
        raise ProblemError(
            "RATE_LIMITED_API", message, headers={"Retry-After": str(retry_after)}
        )


def clear_events(session: Session, bucket: str) -> None:
    if not settings.rate_limit_enabled:
        return
    session.exec(delete(RateLimitEvent).where(RateLimitEvent.bucket == _bucket(bucket)))
    session.commit()
