"""v1 路由公共依赖：认证上下文、学校租户上下文、管理员认证与幂等键校验。"""

from __future__ import annotations

import hmac
import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, Request
from sqlmodel import Session, select

from app.core.config import settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import as_utc, decode_access_token, sha256_hex, utcnow
from app.domains.admin.models import AdminSession, AdminUser
from app.domains.identity.models import AppUser, AuthSession, Device
from app.domains.school.models import School

ADMIN_ENABLED_ENVIRONMENTS = {"local", "dev", "test"}


@dataclass
class AuthContext:
    user: AppUser
    device: Device
    session: AuthSession


def get_auth_context(request: Request, session: Session = Depends(get_session)) -> AuthContext:
    header = request.headers.get("Authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise ProblemError("UNAUTHORIZED", "未认证或登录已过期")
    claims = decode_access_token(token.strip())
    if claims is None:
        raise ProblemError("UNAUTHORIZED", "未认证或登录已过期")
    try:
        session_id = uuid.UUID(str(claims["sid"]))
        device_id = uuid.UUID(str(claims["did"]))
        user_id = uuid.UUID(str(claims["sub"]))
    except (KeyError, ValueError) as exc:
        raise ProblemError("UNAUTHORIZED", "未认证或登录已过期") from exc

    auth_session = session.get(AuthSession, session_id)
    now = utcnow()
    if (
        auth_session is None
        or auth_session.revoked_at is not None
        or as_utc(auth_session.refresh_expires_at) <= now
        or auth_session.user_id != user_id
        or auth_session.device_id != device_id
    ):
        raise ProblemError("UNAUTHORIZED", "会话已失效，请重新登录")

    device = session.get(Device, device_id)
    if device is None or device.status != "active" or device.user_id != user_id:
        raise ProblemError("UNAUTHORIZED", "设备已撤销或不可用")

    user = session.get(AppUser, user_id)
    if user is None or user.status != "active":
        raise ProblemError("UNAUTHORIZED", "账号不可用")

    return AuthContext(user=user, device=device, session=auth_session)


def require_idempotency_key(
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> str:
    if idempotency_key is None or not (8 <= len(idempotency_key) <= 128):
        raise ProblemError("BAD_REQUEST", "缺少或非法的 Idempotency-Key 请求头")
    return idempotency_key


@dataclass
class SchoolContext:
    school: School


def get_school_context(
    request: Request,
    session: Session = Depends(get_session),
) -> SchoolContext:
    """搭子广场租户上下文：X-School-Id 头指定当前学校（缺失 400，学校不存在 404）。"""
    raw = request.headers.get("X-School-Id", "").strip()
    if not raw:
        raise ProblemError("BAD_REQUEST", "缺少 X-School-Id 请求头")
    try:
        school_id = uuid.UUID(raw)
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", "X-School-Id 必须是有效的 UUID") from exc
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在或未接入")
    if school.status == "suspended":
        raise ProblemError("FORBIDDEN", "学校已停用")
    return SchoolContext(school=school)


@dataclass
class AdminContext:
    actor_id: str
    actor_type: str = "admin"
    role: str = "platform_admin"  # platform_admin | school_admin
    auth_kind: str = "token"  # token=CAMPUS_CP_ADMIN_TOKEN 破窗令牌；session=管理员账号会话
    school_id: uuid.UUID | None = None
    display_name: str | None = None
    username: str | None = None
    session_id: uuid.UUID | None = None


def get_admin_context(
    request: Request,
    session: Session = Depends(get_session),
) -> AdminContext:
    """管理端认证：DB 管理员会话令牌优先，CAMPUS_CP_ADMIN_TOKEN 仅作 local/dev/test 破窗 platform_admin。"""
    header = request.headers.get("Authorization", "")
    scheme, _, raw_token = header.partition(" ")
    if scheme.lower() != "bearer" or not raw_token.strip():
        raise ProblemError("UNAUTHORIZED", "缺少管理员令牌")
    token = raw_token.strip()
    env_allowed = settings.environment.lower() in ADMIN_ENABLED_ENVIRONMENTS
    if env_allowed and settings.admin_token and hmac.compare_digest(token, settings.admin_token):
        return AdminContext(
            actor_id="admin",
            role="platform_admin",
            auth_kind="token",
            display_name="破窗管理令牌",
        )

    admin_session = session.exec(
        select(AdminSession).where(AdminSession.token_hash == sha256_hex(token))
    ).first()
    now = utcnow()
    if (
        admin_session is not None
        and admin_session.revoked_at is None
        and as_utc(admin_session.expires_at) > now
    ):
        admin = session.get(AdminUser, admin_session.admin_id)
        if admin is not None and admin.status == "active":
            return AdminContext(
                actor_id=str(admin.id),
                role=admin.role,
                auth_kind="session",
                school_id=admin.school_id,
                display_name=admin.display_name or admin.username,
                username=admin.username,
                session_id=admin_session.id,
            )

    if env_allowed and not settings.admin_token:
        has_admin = session.exec(select(AdminUser.id).limit(1)).first() is not None
        if not has_admin:
            raise ProblemError(
                "FORBIDDEN", "管理端未启用（需在本地/测试环境配置管理员令牌或创建管理员账号）"
            )
    raise ProblemError("UNAUTHORIZED", "管理员令牌无效或已过期")


def is_platform_admin(admin: AdminContext) -> bool:
    return admin.role == "platform_admin"


def require_platform_admin(admin: AdminContext = Depends(get_admin_context)) -> AdminContext:
    """仅 platform_admin（含破窗令牌）可通过；school_admin 返回 403。"""
    if not is_platform_admin(admin):
        raise ProblemError("FORBIDDEN", "仅平台管理员可执行该操作")
    return admin


def can_access_school(admin: AdminContext, school_id: uuid.UUID) -> bool:
    if admin.role == "platform_admin":
        return True
    return admin.school_id is not None and admin.school_id == school_id


def ensure_school_access(admin: AdminContext, school_id: uuid.UUID) -> None:
    """school_admin 仅可访问绑定学校，跨校返回 403（不泄露其他学校数据）。"""
    if not can_access_school(admin, school_id):
        raise ProblemError("FORBIDDEN", "无权访问其他学校的数据")


def resolve_school_scope(admin: AdminContext, requested: uuid.UUID | None) -> uuid.UUID | None:
    """列表/审计筛选的学校范围：platform_admin 取请求值；school_admin 强制本校（显式别校 403）。"""
    if admin.role == "platform_admin":
        return requested
    if admin.school_id is None:
        raise ProblemError("FORBIDDEN", "学校管理员账号未绑定学校")
    if requested is not None and requested != admin.school_id:
        raise ProblemError("FORBIDDEN", "无权访问其他学校的数据")
    return admin.school_id
