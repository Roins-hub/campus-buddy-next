"""认证相关的纯函数：哈希、JWT、Ed25519 验签、邮箱掩码。"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import re
import secrets
from datetime import UTC, datetime
from typing import Any

import jwt
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from app.core.config import settings

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def utcnow() -> datetime:
    return datetime.now(UTC)


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def hmac_hex(secret: str, value: str) -> str:
    return hmac.new(secret.encode("utf-8"), value.encode("utf-8"), hashlib.sha256).hexdigest()


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


PBKDF2_ITERATIONS = 120_000
_PBKDF2_SCHEME = "pbkdf2_sha256"


def hash_password(password: str, *, iterations: int = PBKDF2_ITERATIONS) -> str:
    """管理员密码哈希：PBKDF2-HMAC-SHA256 加随机盐，格式 pbkdf2_sha256$iter$salt_b64$hash_b64。"""
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
    digest_b64 = base64.urlsafe_b64encode(digest).decode("ascii")
    return f"{_PBKDF2_SCHEME}${iterations}${salt_b64}${digest_b64}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        scheme, iterations_raw, salt_b64, digest_b64 = encoded.split("$")
        if scheme != _PBKDF2_SCHEME:
            return False
        iterations = int(iterations_raw)
        if iterations < 10_000 or iterations > 2_000_000:
            return False
        salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
        expected = base64.urlsafe_b64decode(digest_b64.encode("ascii"))
    except (ValueError, binascii.Error):
        return False
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(digest, expected)


def new_email_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def normalize_email(email: str) -> str:
    return email.strip().lower()


def is_valid_email(email: str) -> bool:
    return bool(EMAIL_RE.match(email))


def mask_email(email: str) -> str:
    local, sep, domain = normalize_email(email).partition("@")
    if not sep or not domain:
        return "***"
    prefix = local[0] if local else "*"
    return f"{prefix}***@{domain}"


def email_subject_hash(email: str) -> str:
    """邮箱只存 HMAC 摘要用于检索，不存明文。"""
    return hmac_hex(settings.email_hmac_secret, normalize_email(email))


def code_hash(email_hash: str, purpose: str, code: str) -> str:
    return hmac_hex(settings.email_hmac_secret, f"email-code:{purpose}:{email_hash}:{code}")


def is_valid_ed25519_public_key(public_key_b64: str) -> bool:
    """publicKey 约定为 base64 编码的 32 字节 Ed25519 原始公钥。"""
    try:
        raw = base64.b64decode(public_key_b64, validate=True)
        if len(raw) != 32:
            return False
        Ed25519PublicKey.from_public_bytes(raw)
        return True
    except Exception:  # noqa: BLE001 - 任何解析失败都视为非法公钥
        return False


def verify_ed25519(public_key_b64: str, message: str, signature_b64: str) -> bool:
    try:
        raw = base64.b64decode(public_key_b64, validate=True)
        signature = base64.b64decode(signature_b64, validate=True)
        public_key = Ed25519PublicKey.from_public_bytes(raw)
        public_key.verify(signature, message.encode("utf-8"))
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def create_access_token(*, user_id: str, session_id: str, device_id: str) -> str:
    now = utcnow()
    claims: dict[str, Any] = {
        "sub": user_id,
        "sid": session_id,
        "did": device_id,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int(now.timestamp()) + settings.access_token_ttl_seconds,
    }
    return jwt.encode(claims, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any] | None:
    try:
        return jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "sid", "did", "exp"]},
        )
    except jwt.PyJWTError:
        return None
