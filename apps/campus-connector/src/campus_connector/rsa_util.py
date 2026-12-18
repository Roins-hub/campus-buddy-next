"""纯标准库 RSA 公钥解析与 PKCS#1 v1.5 加密（用于正方 v9 登录页密码加密，零第三方依赖）。

支持：
- 正方 v9 `login_getPublicKey.html` 返回的 `{modulus, exponent}`（base64 或 hex）；
- 登录页内联 PEM `-----BEGIN PUBLIC KEY-----`（SubjectPublicKeyInfo DER 最小解析）；
- 页面内联 `modulus/exponent` JSON 字段。

只做加密，不做解密；不记录、不返回明文或密文以外的任何凭据信息。
"""

from __future__ import annotations

import base64
import binascii
import random
import re

PEM_RE = re.compile(
    r"-----BEGIN PUBLIC KEY-----\s*(?P<body>[A-Za-z0-9+/=\s]+?)\s*-----END PUBLIC KEY-----"
)
MIN_MODULUS_BITS = 512


class RsaKeyError(ValueError):
    """公钥无法解析或强度不足。"""


def _decode_bytes(raw: str) -> bytes:
    text = raw.strip()
    if not text:
        return b""
    # 先按 base64（标准/URL 安全）解码，再尝试十六进制
    padded = text + "=" * (-len(text) % 4)
    for decoder in (base64.b64decode, base64.urlsafe_b64decode):
        try:
            data = decoder(padded)
            if data:
                return data
        except (binascii.Error, ValueError):
            pass
    try:
        return bytes.fromhex(text)
    except ValueError as exc:
        raise RsaKeyError("公钥参数不是合法的 base64/hex") from exc


def build_public_key(modulus: str, exponent: str) -> tuple[int, int]:
    n_bytes = _decode_bytes(modulus)
    e_bytes = _decode_bytes(exponent) if exponent.strip() else (65537).to_bytes(3, "big")
    n = int.from_bytes(n_bytes, "big")
    e = int.from_bytes(e_bytes, "big")
    if n.bit_length() < MIN_MODULUS_BITS:
        raise RsaKeyError("RSA 模数长度不足")
    if e < 3 or e % 2 == 0:
        raise RsaKeyError("RSA 公钥指数不合法")
    return n, e


def _read_tlv(data: bytes, offset: int) -> tuple[int, bytes, int]:
    if offset >= len(data):
        raise RsaKeyError("DER 数据不完整")
    tag = data[offset]
    offset += 1
    if offset >= len(data):
        raise RsaKeyError("DER 数据不完整")
    length = data[offset]
    offset += 1
    if length & 0x80:
        count = length & 0x7F
        if count == 0 or offset + count > len(data):
            raise RsaKeyError("DER 长度字段不合法")
        length = int.from_bytes(data[offset : offset + count], "big")
        offset += count
    end = offset + length
    if end > len(data):
        raise RsaKeyError("DER 数据越界")
    return tag, data[offset:end], end


def parse_pem_public_key(pem: str) -> tuple[int, int]:
    match = PEM_RE.search(pem)
    if not match:
        raise RsaKeyError("未找到 PEM 公钥")
    der = _decode_bytes(match.group("body"))
    tag, outer, _ = _read_tlv(der, 0)
    if tag != 0x30:
        raise RsaKeyError("公钥不是 SubjectPublicKeyInfo")
    alg_tag, alg_value, idx = _read_tlv(outer, 0)
    bit_tag, bit_value, _ = _read_tlv(outer, idx)
    if alg_tag != 0x30 or bit_tag != 0x03 or not bit_value:
        raise RsaKeyError("公钥结构不正确")
    if not alg_value.startswith(b"\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01"):
        raise RsaKeyError("仅支持 RSA 公钥")
    if bit_value[0] != 0 or len(bit_value) < 2:
        raise RsaKeyError("公钥位串不合法")
    seq_tag, seq_value, _ = _read_tlv(bit_value, 1)
    if seq_tag != 0x30:
        raise RsaKeyError("公钥整数序列不合法")
    n_tag, n_value, next_idx = _read_tlv(seq_value, 0)
    e_tag, e_value, _ = _read_tlv(seq_value, next_idx)
    if n_tag != 0x02 or e_tag != 0x02:
        raise RsaKeyError("公钥参数类型不合法")
    n = int.from_bytes(n_value, "big")
    e = int.from_bytes(e_value, "big")
    if n.bit_length() < MIN_MODULUS_BITS or e < 3 or e % 2 == 0:
        raise RsaKeyError("RSA 公钥参数不合法")
    return n, e


def encrypt_pkcs1_v15(message: bytes, n: int, e: int) -> bytes:
    """RSA PKCS#1 v1.5 加密（type 2，随机非零填充）。"""
    size = (n.bit_length() + 7) // 8
    if len(message) > size - 11:
        raise RsaKeyError("待加密内容过长")
    padding_len = size - len(message) - 3
    rng = random.SystemRandom()
    padding = bytes(rng.randrange(1, 256) for _ in range(padding_len))
    encoded = b"\x00\x02" + padding + b"\x00" + message
    cipher = pow(int.from_bytes(encoded, "big"), e, n)
    return cipher.to_bytes(size, "big")


def encrypt_password_base64(password: str, n: int, e: int) -> str:
    return base64.b64encode(encrypt_pkcs1_v15(password.encode("utf-8"), n, e)).decode("ascii")
