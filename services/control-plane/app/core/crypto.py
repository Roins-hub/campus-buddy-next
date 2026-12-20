"""敏感字段静态加密（AES-256-GCM）：绑定邮箱地址、管理员 TOTP 密钥等。

密钥来自 CAMPUS_CP_DATA_ENCRYPTION_KEY；未配置时由 email_hmac_secret 派生（生产建议单独配置随机长密钥）。
密文格式：v1:<urlsafe_base64(nonce12 + ciphertext)>；密钥变更或密文损坏时解密返回 None（fail closed）。
"""

from __future__ import annotations

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import settings

_PREFIX = "v1:"


def _key() -> bytes:
    material = settings.data_encryption_key or settings.email_hmac_secret
    return hashlib.sha256(f"campus-buddy-data:{material}".encode()).digest()


def encrypt_sensitive(plaintext: str) -> str:
    nonce = os.urandom(12)
    ciphertext = AESGCM(_key()).encrypt(nonce, plaintext.encode(), None)
    return _PREFIX + base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")


def decrypt_sensitive(token: str | None) -> str | None:
    if not token or not token.startswith(_PREFIX):
        return None
    try:
        raw = base64.urlsafe_b64decode(token[len(_PREFIX) :].encode("ascii"))
        if len(raw) < 13:
            return None
        nonce, ciphertext = raw[:12], raw[12:]
        return AESGCM(_key()).decrypt(nonce, ciphertext, None).decode("utf-8")
    except Exception:  # noqa: BLE001 - 任何解密失败都视为不可用，不泄露细节
        return None
