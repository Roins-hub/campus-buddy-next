"""账号与设备接口：设备优先账号、邮箱可选绑定/登录、令牌轮换与撤销。"""

from __future__ import annotations

import hmac
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.api.v1.deps import AuthContext, get_auth_context
from app.core.config import settings
from app.core.crypto import encrypt_sensitive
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
    code_hash,
    create_access_token,
    email_subject_hash,
    is_valid_ed25519_public_key,
    mask_email,
    new_email_code,
    new_token,
    normalize_email,
    sha256_hex,
    utcnow,
    verify_ed25519,
)
from app.domains.binding.models import CampusBinding
from app.domains.identity.email import send_email_code
from app.domains.identity.models import (
    AppUser,
    AuthSession,
    Device,
    DeviceChallenge,
    EmailCode,
    UserIdentity,
)
from app.domains.identity.schemas import (
    CurrentUser,
    DeviceChallengeRequest,
    DeviceChallengeResponse,
    DeviceRegisterRequest,
    DeviceRegisterResponse,
    DeviceTokenRequest,
    EmailCodeRequest,
    EmailCodeResponse,
    EmailVerifyRequest,
    EmailVerifyResponse,
    RefreshRequest,
    TokenPair,
)

router = APIRouter(prefix="/auth", tags=["Auth"])


def _token_pair_for(user_id: uuid.UUID, session_id: uuid.UUID, device_id: uuid.UUID, refresh_token: str) -> TokenPair:
    access = create_access_token(user_id=str(user_id), session_id=str(session_id), device_id=str(device_id))
    return TokenPair(
        access_token=access,
        refresh_token=refresh_token,
        expires_in=settings.access_token_ttl_seconds,
        token_type="Bearer",
    )


def _create_session_tokens(session: Session, user: AppUser, device: Device) -> tuple[AuthSession, TokenPair]:
    now = utcnow()
    refresh_token = new_token(48)
    auth_session = AuthSession(
        user_id=user.id,
        device_id=device.id,
        refresh_token_hash=sha256_hex(refresh_token),
        refresh_expires_at=now + timedelta(days=settings.refresh_token_ttl_days),
        created_at=now,
        last_used_at=now,
    )
    session.add(auth_session)
    session.flush()
    return auth_session, _token_pair_for(user.id, auth_session.id, device.id, refresh_token)


@router.post("/device/register", status_code=201, response_model=DeviceRegisterResponse)
def register_device(
    payload: DeviceRegisterRequest,
    request: Request,
    session: Session = Depends(get_session),
) -> DeviceRegisterResponse:
    enforce_rate_limit(
        session,
        bucket=f"device_register:ip:{client_ip(request)}",
        limit=settings.device_register_hourly_limit_per_ip,
        window_seconds=3600,
        message="设备注册过于频繁，请稍后再试",
    )
    if not is_valid_ed25519_public_key(payload.public_key):
        raise ProblemError("BAD_REQUEST", "publicKey 必须是 base64 编码的 32 字节 Ed25519 公钥")
    existing = session.exec(select(Device).where(Device.public_key == payload.public_key)).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "该设备公钥已注册")

    now = utcnow()
    user = AppUser(status="active", created_at=now)
    session.add(user)
    session.flush()

    registration_token = new_token(24)
    device = Device(
        user_id=user.id,
        name=payload.device_name,
        platform=payload.platform,
        arch=payload.arch,
        public_key=payload.public_key,
        app_version=payload.app_version,
        status="active",
        registration_token_hash=sha256_hex(registration_token),
        registration_expires_at=now + timedelta(minutes=15),
        created_at=now,
    )
    session.add(device)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise ProblemError("CONFLICT", "该设备公钥已注册") from exc
    session.refresh(device)
    return DeviceRegisterResponse(
        device_id=device.id,
        registration_token=registration_token,
        expires_at=device.registration_expires_at,
    )


