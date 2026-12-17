"""管理端审核接口：审核队列、单条/批量处置、申诉处置、审计日志。

认证使用 CAMPUS_CP_ADMIN_TOKEN（仅 local/dev/test 启用），见 ADR-0009。
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.api.v1.deps import AdminContext, get_admin_context, require_idempotency_key
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.schemas import ensure_utc
from app.domains.community import service
from app.domains.community.models import (
    AuditLog,
    CommunityAppeal,
    CommunityPost,
    ModerationItem,
)
from app.domains.community.schemas import (
    AppealDecisionRequest,
    AppealListOut,
    AppealOut,
    AuditLogListOut,
    ModerationBatchDecisionRequest,
    ModerationBatchErrorOut,
    ModerationBatchResultOut,
    ModerationDecisionRequest,
    ModerationItemOut,
    ModerationListOut,
)

router = APIRouter(prefix="/admin", tags=["Admin"])


def _parse_optional_uuid(value: str | None, field: str) -> uuid.UUID | None:
    if value is None or not value.strip():
        return None
    try:
        return uuid.UUID(value.strip())
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", f"{field} 必须是有效的 UUID") from exc


@router.get(
    "/moderation/queue",
    response_model=ModerationListOut,
    response_model_exclude_none=True,
)
def list_moderation_queue(
    school_id: str | None = Query(default=None, alias="schoolId"),
    target_type: Literal["post", "application", "report"] | None = Query(
        default=None, alias="targetType"
    ),
    post_type: Literal["study", "sport", "team", "activity", "help"] | None = Query(
        default=None, alias="type"
    ),
    status: Literal["pending", "approved", "rejected", "takedown"] = Query(default="pending"),
    min_risk: float | None = Query(default=None, alias="minRisk", ge=0, le=1),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> ModerationListOut:
    school_uuid = _parse_optional_uuid(school_id, "schoolId")
    stmt = select(ModerationItem).where(ModerationItem.status == status)
    if school_uuid is not None:
        stmt = stmt.where(ModerationItem.school_id == school_uuid)
    if target_type:
        stmt = stmt.where(ModerationItem.target_type == target_type)
    if min_risk is not None:
        stmt = stmt.where(ModerationItem.risk_score >= min_risk)
    rows = session.exec(
        stmt.order_by(
            ModerationItem.risk_score.desc(),
            ModerationItem.created_at.desc(),
            ModerationItem.id.desc(),
        )
    ).all()
    filtered: list[ModerationItem] = []
    for row in rows:
        created_at = ensure_utc(row.created_at)
        if from_dt is not None and created_at < ensure_utc(from_dt):
            continue
        if to_dt is not None and created_at > ensure_utc(to_dt):
            continue
        if post_type:
            content_type = (row.content or {}).get("type")
            if row.target_type != "post" or content_type != post_type:
                continue
        filtered.append(row)
    page_rows, page = service.page_moderation_rows(filtered, cursor, limit)
    return ModerationListOut(
        items=[service.serialize_moderation_item(row) for row in page_rows],
        page=page,
    )


@router.post(
    "/moderation/batch-decision",
    response_model=ModerationBatchResultOut,
    response_model_exclude_none=True,
)
def batch_decide_moderation(
    payload: ModerationBatchDecisionRequest,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ModerationBatchResultOut:
    items: list[ModerationItemOut] = []
    errors: list[ModerationBatchErrorOut] = []
    for item_id in payload.ids:
        item = session.get(ModerationItem, item_id)
        if item is None:
            errors.append(
                ModerationBatchErrorOut(id=item_id, kind="NOT_FOUND", message="审核项不存在")
            )
            continue
        savepoint = session.begin_nested()
        try:
            decided = service.apply_moderation_decision(
                session,
                item,
                decision=payload.decision,
                reason=payload.reason,
                note=payload.note,
                admin_id=admin.actor_id,
            )
            savepoint.commit()
            items.append(service.serialize_moderation_item(decided))
        except ProblemError as exc:
            savepoint.rollback()
            errors.append(
                ModerationBatchErrorOut(id=item_id, kind=exc.kind, message=exc.message)
            )
    session.commit()
    return ModerationBatchResultOut(items=items, errors=errors)


@router.post(
    "/moderation/{item_id}/decision",
    response_model=ModerationItemOut,
    response_model_exclude_none=True,
)
def decide_moderation(
    item_id: uuid.UUID,
    payload: ModerationDecisionRequest,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ModerationItemOut:
    item = session.get(ModerationItem, item_id)
    if item is None:
        raise ProblemError("NOT_FOUND", "审核项不存在")
    decided = service.apply_moderation_decision(
        session,
        item,
        decision=payload.decision,
        reason=payload.reason,
        note=payload.note,
        admin_id=admin.actor_id,
    )
    session.commit()
    session.refresh(decided)
    return service.serialize_moderation_item(decided)


@router.get("/appeals", response_model=AppealListOut, response_model_exclude_none=True)
def list_appeals(
    school_id: str | None = Query(default=None, alias="schoolId"),
    status: Literal["pending", "accepted", "rejected"] = Query(default="pending"),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AppealListOut:
    school_uuid = _parse_optional_uuid(school_id, "schoolId")
    stmt = select(CommunityAppeal).where(CommunityAppeal.status == status)
    if school_uuid is not None:
        stmt = stmt.where(CommunityAppeal.school_id == school_uuid)
    rows = session.exec(
        stmt.order_by(CommunityAppeal.created_at.desc(), CommunityAppeal.id.desc())
    ).all()
    page_rows, page = service.page_by_time_cursor(rows, cursor, limit)
    items: list[AppealOut] = []
    for row in page_rows:
        post = session.get(CommunityPost, row.post_id)
        if post is None:
            continue
        items.append(service.serialize_appeal(row, post))
    return AppealListOut(items=items, page=page)


@router.post(
    "/appeals/{appeal_id}/decision",
    response_model=AppealOut,
    response_model_exclude_none=True,
)
def decide_appeal(
    appeal_id: uuid.UUID,
    payload: AppealDecisionRequest,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> AppealOut:
    appeal = session.get(CommunityAppeal, appeal_id)
    if appeal is None:
        raise ProblemError("NOT_FOUND", "申诉不存在")
    decided = service.apply_appeal_decision(
        session,
        appeal,
        decision=payload.decision,
        note=payload.note,
        admin_id=admin.actor_id,
    )
    session.commit()
    session.refresh(decided)
    post = session.get(CommunityPost, decided.post_id)
    if post is None:
        raise ProblemError("NOT_FOUND", "帖子不存在")
    return service.serialize_appeal(decided, post)


@router.get("/audit-logs", response_model=AuditLogListOut, response_model_exclude_none=True)
def list_audit_logs(
    school_id: str | None = Query(default=None, alias="schoolId"),
    action: str | None = Query(default=None, max_length=80),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AuditLogListOut:
    school_uuid = _parse_optional_uuid(school_id, "schoolId")
    stmt = select(AuditLog)
    if school_uuid is not None:
        stmt = stmt.where(AuditLog.school_id == school_uuid)
    if action:
        stmt = stmt.where(AuditLog.action == action.strip())
    rows = session.exec(stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())).all()
    filtered: list[AuditLog] = []
    for row in rows:
        created_at = ensure_utc(row.created_at)
        if from_dt is not None and created_at < ensure_utc(from_dt):
            continue
        if to_dt is not None and created_at > ensure_utc(to_dt):
            continue
        filtered.append(row)
    page_rows, page = service.page_by_time_cursor(filtered, cursor, limit)
    return AuditLogListOut(
        items=[service.serialize_audit_log(row) for row in page_rows],
        page=page,
    )
