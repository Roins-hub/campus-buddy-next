"""管理端双人复核（P1-F，见 ADR-0013）：高风险操作申请、通过与驳回。

仅 platform_admin（含破窗令牌）可访问；DB 管理员会话直接调用高风险原接口返回 409 APPROVAL_REQUIRED。
"""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Body, Depends, Query
from sqlmodel import Session, select

from app.api.v1.deps import AdminContext, require_idempotency_key, require_platform_admin
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow
from app.domains.admin.models import AdminApproval
from app.domains.admin.schemas import (
    ApprovalAction,
    ApprovalCreateIn,
    ApprovalDecisionIn,
    ApprovalListOut,
    ApprovalOut,
)
from app.domains.community import service as community_service
from app.domains.release.models import DesktopRelease
from app.domains.school.models import School

router = APIRouter(prefix="/admin", tags=["Admin"])


def serialize_approval(row: AdminApproval) -> ApprovalOut:
    return ApprovalOut(
        id=row.id,
        action=row.action,
        target_id=row.target_id,
        school_id=row.school_id,
        target_status=row.target_status,
        reason=row.reason,
        status=row.status,
        requested_by=row.requested_by,
        requested_by_role=row.requested_role,
        requested_at=row.requested_at,
        decided_by=row.decided_by,
        decided_note=row.decided_note,
        decided_at=row.decided_at,
        executed_at=row.executed_at,
        created_at=row.created_at,
    )


def approval_required_error(
    action: str,
    target_id: uuid.UUID,
    target_status: str | None = None,
) -> ProblemError:
    """高风险操作被双人复核拦截时返回的错误（HTTP 409，kind=APPROVAL_REQUIRED）。"""
    details: dict[str, str] = {"action": action, "targetId": str(target_id)}
    if target_status is not None:
        details["targetStatus"] = target_status
    return ProblemError(
        "APPROVAL_REQUIRED",
        "高风险操作需双人复核：请提交复核申请，由另一名平台管理员通过后执行",
        details=details,
    )


@router.get("/approvals", response_model=ApprovalListOut, response_model_exclude_none=True)
def admin_list_approvals(
    status: Literal["pending", "rejected", "executed"] | None = Query(default=None),
    action: ApprovalAction | None = Query(default=None),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
) -> ApprovalListOut:
    stmt = select(AdminApproval)
    if status:
        stmt = stmt.where(AdminApproval.status == status)
    if action:
        stmt = stmt.where(AdminApproval.action == action)
    rows = session.exec(
        stmt.order_by(AdminApproval.created_at.desc(), AdminApproval.id.desc())
    ).all()
    page_rows, page = community_service.page_by_time_cursor(rows, cursor, limit)
    return ApprovalListOut(
        items=[serialize_approval(row) for row in page_rows],
        page=page,
    )


