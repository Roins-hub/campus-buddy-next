"""P1-E1 学校审核策略运行时读取（先审后发/先发后审、学校敏感词、发布上限）。"""

from __future__ import annotations

import uuid

from sqlmodel import Session

from app.core.config import settings
from app.domains.admin.models import SchoolModerationPolicy

DEFAULT_REVIEW_MODE = "pre"
VALID_REVIEW_MODES = {"pre", "post"}


def get_policy_row(session: Session, school_id: uuid.UUID) -> SchoolModerationPolicy | None:
    return session.get(SchoolModerationPolicy, school_id)


def effective_review_mode(session: Session, school_id: uuid.UUID) -> str:
    """学校审核模式：未配置或非法值回退先审后发（pre）。"""
    row = get_policy_row(session, school_id)
    if row is not None and row.review_mode in VALID_REVIEW_MODES:
        return row.review_mode
    return DEFAULT_REVIEW_MODE


def school_sensitive_words(session: Session, school_id: uuid.UUID) -> list[str]:
    row = get_policy_row(session, school_id)
    if row is None:
        return []
    return [word for word in (row.sensitive_words or []) if word]


def effective_post_daily_limit(session: Session, school_id: uuid.UUID) -> int:
    """优先学校覆盖值（0=不限）；未覆盖时使用全局配置。"""
    row = get_policy_row(session, school_id)
    if row is not None and row.post_daily_limit is not None:
        return row.post_daily_limit
    return settings.post_daily_limit
