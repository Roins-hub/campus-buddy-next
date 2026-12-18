"""管理端账号认证（P1-F，见 ADR-0013）：账号密码登录、当前身份与退出登录。"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, Response
from sqlmodel import Session, select

from app.api.v1.deps import AdminContext, get_admin_context
from app.core.config import settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import new_token, sha256_hex, utcnow, verify_password
from app.domains.admin.models import AdminSession, AdminUser
from app.domains.admin.schemas import (
    AdminLoginIn,
    AdminPrincipalOut,
    AdminSessionOut,
    AdminUserOut,
)
from app.domains.community import service as community_service

router = APIRouter(prefix="/admin", tags=["Admin"])


def serialize_admin_user(admin: AdminUser) -> AdminUserOut:
    return AdminUserOut(
        id=admin.id,
        username=admin.username,
        role=admin.role,
        school_id=admin.school_id,
        display_name=admin.display_name,
        status=admin.status,
        created_at=admin.created_at,
        updated_at=admin.updated_at,
        last_login_at=admin.last_login_at,
    )


@router.post("/auth/login", response_model=AdminSessionOut, response_model_exclude_none=True)
def admin_login(
    payload: AdminLoginIn,
    session: Session = Depends(get_session),
) -> AdminSessionOut:
    username = payload.username.strip().lower()
    admin = session.exec(select(AdminUser).where(AdminUser.username == username)).first()
    if admin is None or not verify_password(payload.password, admin.password_hash):
        raise ProblemError("UNAUTHORIZED", "用户名或密码错误")
    if admin.status != "active":
        raise ProblemError("FORBIDDEN", "管理员账号已停用")

    now = utcnow()
    token = new_token(32)
    admin_session = AdminSession(
        token_hash=sha256_hex(token),
        admin_id=admin.id,
        expires_at=now + timedelta(hours=settings.admin_session_ttl_hours),
        created_at=now,
    )
    session.add(admin_session)
    admin.last_login_at = now
    admin.updated_at = now
    session.add(admin)
    community_service.write_audit(
        session,
        school_id=admin.school_id,
        actor_type="admin",
        actor_id=str(admin.id),
        action="admin.login",
        target=f"admin_user:{admin.username}",
        detail={"role": admin.role},
    )
    session.commit()
    session.refresh(admin)
    session.refresh(admin_session)
    return AdminSessionOut(
        token=token,
        expires_at=admin_session.expires_at,
        admin=serialize_admin_user(admin),
    )


@router.get("/auth/me", response_model=AdminPrincipalOut, response_model_exclude_none=True)
def admin_me(admin: AdminContext = Depends(get_admin_context)) -> AdminPrincipalOut:
    return AdminPrincipalOut(
        actor_id=admin.actor_id,
        actor_type=admin.actor_type,
        role=admin.role,
        auth_kind=admin.auth_kind,
        school_id=admin.school_id,
        display_name=admin.display_name,
        username=admin.username,
    )


@router.post("/auth/logout", status_code=204)
def admin_logout(
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> Response:
    if admin.auth_kind == "session" and admin.session_id is not None:
        row = session.get(AdminSession, admin.session_id)
        if row is not None and row.revoked_at is None:
            row.revoked_at = utcnow()
            session.add(row)
            session.commit()
    return Response(status_code=204)
