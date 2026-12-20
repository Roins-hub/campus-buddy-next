"""管理端账号认证（P1-F / P1-N）：账号密码登录、两步验证（TOTP）、密码找回与会话管理。

- 登录失败按用户名与 IP 做滑动窗口限流（默认 5 次/15 分钟锁定该用户名，20 次/15 分钟锁定该 IP）；
- 密码找回：向管理员绑定的邮箱发送一次性验证码（需配置 SMTP），重置成功后撤销该账号全部会话；
- 两步验证：TOTP（RFC 6238），密钥 AES-GCM 加密存储，启用后登录必须提供动态码。
"""

from __future__ import annotations

import hmac
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlmodel import Session, select

from app.api.v1.deps import AdminContext, get_admin_context
from app.core.config import settings
from app.core.crypto import decrypt_sensitive, encrypt_sensitive
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.ratelimit import (
    clear_events,
    client_ip,
    enforce_rate_limit,
    ensure_not_locked,
    record_event,
)
from app.core.security import (
    as_utc,
    hash_password,
    hmac_hex,
    mask_email,
    new_email_code,
    new_token,
    sha256_hex,
    utcnow,
    verify_password,
)
from app.core.totp import build_otpauth_uri, generate_totp_secret, verify_totp
from app.domains.admin.models import AdminPasswordReset, AdminSession, AdminUser
from app.domains.admin.schemas import (
    AdminLoginIn,
    AdminMessageOut,
    AdminMfaDisableIn,
    AdminMfaEnableIn,
    AdminMfaSetupIn,
    AdminMfaSetupOut,
    AdminMfaStatusOut,
    AdminPasswordForgotIn,
    AdminPasswordResetIn,
    AdminPrincipalOut,
    AdminSessionOut,
    AdminUserOut,
)
from app.domains.community import service as community_service
from app.domains.identity.email import send_admin_password_reset_code

router = APIRouter(prefix="/admin", tags=["Admin"])


def serialize_admin_user(admin: AdminUser) -> AdminUserOut:
    return AdminUserOut(
        id=admin.id,
        username=admin.username,
        role=admin.role,
        school_id=admin.school_id,
        display_name=admin.display_name,
        email_masked=mask_email(admin.email) if admin.email else None,
        mfa_enabled=bool(admin.totp_enabled),
        status=admin.status,
        created_at=admin.created_at,
        updated_at=admin.updated_at,
        last_login_at=admin.last_login_at,
    )


def _reset_code_hash(admin_id: uuid.UUID, code: str) -> str:
    return hmac_hex(settings.email_hmac_secret, f"admin-password-reset:{admin_id}:{code}")


def _require_session_admin(admin: AdminContext, session: Session) -> AdminUser:
    """MFA 管理仅允许管理员账号会话（破窗令牌无个人账号，不可绑定/关闭两步验证）。"""
    if admin.auth_kind != "session" or admin.session_id is None:
        raise ProblemError("FORBIDDEN", "该操作需要管理员账号会话登录（不支持破窗令牌）")
    try:
        admin_id = uuid.UUID(admin.actor_id)
    except ValueError as exc:
        raise ProblemError("UNAUTHORIZED", "管理员账号不可用") from exc
    row = session.get(AdminUser, admin_id)
    if row is None or row.status != "active":
        raise ProblemError("UNAUTHORIZED", "管理员账号不可用")
    return row