@router.post(
    "/approvals",
    status_code=201,
    response_model=ApprovalOut,
    response_model_exclude_none=True,
)
def admin_create_approval(
    payload: ApprovalCreateIn,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ApprovalOut:
    school_id: uuid.UUID | None = None
    if payload.action == "school.status.change":
        school = session.get(School, payload.target_id)
        if school is None:
            raise ProblemError("NOT_FOUND", "学校不存在")
        if payload.target_status == school.status:
            raise ProblemError("CONFLICT", "目标状态与学校当前状态一致")
        school_id = school.id
    else:
        release = session.get(DesktopRelease, payload.target_id)
        if release is None:
            raise ProblemError("NOT_FOUND", "发布记录不存在")

    duplicate = session.exec(
        select(AdminApproval).where(
            AdminApproval.action == payload.action,
            AdminApproval.target_id == payload.target_id,
            AdminApproval.status == "pending",
        )
    ).first()
    if duplicate is not None:
        raise ProblemError("CONFLICT", "该目标已有待复核的同类申请")

    now = utcnow()
    approval = AdminApproval(
        action=payload.action,
        target_id=payload.target_id,
        school_id=school_id,
        target_status=(
            payload.target_status if payload.action == "school.status.change" else None
        ),
        reason=payload.reason,
        status="pending",
        requested_by=admin.actor_id,
        requested_role=admin.role,
        requested_at=now,
        created_at=now,
    )
    session.add(approval)
    session.flush()
    community_service.write_audit(
        session,
        school_id=school_id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="admin.approval.request",
        target=f"approval:{approval.id}",
        detail={
            "approvalId": str(approval.id),
            "action": approval.action,
            "targetId": str(approval.target_id),
            "targetStatus": approval.target_status,
            "reason": approval.reason,
        },
    )
    session.commit()
    session.refresh(approval)
    return serialize_approval(approval)


def _decidable_approval(
    session: Session, approval_id: uuid.UUID, admin: AdminContext
) -> AdminApproval:
    approval = session.get(AdminApproval, approval_id)
    if approval is None:
        raise ProblemError("NOT_FOUND", "复核申请不存在")
    if approval.requested_by == admin.actor_id:
        raise ProblemError("FORBIDDEN", "申请人不得复核自己提交的申请")
    if approval.status != "pending":
        raise ProblemError("CONFLICT", "该复核申请已处理")
    return approval


@router.post(
    "/approvals/{approval_id}/approve",
    response_model=ApprovalOut,
    response_model_exclude_none=True,
)
def admin_approve_approval(
    approval_id: uuid.UUID,
    payload: ApprovalDecisionIn | None = Body(default=None),
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ApprovalOut:
    approval = _decidable_approval(session, approval_id, admin)
    note = payload.note if payload is not None else None
    now = utcnow()

    if approval.action == "school.status.change":
        school = session.get(School, approval.target_id)
        if school is None:
            raise ProblemError("NOT_FOUND", "学校不存在")
        if approval.target_status is None:
            raise ProblemError("CONFLICT", "复核申请缺少目标状态")
        school.status = approval.target_status
        school.updated_at = now
        session.add(school)
        community_service.write_audit(
            session,
            school_id=school.id,
            actor_type="admin",
            actor_id=admin.actor_id,
            action="school.update",
            target=f"school:{school.slug}",
            detail={
                "changed": ["status"],
                "status": school.status,
                "viaApproval": str(approval.id),
            },
        )
    elif approval.action == "release.desktop.rollback":
        release = session.get(DesktopRelease, approval.target_id)
        if release is None:
            raise ProblemError("NOT_FOUND", "发布记录不存在")
        previous_status = release.status
        release.status = "revoked"
        release.updated_at = now
        session.add(release)
        community_service.write_audit(
            session,
            school_id=None,
            actor_type="admin",
            actor_id=admin.actor_id,
            action="release.desktop.rollback",
            target=f"desktop_release:{release.id}",
            detail={
                "releaseId": str(release.id),
                "version": release.version,
                "platform": release.platform,
                "arch": release.arch,
                "channel": release.channel,
                "previousStatus": previous_status,
                "viaApproval": str(approval.id),
            },
        )
    else:  # pragma: no cover - 动作枚举受 schema 约束
        raise ProblemError("VALIDATION_FAILED", "不支持的复核动作")

    approval.status = "executed"
    approval.decided_by = admin.actor_id
    approval.decided_note = note
    approval.decided_at = now
    approval.executed_at = now
    session.add(approval)
    community_service.write_audit(
        session,
        school_id=approval.school_id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="admin.approval.approve",
        target=f"approval:{approval.id}",
        detail={
            "approvalId": str(approval.id),
            "action": approval.action,
            "targetId": str(approval.target_id),
            "targetStatus": approval.target_status,
            "note": note,
            "requestedBy": approval.requested_by,
            "requestedByRole": approval.requested_role,
        },
    )
    session.commit()
    session.refresh(approval)
    return serialize_approval(approval)


@router.post(
    "/approvals/{approval_id}/reject",
    response_model=ApprovalOut,
    response_model_exclude_none=True,
)
def admin_reject_approval(
    approval_id: uuid.UUID,
    payload: ApprovalDecisionIn | None = Body(default=None),
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ApprovalOut:
    approval = _decidable_approval(session, approval_id, admin)
    note = payload.note if payload is not None else None
    now = utcnow()
    approval.status = "rejected"
    approval.decided_by = admin.actor_id
    approval.decided_note = note
    approval.decided_at = now
    session.add(approval)
    community_service.write_audit(
        session,
        school_id=approval.school_id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="admin.approval.reject",
        target=f"approval:{approval.id}",
        detail={
            "approvalId": str(approval.id),
            "action": approval.action,
            "targetId": str(approval.target_id),
            "targetStatus": approval.target_status,
            "note": note,
            "requestedBy": approval.requested_by,
            "requestedByRole": approval.requested_role,
        },
    )
    session.commit()
    session.refresh(approval)
    return serialize_approval(approval)
