"""管理台学校审核策略接口（P1-E1，10-A4；见 ADR-0011）。

GET 未配置返回默认先审后发（pre）+ 生效发布上限；PUT 整体更新并写审计
school.moderation_policy.update（detail 不记录敏感词全文）。
运行时读取见 app/domains/community/policy.py。
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from sqlmodel import Session

from app.api.v1.deps import (
    AdminContext,
    ensure_school_access,
    get_admin_context,
    require_idempotency_key,
)
from app.core.config import settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow
from app.domains.admin.content_schemas import (
    SchoolModerationPolicyOut,
    SchoolModerationPolicyUpdateIn,
)
from app.domains.admin.models import SchoolModerationPolicy
from app.domains.community import service as community_service
from app.domains.community.policy import DEFAULT_REVIEW_MODE
from app.domains.school.models import School

router = APIRouter(prefix="/admin", tags=["Admin"])


def serialize_policy(
    school_id: uuid.UUID, row: SchoolModerationPolicy | None, effective_limit: int
) -> SchoolModerationPolicyOut:
    if row is None:
        return SchoolModerationPolicyOut(
            school_id=school_id,
            review_mode=DEFAULT_REVIEW_MODE,
            sensitive_words=[],
            effective_post_daily_limit=effective_limit,
        )
    return SchoolModerationPolicyOut(
        school_id=school_id,
        review_mode=row.review_mode if row.review_mode in {"pre", "post"} else DEFAULT_REVIEW_MODE,
        sensitive_words=list(row.sensitive_words or []),
        post_daily_limit=row.post_daily_limit,
        effective_post_daily_limit=effective_limit,
        updated_at=row.updated_at,
        updated_by=row.updated_by,
    )


@router.get(
    "/schools/{school_id}/moderation-policy",
    response_model=SchoolModerationPolicyOut,
    response_model_exclude_none=True,
)
def admin_get_moderation_policy(
    school_id: uuid.UUID,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> SchoolModerationPolicyOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)
    row = session.get(SchoolModerationPolicy, school.id)
    effective_limit = (
        row.post_daily_limit
        if row is not None and row.post_daily_limit is not None
        else settings.post_daily_limit
    )
    return serialize_policy(school.id, row, effective_limit)


@router.put(
    "/schools/{school_id}/moderation-policy",
    response_model=SchoolModerationPolicyOut,
    response_model_exclude_none=True,
)
def admin_put_moderation_policy(
    school_id: uuid.UUID,
    payload: SchoolModerationPolicyUpdateIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> SchoolModerationPolicyOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)

    now = utcnow()
    row = session.get(SchoolModerationPolicy, school.id)
    if row is None:
        row = SchoolModerationPolicy(school_id=school.id)
    row.review_mode = payload.review_mode
    row.sensitive_words = list(payload.sensitive_words)
    row.post_daily_limit = payload.post_daily_limit
    row.updated_at = now
    row.updated_by = admin.actor_id
    session.add(row)
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="school.moderation_policy.update",
        target=f"school:{school.slug}",
        detail={
            "reviewMode": payload.review_mode,
            "sensitiveWordCount": len(payload.sensitive_words),
            "postDailyLimit": payload.post_daily_limit,
        },
    )
    session.commit()
    session.refresh(row)
    effective_limit = (
        row.post_daily_limit
        if row.post_daily_limit is not None
        else settings.post_daily_limit
    )
    return serialize_policy(school.id, row, effective_limit)
