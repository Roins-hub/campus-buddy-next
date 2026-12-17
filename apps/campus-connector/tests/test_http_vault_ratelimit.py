"""传输层重定向规则、限速、内存 Cookie 与凭据存储。"""

from __future__ import annotations

import pytest

from campus_connector.audit import AuditLog
from campus_connector.errors import ConnectorError
from campus_connector.http_client import FixtureRoute, FixtureTransport, HttpClient
from campus_connector.ratelimit import RateLimiter
from campus_connector.vault import CookieJar, InMemorySecretStore


def test_rate_limiter_enforces_min_interval() -> None:
    now = [0.0]
    sleeps: list[float] = []

    def clock() -> float:
        return now[0]

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    limiter = RateLimiter(1.0, clock=clock, sleep=sleep)
    limiter.wait()
    assert sleeps == []
    now[0] += 0.4
    limiter.wait()
    assert sleeps and abs(sleeps[0] - 0.6) < 1e-6


def test_cookie_jar_parses_and_clears() -> None:
    jar = CookieJar()
    jar.update_from_headers({"Set-Cookie": "A=1; Path=/; HttpOnly"})
    jar.update_from_headers({"set-cookie": "B=2; Path=/\nC=3; Path=/"})
    assert jar.header_value() == "A=1; B=2; C=3"
    jar.clear()
    assert len(jar) == 0 and jar.header_value() is None


def test_secret_store_roundtrip() -> None:
    store = InMemorySecretStore()
    assert store.get_secret("k") is None
    store.set_secret("k", "v")
    assert store.get_secret("k") == "v"
    store.delete_secret("k")
    assert store.get_secret("k") is None


def test_http_client_converts_post_302_to_get_and_drops_body() -> None:
    routes = [
        FixtureRoute(
            method="POST",
            url="https://ids.example.edu.cn/login",
            status=302,
            headers={"Location": "https://jw.example.edu.cn/after"},
        ),
        FixtureRoute(
            method="GET",
            url="https://jw.example.edu.cn/after",
            status=200,
            headers={"Set-Cookie": "S=ok; Path=/"},
            body="done",
        ),
    ]
    transport = FixtureTransport(routes)
    client = HttpClient(
        transport,
        ["ids.example.edu.cn", "jw.example.edu.cn"],
        CookieJar(),
        RateLimiter(10_000),
        AuditLog(),
    )
    response = client.request(
        "POST",
        "https://ids.example.edu.cn/login",
        data={"username": "u", "password": "secret-value"},
    )
    assert response.status == 200
    assert transport.calls == [
        ("POST", "https://ids.example.edu.cn/login"),
        ("GET", "https://jw.example.edu.cn/after"),
    ]
    assert client.cookie_jar.header_value() == "S=ok"


def test_http_client_rejects_redirect_to_non_allowlisted_host() -> None:
    routes = [
        FixtureRoute(
            method="GET",
            url="https://ids.example.edu.cn/start",
            status=302,
            headers={"Location": "https://evil.example.com/steal"},
        )
    ]
    transport = FixtureTransport(routes)
    client = HttpClient(
        transport,
        ["ids.example.edu.cn"],
        CookieJar(),
        RateLimiter(10_000),
        AuditLog(),
    )
    with pytest.raises(ConnectorError) as excinfo:
        client.request("GET", "https://ids.example.edu.cn/start")
    assert excinfo.value.kind == "NOT_CONFIGURED"
    assert transport.calls == [("GET", "https://ids.example.edu.cn/start")]


def test_http_client_maps_429_and_timeout() -> None:
    audit = AuditLog()
    limited = HttpClient(
        FixtureTransport(
            [
                FixtureRoute(
                    method="GET",
                    url="https://jw.example.edu.cn/limited",
                    status=429,
                )
            ]
        ),
        ["jw.example.edu.cn"],
        CookieJar(),
        RateLimiter(10_000),
        audit,
    )
    with pytest.raises(ConnectorError) as excinfo:
        limited.request("GET", "https://jw.example.edu.cn/limited", capability="academic.schedule")
    assert excinfo.value.kind == "RATE_LIMITED" and excinfo.value.retryable is True

    timeout = HttpClient(
        FixtureTransport(
            [
                FixtureRoute(
                    method="GET",
                    url="https://jw.example.edu.cn/slow",
                    error="timeout",
                )
            ]
        ),
        ["jw.example.edu.cn"],
        CookieJar(),
        RateLimiter(10_000),
        audit,
    )
    with pytest.raises(ConnectorError) as excinfo:
        timeout.request("GET", "https://jw.example.edu.cn/slow", capability="academic.schedule")
    assert excinfo.value.kind == "UPSTREAM_DOWN" and excinfo.value.retryable is True
    assert any(entry.outcome == "RATE_LIMITED" for entry in audit.entries)
    assert any(entry.outcome == "UPSTREAM_DOWN" for entry in audit.entries)
