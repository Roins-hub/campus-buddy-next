"""v1 路由公共依赖：认证上下文、学校租户上下文、管理员认证与幂等键校验。"""

from __future__ import annotations

import hmac
import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, Request
from sqlmodel import Session

from app.core.config import settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import as_utc, decode_access_token, utcnow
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


def get_admin_context(request: Request) -> AdminContext:
    """管理端 Bearer token 认证（CAMPUS_CP_ADMIN_TOKEN，仅 local/dev/test 启用）。"""
    if settings.environment.lower() not in ADMIN_ENABLED_ENVIRONMENTS or not settings.admin_token:
        raise ProblemError("FORBIDDEN", "管理端未启用（需在本地/测试环境配置管理员令牌）")
    header = request.headers.get("Authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise ProblemError("UNAUTHORIZED", "缺少管理员令牌")
    if not hmac.compare_digest(token.strip(), settings.admin_token):
        raise ProblemError("UNAUTHORIZED", "管理员令牌无效")
    return AdminContext(actor_id="admin")
