"""TOTP（RFC 6238，HMAC-SHA1 / 30 秒 / 6 位）纯标准库实现，用于管理员两步验证。"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

DEFAULT_STEP_SECONDS = 30
DEFAULT_DIGITS = 6


def generate_totp_secret() -> str:
    """生成 160 位随机密钥（base32，不含填充，兼容主流认证器）。"""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def _decode_secret(secret: str) -> bytes:
    normalized = secret.strip().replace(" ", "").upper()
    padded = normalized + "=" * ((8 - len(normalized) % 8) % 8)
    return base64.b32decode(padded)


def totp_code(
    secret: str,
    *,
    for_time: float | None = None,
    step: int = DEFAULT_STEP_SECONDS,
    digits: int = DEFAULT_DIGITS,
) -> str:
    counter = int((for_time if for_time is not None else time.time()) // step)
    digest = hmac.new(_decode_secret(secret), struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    binary = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{binary % (10**digits):0{digits}d}"


def verify_totp(
    secret: str,
    code: str,
    *,
    for_time: float | None = None,
    step: int = DEFAULT_STEP_SECONDS,
    digits: int = DEFAULT_DIGITS,
    window: int = 1,
) -> bool:
    normalized = "".join(ch for ch in code.strip() if ch.isdigit())
    if len(normalized) != digits:
        return False
    now = for_time if for_time is not None else time.time()
    for delta in range(-window, window + 1):
        candidate = totp_code(secret, for_time=now + delta * step, step=step, digits=digits)
        if hmac.compare_digest(candidate, normalized):
            return True
    return False


def build_otpauth_uri(
    secret: str,
    account_name: str,
    issuer: str,
    *,
    step: int = DEFAULT_STEP_SECONDS,
    digits: int = DEFAULT_DIGITS,
) -> str:
    label = quote(f"{issuer}:{account_name}", safe="")
    return (
        f"otpauth://totp/{label}?secret={secret}"
        f"&issuer={quote(issuer, safe='')}&algorithm=SHA1&digits={digits}&period={step}"
    )