@router.post("/auth/login", response_model=AdminSessionOut, response_model_exclude_none=True)
def admin_login(
    payload: AdminLoginIn,
    request: Request,
    session: Session = Depends(get_session),
) -> AdminSessionOut:
    username = payload.username.strip().lower()
    ip = client_ip(request)
    user_bucket = f"admin_login_fail:user:{username}"
    ip_bucket = f"admin_login_fail:ip:{ip}"
    lock_seconds = max(1, settings.admin_login_lock_minutes) * 60
    ensure_not_locked(
        session,
        bucket=user_bucket,
        limit=settings.admin_login_max_failures,
        window_seconds=lock_seconds,
        message="登录失败次数过多，请稍后再试",
    )
    ensure_not_locked(
        session,
        bucket=ip_bucket,
        limit=settings.admin_login_ip_max_failures,
        window_seconds=lock_seconds,
        message="登录尝试过于频繁，请稍后再试",
    )

    admin = session.exec(select(AdminUser).where(AdminUser.username == username)).first()
    if admin is None or not verify_password(payload.password, admin.password_hash):
        record_event(session, user_bucket)
        record_event(session, ip_bucket)
        raise ProblemError("UNAUTHORIZED", "用户名或密码错误")
    if admin.status != "active":
        raise ProblemError("FORBIDDEN", "管理员账号已停用")
    if admin.totp_enabled:
        secret = decrypt_sensitive(admin.totp_secret_encrypted)
        if secret is None:
            raise ProblemError("INTERNAL", "两步验证配置异常，请联系平台管理员重置")
        totp_code = (payload.totp_code or "").strip()
        if not totp_code:
            raise ProblemError(
                "UNAUTHORIZED", "请输入两步验证动态码", details={"mfaRequired": True}
            )
        if not verify_totp(secret, totp_code):
            record_event(session, user_bucket)
            record_event(session, ip_bucket)
            raise ProblemError("UNAUTHORIZED", "两步验证动态码不正确")

    clear_events(session, user_bucket)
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
        detail={"role": admin.role, "mfa": bool(admin.totp_enabled)},
    )
    session.commit()
    session.refresh(admin)
    session.refresh(admin_session)
    return AdminSessionOut(
        token=token,
        expires_at=admin_session.expires_at,
        admin=serialize_admin_user(admin),
    )


@router.post(
    "/auth/password/forgot",
    status_code=202,
    response_model=AdminMessageOut,
    response_model_exclude_none=True,
)
def admin_password_forgot(
    payload: AdminPasswordForgotIn,
    request: Request,
    session: Session = Depends(get_session),
) -> AdminMessageOut:
    """发送密码重置验证码到管理员绑定邮箱；无论账号是否存在都返回同一提示（防枚举）。"""
    username = payload.username.strip().lower()
    ip = client_ip(request)
    enforce_rate_limit(
        session,
        bucket=f"admin_forgot:ip:{ip}",
        limit=settings.admin_forgot_hourly_limit_per_ip,
        window_seconds=3600,
        message="找回密码请求过于频繁，请稍后再试",
    )
    enforce_rate_limit(
        session,
        bucket=f"admin_forgot:user:{username}",
        limit=settings.admin_forgot_hourly_limit_per_user,
        window_seconds=3600,
        message="找回密码请求过于频繁，请稍后再试",
    )
    generic = "如果账号存在且已绑定邮箱，重置验证码已发送"
    admin = session.exec(select(AdminUser).where(AdminUser.username == username)).first()
    if admin is None or admin.status != "active" or not admin.email:
        return AdminMessageOut(message=generic)

    now = utcnow()
    latest = session.exec(
        select(AdminPasswordReset)
        .where(AdminPasswordReset.admin_id == admin.id)
        .order_by(AdminPasswordReset.created_at.desc())
    ).first()
    if latest is not None and settings.admin_forgot_cooldown_seconds > 0:
        elapsed = (now - as_utc(latest.created_at)).total_seconds()
        if elapsed < settings.admin_forgot_cooldown_seconds:
            retry_after = max(1, int(settings.admin_forgot_cooldown_seconds - elapsed) + 1)
            raise ProblemError(
                "RATE_LIMITED_API",
                "重置验证码发送过于频繁，请稍后再试",
                headers={"Retry-After": str(retry_after)},
            )

    old_rows = session.exec(
        select(AdminPasswordReset).where(
            AdminPasswordReset.admin_id == admin.id,
            AdminPasswordReset.consumed_at.is_(None),
        )
    ).all()
    for row in old_rows:
        row.consumed_at = now
        session.add(row)

    code = new_email_code()
    expires_in = settings.admin_reset_code_ttl_seconds
    session.add(
        AdminPasswordReset(
            admin_id=admin.id,
            code_hash=_reset_code_hash(admin.id, code),
            expires_at=now + timedelta(seconds=expires_in),
            created_at=now,
        )
    )
    try:
        send_admin_password_reset_code(email=admin.email, code=code, expires_in=expires_in)
    except ProblemError:
        session.rollback()
        raise
    community_service.write_audit(
        session,
        school_id=admin.school_id,
        actor_type="admin",
        actor_id=str(admin.id),
        action="admin.password.forgot",
        target=f"admin_user:{admin.username}",
        detail={"channel": "email"},
    )
    session.commit()
    return AdminMessageOut(message=generic)