@router.post("/device/challenge", response_model=DeviceChallengeResponse)
def create_device_challenge(
    payload: DeviceChallengeRequest,
    session: Session = Depends(get_session),
) -> DeviceChallengeResponse:
    device = session.get(Device, payload.device_id)
    if device is None or device.status != "active":
        raise ProblemError("NOT_FOUND", "设备不存在或已撤销")
    now = utcnow()
    challenge = new_token(32)
    expires_at = now + timedelta(seconds=settings.device_challenge_ttl_seconds)
    session.add(
        DeviceChallenge(
            device_id=device.id,
            challenge_hash=sha256_hex(challenge),
            expires_at=expires_at,
            created_at=now,
        )
    )
    session.commit()
    return DeviceChallengeResponse(challenge=challenge, expires_at=expires_at)


@router.post("/device/token", response_model=TokenPair)
def create_device_token(
    payload: DeviceTokenRequest,
    session: Session = Depends(get_session),
) -> TokenPair:
    now = utcnow()
    device = session.get(Device, payload.device_id)
    if device is None or device.status != "active":
        raise ProblemError("UNAUTHORIZED", "设备不存在或已撤销")

    challenge_row = session.exec(
        select(DeviceChallenge).where(
            DeviceChallenge.device_id == device.id,
            DeviceChallenge.challenge_hash == sha256_hex(payload.challenge),
            DeviceChallenge.used_at.is_(None),
            DeviceChallenge.expires_at > now,
        )
    ).first()
    if challenge_row is None:
        raise ProblemError("UNAUTHORIZED", "挑战无效或已过期")

    if not verify_ed25519(device.public_key, payload.challenge, payload.signature):
        raise ProblemError("UNAUTHORIZED", "设备签名校验失败")

    user = session.get(AppUser, device.user_id)
    if user is None or user.status != "active":
        raise ProblemError("UNAUTHORIZED", "账号不可用")

    challenge_row.used_at = now
    session.add(challenge_row)

    _, tokens = _create_session_tokens(session, user, device)
    device.last_seen_at = now
    session.add(device)
    session.commit()
    return tokens


@router.post("/refresh", response_model=TokenPair)
def refresh_token(
    payload: RefreshRequest,
    session: Session = Depends(get_session),
) -> TokenPair:
    now = utcnow()
    device = session.get(Device, payload.device_id)
    if device is None or device.status != "active":
        raise ProblemError("UNAUTHORIZED", "设备不存在或已撤销")

    canonical = f"refresh:{payload.device_id}:{payload.refresh_token}"
    if not verify_ed25519(device.public_key, canonical, payload.signature):
        raise ProblemError("UNAUTHORIZED", "设备签名校验失败")

    auth_session = session.exec(
        select(AuthSession).where(
            AuthSession.refresh_token_hash == sha256_hex(payload.refresh_token),
            AuthSession.device_id == device.id,
            AuthSession.revoked_at.is_(None),
        )
    ).first()
    if auth_session is None or as_utc(auth_session.refresh_expires_at) <= now:
        raise ProblemError("UNAUTHORIZED", "刷新令牌无效或已过期")

    user = session.get(AppUser, auth_session.user_id)
    if user is None or user.status != "active":
        raise ProblemError("UNAUTHORIZED", "账号不可用")

    new_refresh = new_token(48)
    auth_session.refresh_token_hash = sha256_hex(new_refresh)
    auth_session.refresh_expires_at = now + timedelta(days=settings.refresh_token_ttl_days)
    auth_session.last_used_at = now
    session.add(auth_session)
    device.last_seen_at = now
    session.add(device)
    session.commit()
    return _token_pair_for(user.id, auth_session.id, device.id, new_refresh)


