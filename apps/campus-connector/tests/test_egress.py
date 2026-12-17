"""出站域名白名单与 DNS/IP 限制。"""

from __future__ import annotations

import pytest

from campus_connector.egress import check_egress, resolve_public_ips
from campus_connector.errors import ConnectorError

ALLOWLIST = ["ids.example.edu.cn", "jw.example.edu.cn"]


def test_check_egress_allows_exact_host() -> None:
    assert check_egress("https://ids.example.edu.cn/authserver", ALLOWLIST) == "ids.example.edu.cn"
    assert check_egress("https://JW.EXAMPLE.EDU.CN/x", ALLOWLIST) == "jw.example.edu.cn"


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example.com/x",
        "https://ids.example.edu.cn.evil.com/x",
        "https://evil-ids.example.edu.cn/x",
        "https://ids.example.edu.cn@evil.com/x",
        "https://user:pass@ids.example.edu.cn/x",
        "file:///etc/passwd",
        "ftp://ids.example.edu.cn/x",
    ],
)
def test_check_egress_rejects(url: str) -> None:
    with pytest.raises(ConnectorError) as excinfo:
        check_egress(url, ALLOWLIST)
    assert excinfo.value.kind == "NOT_CONFIGURED"


def test_resolve_public_ips_rejects_loopback() -> None:
    with pytest.raises(ConnectorError) as excinfo:
        resolve_public_ips("localhost")
    assert excinfo.value.kind == "NOT_CONFIGURED"
