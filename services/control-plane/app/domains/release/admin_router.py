"""管理台桌面发布记录接口（P1-E 发布硬化，见 ADR-0012；P1-F 角色与双人复核，见 ADR-0013）。

仅 platform_admin（含破窗令牌）可访问；DB 管理员会话回滚返回 409 APPROVAL_REQUIRED，需双人复核后执行。
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.api.v1.deps import AdminContext, require_idempotency_key, require_platform_admin
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow
from app.domains.admin.approvals import approval_required_error
from app.domains.community import service as community_service
from app.domains.release.models import DesktopRelease
from app.domains.release.schemas import (
    Arch,
    DesktopReleaseCreateIn,
    DesktopReleaseListOut,
    DesktopReleaseOut,
    DesktopReleaseUpdateIn,
    Platform,
    ReleaseChannel,
    ReleaseStatus,
)
from app.domains.release.service import serialize_release

router = APIRouter(prefix="/admin", tags=["Admin"])


@router.get(
    "/desktop-releases",
    response_model=DesktopReleaseListOut,
    response_model_exclude_none=True,
)
def admin_list_desktop_releases(
    platform: Platform | None = Query(default=None),
    arch: Arch | None = Query(default=None),
    channel: ReleaseChannel | None = Query(default=None),
    status: ReleaseStatus | None = Query(default=None),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
) -> DesktopReleaseListOut:
    stmt = select(DesktopRelease)
    if platform:
        stmt = stmt.where(DesktopRelease.platform == platform)
    if arch:
        stmt = stmt.where(DesktopRelease.arch == arch)
    if channel:
        stmt = stmt.where(DesktopRelease.channel == channel)
    if status:
        stmt = stmt.where(DesktopRelease.status == status)
    rows = session.exec(stmt.order_by(DesktopRelease.created_at.desc(), DesktopRelease.id.desc())).all()
    page_rows, page = community_service.page_by_time_cursor(rows, cursor, limit)
    return DesktopReleaseListOut(
        items=[serialize_release(row) for row in page_rows],
        page=page,
    )


@router.post(
    "/desktop-releases",
    status_code=201,
    response_model=DesktopReleaseOut,
    response_model_exclude_none=True,
)
def admin_create_desktop_release(
    payload: DesktopReleaseCreateIn,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> DesktopReleaseOut:
    existing = session.exec(
        select(DesktopRelease).where(
            DesktopRelease.platform == payload.platform,
            DesktopRelease.arch == payload.arch,
            DesktopRelease.channel == payload.channel,
            DesktopRelease.version == payload.version,
        )
    ).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "该平台/架构/渠道的版本已存在")
    now = utcnow()
    release = DesktopRelease(
        platform=payload.platform,
        arch=payload.arch,
        channel=payload.channel,
        version=payload.version,
        download_url=payload.download_url,
        sha256=payload.sha256,
        signature=payload.signature,
        size_bytes=payload.size_bytes,
        rollout_percent=payload.rollout_percent,
        status="active",
        release_notes=payload.release_notes,
        published_by=admin.actor_id,
        published_at=now,
        created_at=now,
        updated_at=now,
    )
    session.add(release)
    session.flush()
    community_service.write_audit(
        session,
        school_id=None,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="release.desktop.publish",
        target=f"desktop_release:{release.id}",
        detail={
            "releaseId": str(release.id),
            "platform": release.platform,
            "arch": release.arch,
            "channel": release.channel,
            "version": release.version,
            "rolloutPercent": release.rollout_percent,
            "sha256": release.sha256,
        },
    )
    session.commit()
    session.refresh(release)
    return serialize_release(release)


@router.patch(
    "/desktop-releases/{release_id}",
    response_model=DesktopReleaseOut,
    response_model_exclude_none=True,
)
def admin_update_desktop_release(
    release_id: uuid.UUID,
    payload: DesktopReleaseUpdateIn,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> DesktopReleaseOut:
    release = session.get(DesktopRelease, release_id)
    if release is None:
        raise ProblemError("NOT_FOUND", "发布记录不存在")
    fields = payload.model_fields_set
    changed: list[str] = []
    now = utcnow()
    if (
        "rollout_percent" in fields
        and payload.rollout_percent is not None
        and payload.rollout_percent != release.rollout_percent
    ):
        release.rollout_percent = payload.rollout_percent
        changed.append("rolloutPercent")
    if "status" in fields and payload.status is not None and payload.status != release.status:
        release.status = payload.status
        changed.append("status")
    if "release_notes" in fields and payload.release_notes != release.release_notes:
        release.release_notes = payload.release_notes
        changed.append("releaseNotes")
    release.updated_at = now
    session.add(release)
    detail: dict[str, Any] = {
        "releaseId": str(release.id),
        "version": release.version,
        "changed": changed,
        "rolloutPercent": release.rollout_percent,
        "status": release.status,
    }
    community_service.write_audit(
        session,
        school_id=None,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="release.desktop.update",
        target=f"desktop_release:{release.id}",
        detail=detail,
    )
    session.commit()
    session.refresh(release)
    return serialize_release(release)


@router.post(
    "/desktop-releases/{release_id}/rollback",
    response_model=DesktopReleaseOut,
    response_model_exclude_none=True,
)
def admin_rollback_desktop_release(
    release_id: uuid.UUID,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> DesktopReleaseOut:
    release = session.get(DesktopRelease, release_id)
    if release is None:
        raise ProblemError("NOT_FOUND", "发布记录不存在")
    if admin.auth_kind == "session":
        raise approval_required_error("release.desktop.rollback", release.id)
    previous_status = release.status
    now = utcnow()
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
        },
    )
    session.commit()
    session.refresh(release)
    return serialize_release(release)
