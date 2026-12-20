"""管理端管理员账号管理（P1-F，见 ADR-0013）：仅 platform_admin 可访问。"""

from __future__ import annotations

import base64
import binascii
import uuid

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.api.v1.deps import AdminContext, require_idempotency_key, require_platform_admin
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import hash_password, utcnow
from app.domains.admin.auth import serialize_admin_user
from app.domains.admin.models import AdminSession, AdminUser
from app.domains.admin.schemas import (
    AdminUserCreateIn,
    AdminUserListOut,
    AdminUserOut,
    AdminUserUpdateIn,
)
from app.domains.community import service as community_service
from app.domains.school.models import School
from app.domains.school.schemas import PageMeta

router = APIRouter(prefix="/admin", tags=["Admin"])


def _encode_cursor(username: str) -> str:
    return base64.urlsafe_b64encode(username.encode("utf-8")).decode("ascii")


def _decode_cursor(cursor: str) -> str:
    try:
        return base64.urlsafe_b64decode(cursor.encode("utf-8")).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
        raise ProblemError("BAD_REQUEST", "cursor 无效") from exc


@router.get("/admin-users", response_model=AdminUserListOut, response_model_exclude_none=True)
def admin_list_users(
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
) -> AdminUserListOut:
    rows = session.exec(select(AdminUser).order_by(AdminUser.username)).all()
    start = 0
    if cursor:
        after = _decode_cursor(cursor)
        start = len(rows)
        for index, row in enumerate(rows):
            if row.username > after:
                start = index
                break
    page_rows = rows[start : start + limit]
    has_more = start + limit < len(rows)
    next_cursor = (
        _encode_cursor(page_rows[-1].username) if has_more and page_rows else None
    )
    return AdminUserListOut(
        items=[serialize_admin_user(row) for row in page_rows],
        page=PageMeta(next_cursor=next_cursor, has_more=has_more),
    )


@router.post(
    "/admin-users",
    status_code=201,
    response_model=AdminUserOut,
    response_model_exclude_none=True,
)
def admin_create_user(
    payload: AdminUserCreateIn,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> AdminUserOut:
    existing = session.exec(
        select(AdminUser).where(AdminUser.username == payload.username)
    ).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "用户名已被占用")
    if payload.email:
        email_holder = session.exec(
            select(AdminUser).where(AdminUser.email == payload.email)
        ).first()
        if email_holder is not None:
            raise ProblemError("CONFLICT", "该邮箱已被其他管理员账号使用")
    if payload.role == "school_admin":
        school = session.get(School, payload.school_id)
        if school is None:
            raise ProblemError("NOT_FOUND", "学校不存在")

    now = utcnow()
    target = AdminUser(
        username=payload.username,
        password_hash=hash_password(payload.password),
        role=payload.role,
        school_id=payload.school_id if payload.role == "school_admin" else None,
        display_name=payload.display_name,
        email=payload.email,
        status="active",
        created_at=now,
        updated_at=now,
    )
    session.add(target)
    session.flush()
    community_service.write_audit(
        session,
        school_id=target.school_id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="admin.user.create",
        target=f"admin_user:{target.username}",
        detail={
            "userId": str(target.id),
            "username": target.username,
            "role": target.role,
            "schoolId": str(target.school_id) if target.school_id else None,
        },
    )
    session.commit()
    session.refresh(target)
    return serialize_admin_user(target)


@router.patch(
    "/admin-users/{user_id}",
    response_model=AdminUserOut,
    response_model_exclude_none=True,
)
def admin_update_user(
    user_id: uuid.UUID,
    payload: AdminUserUpdateIn,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> AdminUserOut:
    target = session.get(AdminUser, user_id)
    if target is None:
        raise ProblemError("NOT_FOUND", "管理员账号不存在")
    fields = payload.model_fields_set
    changed: list[str] = []
    now = utcnow()
    revoke_sessions = False

    if "status" in fields and payload.status is not None and payload.status != target.status:
        if payload.status == "disabled" and str(target.id) == admin.actor_id:
            raise ProblemError("CONFLICT", "不能停用当前登录的管理员账号")
        target.status = payload.status
        changed.append("status")
        if payload.status == "disabled":
            revoke_sessions = True
    if "password" in fields and payload.password is not None:
        target.password_hash = hash_password(payload.password)
        changed.append("password")
        revoke_sessions = True
    if "display_name" in fields and payload.display_name != target.display_name:
        target.display_name = payload.display_name
        changed.append("displayName")
    if "email" in fields and payload.email != target.email:
        if payload.email:
            email_holder = session.exec(
                select(AdminUser).where(AdminUser.email == payload.email)
            ).first()
            if email_holder is not None and email_holder.id != target.id:
                raise ProblemError("CONFLICT", "该邮箱已被其他管理员账号使用")
        target.email = payload.email
        changed.append("email")

    if revoke_sessions:
        active_sessions = session.exec(
            select(AdminSession).where(
                AdminSession.admin_id == target.id,
                AdminSession.revoked_at.is_(None),
            )
        ).all()
        for row in active_sessions:
            row.revoked_at = now
            session.add(row)

    target.updated_at = now
    session.add(target)
    community_service.write_audit(
        session,
        school_id=target.school_id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="admin.user.update",
        target=f"admin_user:{target.username}",
        detail={"userId": str(target.id), "username": target.username, "changed": changed},
    )
    session.commit()
    session.refresh(target)
    return serialize_admin_user(target)