@router.post("/logout", status_code=204)
def logout(
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> Response:
    ctx.session.revoked_at = utcnow()
    session.add(ctx.session)
    session.commit()
    return Response(status_code=204)


@router.post("/email/code", status_code=202, response_model=EmailCodeResponse)
def request_email_code(
    payload: EmailCodeRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> EmailCodeResponse:
    email_hash = email_subject_hash(payload.email)
    now = utcnow()

    latest = session.exec(
        select(EmailCode)
        .where(EmailCode.email_hash == email_hash, EmailCode.purpose == payload.purpose)
        .order_by(EmailCode.created_at.desc())
    ).first()
    if latest is not None and settings.email_code_cooldown_seconds > 0:
        elapsed = (now - as_utc(latest.created_at)).total_seconds()
        if elapsed < settings.email_code_cooldown_seconds:
            retry_after = max(1, int(settings.email_code_cooldown_seconds - elapsed) + 1)
            raise ProblemError(
                "RATE_LIMITED_API",
                "验证码发送过于频繁，请稍后再试",
                headers={"Retry-After": str(retry_after)},
            )

    # 滑动窗口限流：同 IP / 同账号 / 同邮箱每小时发送上限（不泄露邮箱是否已注册）
    enforce_rate_limit(
        session,
        bucket=f"email_code:ip:{client_ip(request)}",
        limit=settings.email_code_hourly_limit_per_ip,
        window_seconds=3600,
        message="验证码请求过于频繁，请稍后再试",
    )
    enforce_rate_limit(
        session,
        bucket=f"email_code:user:{ctx.user.id}",
        limit=settings.email_code_hourly_limit_per_user,
        window_seconds=3600,
        message="验证码请求过于频繁，请稍后再试",
    )
    enforce_rate_limit(
        session,
        bucket=f"email_code:email:{email_hash}",
        limit=settings.email_code_hourly_limit_per_email,
        window_seconds=3600,
        message="验证码请求过于频繁，请稍后再试",
    )

    if payload.purpose == "bind_email":
        if ctx.user.email_hash is not None and ctx.user.email_hash != email_hash:
            raise ProblemError("CONFLICT", "当前账号已绑定其他邮箱")
        holder = session.exec(select(AppUser).where(AppUser.email_hash == email_hash)).first()
        if holder is not None and holder.id != ctx.user.id:
            raise ProblemError("CONFLICT", "该邮箱已被其他账号绑定")

    # 同邮箱同用途的旧验证码立即失效
    old_codes = session.exec(
        select(EmailCode).where(
            EmailCode.email_hash == email_hash,
            EmailCode.purpose == payload.purpose,
            EmailCode.consumed_at.is_(None),
        )
    ).all()
    for row in old_codes:
        row.consumed_at = now
        session.add(row)

    code = new_email_code()
    expires_in = settings.email_code_ttl_seconds
    session.add(
        EmailCode(
            email_hash=email_hash,
            purpose=payload.purpose,
            code_hash=code_hash(email_hash, payload.purpose, code),
            expires_at=now + timedelta(seconds=expires_in),
            created_at=now,
        )
    )
    send_email_code(email=payload.email, code=code, purpose=payload.purpose, expires_in=expires_in)
    session.commit()
    return EmailCodeResponse(expires_in=expires_in)


@router.post("/email/verify", response_model=EmailVerifyResponse, response_model_exclude_none=True)
def verify_email_code(
    payload: EmailVerifyRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> EmailVerifyResponse:
    email_hash = email_subject_hash(payload.email)
    now = utcnow()
    fail_bucket = f"email_verify_fail:email:{email_hash}"
    lock_seconds = max(1, settings.email_verify_lock_minutes) * 60
    ensure_not_locked(
        session,
        bucket=fail_bucket,
        limit=settings.email_verify_max_failures,
        window_seconds=lock_seconds,
        message="验证码错误次数过多，请稍后再试",
    )
    enforce_rate_limit(
        session,
        bucket=f"email_verify:ip:{client_ip(request)}",
        limit=60,
        window_seconds=3600,
        message="验证码校验过于频繁，请稍后再试",
    )

    row = session.exec(
        select(EmailCode)
        .where(
            EmailCode.email_hash == email_hash,
            EmailCode.purpose == payload.purpose,
            EmailCode.consumed_at.is_(None),
        )
        .order_by(EmailCode.created_at.desc())
    ).first()
    if row is None or as_utc(row.expires_at) <= now:
        if row is not None:
            row.consumed_at = now
            session.add(row)
            session.commit()
        raise ProblemError("BAD_REQUEST", "验证码无效或已过期")

    row.attempts = (row.attempts or 0) + 1
    if not hmac.compare_digest(row.code_hash, code_hash(email_hash, payload.purpose, payload.code)):
        if row.attempts >= settings.email_code_max_attempts:
            row.consumed_at = now
        session.add(row)
        session.commit()
        record_event(session, fail_bucket)
        raise ProblemError("BAD_REQUEST", "验证码不正确")
    row.consumed_at = now
    session.add(row)

    user = ctx.user
    masked = mask_email(payload.email)
    email_encrypted = encrypt_sensitive(normalize_email(payload.email))

    if payload.purpose == "bind_email":
        holder = session.exec(select(AppUser).where(AppUser.email_hash == email_hash)).first()
        if holder is not None and holder.id != user.id:
            session.rollback()
            raise ProblemError("CONFLICT", "该邮箱已被其他账号绑定")
        if user.email_hash is None:
            user.email_hash = email_hash
            user.email_masked = masked
            user.email_encrypted = email_encrypted
            session.add(user)
            session.add(
                UserIdentity(user_id=user.id, provider="email", subject_hash=email_hash, created_at=now)
            )
        elif user.email_hash != email_hash:
            session.rollback()
            raise ProblemError("CONFLICT", "当前账号已绑定其他邮箱")
        else:
            user.email_encrypted = email_encrypted
            session.add(user)
        session.commit()
        clear_events(session, fail_bucket)
        return EmailVerifyResponse(user_id=user.id, email_masked=user.email_masked or masked)

    # purpose == login：把当前设备登录到邮箱对应账号（首次使用则绑定到当前账号）
    target = session.exec(select(AppUser).where(AppUser.email_hash == email_hash)).first()
    if target is None:
        if user.email_hash is None:
            user.email_hash = email_hash
            user.email_masked = masked
            user.email_encrypted = email_encrypted
            session.add(user)
            session.add(
                UserIdentity(user_id=user.id, provider="email", subject_hash=email_hash, created_at=now)
            )
        elif user.email_hash != email_hash:
            session.rollback()
            raise ProblemError("CONFLICT", "当前账号已绑定其他邮箱")
        target = user
        ctx.session.revoked_at = now
        session.add(ctx.session)
    elif target.id != user.id:
        target.email_encrypted = email_encrypted
        session.add(target)
        # 当前设备从匿名账号切到目标账号：迁移设备与绑定，撤销旧账号会话
        device = ctx.device
        previous_user_id = user.id
        device.user_id = target.id
        session.add(device)
        bindings = session.exec(
            select(CampusBinding).where(
                CampusBinding.device_id == device.id, CampusBinding.user_id == previous_user_id
            )
        ).all()
        for binding in bindings:
            binding.user_id = target.id
            session.add(binding)
        old_sessions = session.exec(
            select(AuthSession).where(
                (AuthSession.user_id == previous_user_id) | (AuthSession.id == ctx.session.id)
            )
        ).all()
        for old_session in old_sessions:
            if old_session.revoked_at is None:
                old_session.revoked_at = now
                session.add(old_session)
        user.status = "merged"
        session.add(user)
    else:
        target.email_encrypted = email_encrypted
        session.add(target)
        ctx.session.revoked_at = now
        session.add(ctx.session)

    _, tokens = _create_session_tokens(session, target, ctx.device)
    session.commit()
    clear_events(session, fail_bucket)
    return EmailVerifyResponse(
        user_id=target.id,
        email_masked=target.email_masked or masked,
        tokens=tokens,
    )


@router.get("/me", response_model=CurrentUser, response_model_exclude_none=True)
def get_current_user(ctx: AuthContext = Depends(get_auth_context)) -> CurrentUser:
    return CurrentUser(user_id=ctx.user.id, email_masked=ctx.user.email_masked, created_at=ctx.user.created_at)
