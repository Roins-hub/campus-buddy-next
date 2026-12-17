"""出站域名白名单与 DNS/IP 校验（防止请求到非授权域名或内网地址）。"""

from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse

from .errors import ConnectorError


def check_egress(url: str, allowlist: list[str]) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        raise ConnectorError("NOT_CONFIGURED", "出站 URL 协议不允许（仅支持 http/https）")
    if parsed.username or parsed.password:
        raise ConnectorError("NOT_CONFIGURED", "出站 URL 不允许包含凭据")
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        raise ConnectorError("NOT_CONFIGURED", "出站 URL 缺少主机名")
    allowed = {item.lower().rstrip(".") for item in allowlist}
    if host not in allowed:
        raise ConnectorError("NOT_CONFIGURED", "出站域名不在白名单内")
    return host


def resolve_public_ips(host: str) -> list[str]:
    """解析域名并要求全部为公网地址；解析到内网/回环/保留地址时拒绝。"""
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ConnectorError("UPSTREAM_DOWN", "无法解析学校系统域名") from exc
    ips = sorted({str(info[4][0]) for info in infos})
    if not ips:
        raise ConnectorError("UPSTREAM_DOWN", "无法解析学校系统域名")
    for raw in ips:
        address = ipaddress.ip_address(raw)
        if (
            address.is_private
            or address.is_loopback
            or address.is_link_local
            or address.is_reserved
            or address.is_multicast
        ):
            raise ConnectorError("NOT_CONFIGURED", "出站域名解析到受限地址，已拒绝")
    return ips