@router.post(
    "/auth/password/reset",
    response_model=AdminMessageOut,
    response_model_exclude_none=True,
)
def admin_password_reset(
    payload: AdminPasswordResetIn,
    request: Request,
    session: Session = Depends(get_session),
) -> AdminMessageOut:
    username = payload.username.strip().lower()
    fail_bucket = f"admin_reset_fail:user:{username}"
    lock_seconds = max(1, settings.admin_reset_lock_minutes) * 60
    ensure_not_locked(
        session,
        bucket=fail_bucket,
        limit=settings.admin_reset_max_failures,
        window_seconds=lock_seconds,
        message="重置尝试次数过多，请稍后再试",
    )
    admin = session.exec(select(AdminUser).where(AdminUser.username == username)).first()
    if admin is None or admin.status != "active":
        record_event(session, fail_bucket)
        raise ProblemError("BAD_REQUEST", "验证码无效或已过期")

    now = utcnow()
    row = session.exec(
        select(AdminPasswordReset)
        .where(
            AdminPasswordReset.admin_id == admin.id,
            AdminPasswordReset.consumed_at.is_(None),
        )
        .order_by(AdminPasswordReset.created_at.desc())
    ).first()
    if row is None or as_utc(row.expires_at) <= now:
        if row is not None:
            row.consumed_at = now
            session.add(row)
            session.commit()
        raise ProblemError("BAD_REQUEST", "验证码无效或已过期")

    row.attempts = (row.attempts or 0) + 1
    if not hmac.compare_digest(
        row.code_hash, _reset_code_hash(admin.id, payload.code.strip())
    ):
        if row.attempts >= settings.admin_reset_max_attempts:
            row.consumed_at = now
        session.add(row)
        session.commit()
        record_event(session, fail_bucket)
        raise ProblemError("BAD_REQUEST", "验证码不正确")

    row.consumed_at = now
    session.add(row)
    admin.password_hash = hash_password(payload.new_password)
    admin.updated_at = now
    session.add(admin)
    active_sessions = session.exec(
        select(AdminSession).where(
            AdminSession.admin_id == admin.id,
            AdminSession.revoked_at.is_(None),
        )
    ).all()
    for admin_session in active_sessions:
        admin_session.revoked_at = now
        session.add(admin_session)
    community_service.write_audit(
        session,
        school_id=admin.school_id,
        actor_type="admin",
        actor_id=str(admin.id),
        action="admin.password.reset",
        target=f"admin_user:{admin.username}",
        detail={"sessionsRevoked": len(active_sessions)},
    )
    session.commit()
    clear_events(session, fail_bucket)
    return AdminMessageOut(message="密码已重置，请使用新密码登录")


@router.post(
    "/auth/mfa/setup",
    response_model=AdminMfaSetupOut,
    response_model_exclude_none=True,
)
def admin_mfa_setup(
    payload: AdminMfaSetupIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AdminMfaSetupOut:
    row = _require_session_admin(admin, session)
    if not verify_password(payload.password, row.password_hash):
        raise ProblemError("UNAUTHORIZED", "密码不正确")
    if row.totp_enabled:
        raise ProblemError("CONFLICT", "两步验证已启用，请先关闭后再重新绑定")
    secret = generate_totp_secret()
    row.totp_secret_encrypted = encrypt_sensitive(secret)
    row.totp_enabled = False
    row.totp_confirmed_at = None
    row.updated_at = utcnow()
    session.add(row)
    community_service.write_audit(
        session,
        school_id=row.school_id,
        actor_type="admin",
        actor_id=str(row.id),
        action="admin.mfa.setup",
        target=f"admin_user:{row.username}",
        detail={},
    )
    session.commit()
    issuer = settings.admin_mfa_issuer
    return AdminMfaSetupOut(
        secret=secret,
        otpauth_uri=build_otpauth_uri(secret, row.username, issuer),
        issuer=issuer,
        account_name=row.username,
    )


@router.post("/auth/mfa/enable", response_model=AdminMfaStatusOut)
def admin_mfa_enable(
    payload: AdminMfaEnableIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AdminMfaStatusOut:
    row = _require_session_admin(admin, session)
    if row.totp_enabled:
        raise ProblemError("CONFLICT", "两步验证已启用")
    secret = decrypt_sensitive(row.totp_secret_encrypted)
    if not secret:
        raise ProblemError("BAD_REQUEST", "请先获取两步验证密钥")
    if not verify_totp(secret, payload.code):
        raise ProblemError("BAD_REQUEST", "动态验证码不正确")
    now = utcnow()
    row.totp_enabled = True
    row.totp_confirmed_at = now
    row.updated_at = now
    session.add(row)
    community_service.write_audit(
        session,
        school_id=row.school_id,
        actor_type="admin",
        actor_id=str(row.id),
        action="admin.mfa.enable",
        target=f"admin_user:{row.username}",
        detail={},
    )
    session.commit()
    return AdminMfaStatusOut(enabled=True)


@router.post("/auth/mfa/disable", response_model=AdminMfaStatusOut)
def admin_mfa_disable(
    payload: AdminMfaDisableIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AdminMfaStatusOut:
    row = _require_session_admin(admin, session)
    if not row.totp_enabled and not row.totp_secret_encrypted:
        raise ProblemError("CONFLICT", "两步验证未启用")
    if not verify_password(payload.password, row.password_hash):
        raise ProblemError("UNAUTHORIZED", "密码不正确")
    if row.totp_enabled:
        secret = decrypt_sensitive(row.totp_secret_encrypted)
        if not secret or not verify_totp(secret, payload.code):
            raise ProblemError("BAD_REQUEST", "动态验证码不正确")
    row.totp_enabled = False
    row.totp_secret_encrypted = None
    row.totp_confirmed_at = None
    row.updated_at = utcnow()
    session.add(row)
    community_service.write_audit(
        session,
        school_id=row.school_id,
        actor_type="admin",
        actor_id=str(row.id),
        action="admin.mfa.disable",
        target=f"admin_user:{row.username}",
        detail={},
    )
    session.commit()
    return AdminMfaStatusOut(enabled=False)


@router.get("/auth/me", response_model=AdminPrincipalOut, response_model_exclude_none=True)
def admin_me(
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AdminPrincipalOut:
    mfa_enabled: bool | None = None
    if admin.auth_kind == "session":
        try:
            row = session.get(AdminUser, uuid.UUID(admin.actor_id))
        except ValueError:
            row = None
        mfa_enabled = bool(row.totp_enabled) if row is not None else False
    return AdminPrincipalOut(
        actor_id=admin.actor_id,
        actor_type=admin.actor_type,
        role=admin.role,
        auth_kind=admin.auth_kind,
        school_id=admin.school_id,
        display_name=admin.display_name,
        username=admin.username,
        mfa_enabled=mfa_enabled,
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
